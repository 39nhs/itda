import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedWorld, type World } from "./fixtures";
import { errorOf } from "./graduate-helpers";
import { createTestDb, type TestDb } from "./harness";

/**
 * X1 실서비스 전 보안 (20261217007000_preprod_security.sql)
 *   2단계 인증 정책, 컬럼 암호화 1단계, 오류 알림, 분기 권한 점검.
 * 키·이메일·전화번호는 모두 가짜다.
 */

const KEY = "test-only-column-key-0123456789abcdef"; // 32자 이상 (가짜)

async function fakeVault(t: TestDb, key: string | null) {
  await t.sql(`create schema if not exists vault`);
  await t.sql(
    `create table if not exists vault.decrypted_secrets (name text primary key, decrypted_secret text)`,
  );
  await t.sql(`delete from vault.decrypted_secrets`);
  if (key)
    await t.sql(
      `insert into vault.decrypted_secrets (name, decrypted_secret) values ('column_encryption_key', $1)`,
      [key],
    );
}

async function setFlag(t: TestDb, name: string, enabled: boolean) {
  await t.sql(
    `insert into public.feature_flags (name, enabled) values ($1, $2)
     on conflict (name) do update set enabled = excluded.enabled`,
    [name, enabled],
  );
}

describe("2단계 인증 정책 (staff_mfa_policy)", () => {
  let t: TestDb;
  let w: World;
  beforeAll(async () => {
    t = await createTestDb();
    w = await seedWorld(t);
  });
  afterAll(() => t.close());

  it("기본은 꺼져 있다 (데모)", async () => {
    const [{ r }] = await t.asUser<{ r: Record<string, unknown> }>(
      w.c1,
      `select public.staff_mfa_policy() as r`,
    );
    expect(r).toEqual({ required: false, reauth_minutes: 15 });
  });

  it("기능 스위치를 켜면 상담사·관리자만 required", async () => {
    await setFlag(t, "staff_mfa", true);
    for (const uid of [w.c1, w.admin]) {
      const [{ r }] = await t.asUser<{ r: { required: boolean } }>(
        uid,
        `select public.staff_mfa_policy() as r`,
      );
      expect(r.required).toBe(true);
    }
    const [{ r }] = await t.asUser<{ r: { required: boolean } }>(
      w.gradA,
      `select public.staff_mfa_policy() as r`,
    );
    expect(r.required).toBe(false);
    await setFlag(t, "staff_mfa", false);
  });

  it("익명 사용자는 부를 수 없다", async () => {
    const e = await errorOf(t.asAnon(`select public.staff_mfa_policy() as r`));
    expect(e.message).toMatch(/permission denied/);
  });
});

describe("컬럼 암호화 1단계 (연락처·상담 메모)", () => {
  let t: TestDb;
  let w: World;
  beforeAll(async () => {
    t = await createTestDb();
    w = await seedWorld(t);
  });
  afterAll(() => t.close());

  const phoneEnc = async (uid: string) =>
    (
      await t.sql<{ phone: string | null; phone_enc: Uint8Array | null }>(
        `select phone, phone_enc from public.graduates where user_id = $1`,
        [uid],
      )
    )[0];

  it("꺼져 있으면 암호문을 만들지 않고 기존 화면 RPC는 그대로", async () => {
    await t.asUser(
      w.gradA,
      `update public.graduates set phone = '010-1111-2222' where user_id = $1`,
      [w.gradA],
    );
    expect((await phoneEnc(w.gradA)).phone_enc).toBeNull();
    const [{ r }] = await t.asUser<{ r: { phone: string } }>(
      w.c1,
      `select public.reveal_graduate_contact($1) as r`,
      [w.gradA],
    );
    expect(r.phone).toBe("010-1111-2222");
  });

  it("스위치만 켜고 키가 없으면 활성이 아니고 이관은 encryption_inactive", async () => {
    await setFlag(t, "column_encryption", true);
    await fakeVault(t, null);
    const [{ r }] = await t.asService<{ r: Record<string, unknown> }>(
      `select public.encryption_status() as r`,
    );
    expect(r).toMatchObject({
      enabled: true,
      key_present: false,
      active: false,
    });
    const e = await errorOf(
      t.asService(`select public.encrypt_backfill('graduates.phone')`),
    );
    expect(e.message).toBe("encryption_inactive");
    // 짧은 키는 키로 보지 않는다
    await fakeVault(t, "short");
    const [{ active }] = await t.sql<{ active: boolean }>(
      `select public.pii_encryption_active() as active`,
    );
    expect(active).toBe(false);
  });

  it("키가 있으면 새로 쓰는 연락처를 암호화하고, 읽기 함수가 풀어 준다", async () => {
    await fakeVault(t, KEY);
    await t.asUser(
      w.gradA,
      `update public.graduates set phone = '010-3333-4444' where user_id = $1`,
      [w.gradA],
    );
    const row = await phoneEnc(w.gradA);
    expect(row.phone_enc).not.toBeNull();
    expect(Buffer.from(row.phone_enc!).toString("utf8")).not.toContain("3333");
    const [{ v }] = await t.sql<{ v: string }>(
      `select public.graduate_phone_of($1) as v`,
      [w.gradA],
    );
    expect(v).toBe("010-3333-4444");
    // 다른 컬럼만 바뀌면 암호문은 그대로
    await t.sql(
      `update public.graduates set contact_prefs = '{"channel":"phone"}' where user_id = $1`,
      [w.gradA],
    );
    expect(Buffer.from((await phoneEnc(w.gradA)).phone_enc!)).toEqual(
      Buffer.from(row.phone_enc!),
    );
  });

  it("이관은 남은 행만 암호화하고 다시 불러도 같은 결과, updated_at은 그대로", async () => {
    const [before] = await t.sql<{ updated_at: string }>(
      `select updated_at::text from public.graduates where user_id = $1`,
      [w.gradB],
    );
    const [{ r: first }] = await t.asService<{ r: Record<string, number> }>(
      `select public.encrypt_backfill('graduates.phone', 1) as r`,
    );
    expect(first).toEqual({
      target: "graduates.phone",
      processed: 1,
      remaining: 0,
    });
    const [{ r: again }] = await t.asService<{ r: Record<string, number> }>(
      `select public.encrypt_backfill('graduates.phone') as r`,
    );
    expect(again.processed).toBe(0);
    const [after] = await t.sql<{ updated_at: string }>(
      `select updated_at::text from public.graduates where user_id = $1`,
      [w.gradB],
    );
    expect(after.updated_at).toBe(before.updated_at);
    const [{ v }] = await t.sql<{ v: string }>(
      `select public.graduate_phone_of($1) as v`,
      [w.gradB],
    );
    expect(v).toBe("010-0000-0000");
    const runs = await t.sql<{ processed_count: number }>(
      `select processed_count from public.job_runs where job_name = 'encrypt_backfill' order by started_at`,
    );
    expect(runs.map((x) => x.processed_count)).toEqual([1, 0]);
  });

  it("상담 메모: 저장 RPC가 그대로 쓰고 트리거가 암호문을 맞춘다, 이관도 된다", async () => {
    const [{ r }] = await t.asService<{ r: Record<string, number> }>(
      `select public.encrypt_backfill('counseling_sessions.note') as r`,
    );
    expect(r).toMatchObject({ processed: 1, remaining: 0 });
    await t.asUser(
      w.c1,
      `select public.save_counseling_note($1, '새 상담 메모', null)`,
      [w.sessionA],
    );
    const [{ v, plain }] = await t.sql<{ v: string; plain: string }>(
      `select public.counseling_note_of(id) as v, note as plain from public.counseling_sessions where id = $1`,
      [w.sessionA],
    );
    expect(v).toBe("새 상담 메모");
    expect(plain).toBe("새 상담 메모");
  });

  it("상태 확인: 남은 것 0, 검증하면 어긋난 행 0", async () => {
    const [{ r }] = await t.asUser<{
      r: { targets: Array<Record<string, unknown>> };
    }>(w.admin, `select public.encryption_status(true) as r`);
    expect(r.targets).toEqual([
      {
        target: "graduates.phone",
        plain: 2,
        encrypted: 2,
        pending: 0,
        mismatched: 0,
      },
      {
        target: "counseling_sessions.note",
        plain: 1,
        encrypted: 1,
        pending: 0,
        mismatched: 0,
      },
    ]);
    const e = await errorOf(
      t.asUser(w.c1, `select public.encryption_status() as r`),
    );
    expect(e.message).toBe("forbidden");
  });

  it("파기로 평문이 지워지면 암호문도 지워진다", async () => {
    await t.sql(`select public.anonymize_graduates(array[$1]::uuid[])`, [
      w.gradB,
    ]);
    expect(await phoneEnc(w.gradB)).toEqual({ phone: null, phone_enc: null });
  });

  it("키가 틀리면 평문으로 돌아가고, 평문이 없으면 decrypt_failed", async () => {
    await fakeVault(t, "another-test-only-key-0123456789abcdef");
    const [{ v }] = await t.sql<{ v: string }>(
      `select public.graduate_phone_of($1) as v`,
      [w.gradA],
    );
    expect(v).toBe("010-3333-4444");
    const e = await errorOf(
      t.sql(
        `select public.pii_read(phone_enc, null) from public.graduates where user_id = $1`,
        [w.gradA],
      ),
    );
    expect(e.message).toBe("decrypt_failed");
    await fakeVault(t, KEY);
  });

  it("키·복호화·이관 함수는 상담사·졸업생·익명에게 열려 있지 않다", async () => {
    for (const sql of [
      `select public.pii_key()`,
      `select public.pii_decrypt(null::bytea)`,
      `select public.pii_read(null::bytea, 'x')`,
      `select public.graduate_phone_of(gen_random_uuid())`,
      `select public.counseling_note_of(gen_random_uuid())`,
      `select public.encrypt_backfill('graduates.phone')`,
    ]) {
      expect((await errorOf(t.asUser(w.admin, sql))).message).toMatch(
        /permission denied/,
      );
      expect((await errorOf(t.asAnon(sql))).message).toMatch(
        /permission denied/,
      );
    }
    expect(
      (await errorOf(t.asService(`select public.pii_key()`))).message,
    ).toMatch(/permission denied/);
  });

  it("졸업생은 암호문 컬럼을 직접 고칠 수 없다", async () => {
    const e = await errorOf(
      t.asUser(
        w.gradA,
        `update public.graduates set phone_enc = null where user_id = $1`,
        [w.gradA],
      ),
    );
    expect(e.message).toMatch(/permission denied/);
  });
});

describe("오류 알림 (record_error_event)", () => {
  let t: TestDb;
  let w: World;
  const FP = "abcdef0123456789";
  beforeAll(async () => {
    t = await createTestDb();
    w = await seedWorld(t);
  });
  afterAll(() => t.close());

  const record = (at: string, fp = FP) =>
    t
      .asService<{ r: { count: number; alerted: boolean } }>(
        `select public.record_error_event($1, 'render /staff/system', 'boom <n>', '{}'::jsonb, $2::timestamptz) as r`,
        [fp, at],
      )
      .then((rows) => rows[0].r);

  const alerts = () =>
    t.sql<{ user_id: string; target_id: string; payload: { count: number } }>(
      `select user_id, target_id, payload from public.notifications where type = 'ops_error_alert' order by created_at`,
    );

  it("10분 안 5번까지는 알리지 않고, 6번째(5번 넘게)에 관리자에게 한 번 알린다", async () => {
    for (let i = 0; i < 5; i += 1) {
      const r = await record(`2027-03-02T01:0${i}:00Z`);
      expect(r).toMatchObject({ count: i + 1, alerted: false });
    }
    expect(await alerts()).toHaveLength(0);
    expect(await record("2027-03-02T01:06:00Z")).toMatchObject({
      count: 6,
      alerted: true,
    });
    expect(await record("2027-03-02T01:07:00Z")).toMatchObject({
      count: 7,
      alerted: false,
    });
    const rows = await alerts();
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(w.admin);
    expect(rows[0].payload.count).toBe(6);
  });

  it("창이 지나면 다시 센다. 다른 오류는 따로 센다", async () => {
    expect(await record("2027-03-02T01:30:00Z")).toMatchObject({
      count: 1,
      alerted: false,
    });
    expect(
      await record("2027-03-02T01:30:00Z", "0123456789abcdef"),
    ).toMatchObject({ count: 1 });
  });

  it("받는 사람을 설정하면 그 사람에게만", async () => {
    await t.sql(
      `update public.settings set value = jsonb_set(value, '{recipient_user_ids}', $1::jsonb) where key = 'ops.error_alert'`,
      [JSON.stringify([w.c2])],
    );
    const fp = "fedcba9876543210";
    for (let i = 0; i < 6; i += 1) await record(`2027-03-03T02:0${i}:00Z`, fp);
    const rows = (await alerts()).filter((r) => r.target_id.includes(fp));
    expect(rows.map((r) => r.user_id)).toEqual([w.c2]);
  });

  it("형식이 틀리면 invalid_input, 서버(service_role)만 부른다", async () => {
    expect(
      (await errorOf(record("2027-03-02T01:00:00Z", "NOT-HEX"))).message,
    ).toBe("invalid_input");
    const e = await errorOf(
      t.asUser(w.admin, `select public.record_error_event($1, 's', 'm')`, [FP]),
    );
    expect(e.message).toMatch(/permission denied/);
  });

  it("기록은 관리자만 읽는다", async () => {
    const admin = await t.asUser(w.admin, `select id from public.error_events`);
    expect(admin.length).toBeGreaterThan(0);
    expect(
      await t.asUser(w.c1, `select id from public.error_events`),
    ).toHaveLength(0);
  });
});

describe("분기 권한 점검 (staff_access_review, access_review_notify)", () => {
  let t: TestDb;
  let w: World;
  beforeAll(async () => {
    t = await createTestDb();
    w = await seedWorld(t);
    // c3: 그만뒀는데 담당 졸업생(gradB)이 남음. c2: 200일 동안 로그인 안 함. c1·admin: 어제 로그인
    await t.sql(`update public.users set is_active = false where id = $1`, [
      w.c3,
    ]);
    await t.sql(
      `update auth.users set last_sign_in_at = case when id = $1 then now() - interval '200 days' else now() - interval '1 day' end`,
      [w.c2],
    );
  });
  afterAll(() => t.close());

  type Review = {
    inactive_days: number;
    deactivated_with_access: Array<Record<string, unknown>>;
    inactive_staff: Array<Record<string, unknown>>;
    active_staff_count: number;
  };

  it("그만둔 계정의 남은 담당과 오래 로그인 안 한 스태프를 보여 주고 감사 로그를 남긴다", async () => {
    const [{ r }] = await t.asUser<{ r: Review }>(
      w.admin,
      `select public.staff_access_review() as r`,
    );
    expect(r.inactive_days).toBe(90);
    expect(r.deactivated_with_access).toEqual([
      expect.objectContaining({
        user_id: w.c3,
        assigned_graduates: 1,
        open_tasks: 0,
      }),
    ]);
    expect(r.inactive_staff.map((x) => x.user_id)).toEqual([w.c2]);
    expect(r.active_staff_count).toBe(3);
    const logs = await t.sql(
      `select 1 from public.audit_logs where action = 'access_review_viewed' and actor_id = $1`,
      [w.admin],
    );
    expect(logs).toHaveLength(1);
  });

  it("상담사는 볼 수 없다", async () => {
    const e = await errorOf(
      t.asUser(w.c1, `select public.staff_access_review()`),
    );
    expect(e.message).toBe("forbidden");
  });

  it("분기 알림은 관리자에게 분기당 한 번, job_runs 기록", async () => {
    const call = () =>
      t
        .asService<{ r: Record<string, unknown> }>(
          `select public.access_review_notify() as r`,
        )
        .then((x) => x[0].r);
    const kst = new Date(Date.now() + 9 * 3600_000);
    const quarter = `${kst.getUTCFullYear()}-Q${Math.floor(kst.getUTCMonth() / 3) + 1}`;
    expect(await call()).toMatchObject({
      quarter,
      notified: 1,
      deactivated_with_access: 1,
      inactive_staff: 1,
    });
    await call();
    const n = await t.sql<{ user_id: string; target_id: string }>(
      `select user_id, target_id from public.notifications where type = 'access_review_due'`,
    );
    expect(n).toEqual([
      { user_id: w.admin, target_id: `access_review:${quarter}` },
    ]);
    const runs = await t.sql(
      `select 1 from public.job_runs where job_name = 'access_review'`,
    );
    expect(runs).toHaveLength(2);
  });

  it("기능 스위치 job.access_review를 끄면 건너뛴다. 관리자 세션으로는 부를 수 없다", async () => {
    await setFlag(t, "job.access_review", false);
    const [{ r }] = await t.asService<{ r: Record<string, unknown> }>(
      `select public.access_review_notify() as r`,
    );
    expect(r).toEqual({ skipped: "job_disabled" });
    const e = await errorOf(
      t.asUser(w.admin, `select public.access_review_notify()`),
    );
    expect(e.message).toMatch(/permission denied/);
  });
});
