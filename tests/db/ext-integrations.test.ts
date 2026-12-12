import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { errorOf, makeGraduate, makeStaff } from "./graduate-helpers";

/**
 * 외부 연동 자리 (X2 알림톡, X9 SSO·학사, X10 고용24). 모두 가상 데이터.
 * 공고 주소는 example.test, 휴대전화는 010-0000-0000 같은 가짜 값.
 */

let t: TestDb;
let admin: string;
let counselor: string;
let grad: string;
let gradNoPhone: string;

async function setFlag(name: string, enabled: boolean) {
  await t.sql(`update public.feature_flags set enabled = $2 where name = $1`, [
    name,
    enabled,
  ]);
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await makeStaff(t, "admin", "연동 관리자");
  counselor = await makeStaff(t, "counselor", "연동 상담사");
  grad = await makeGraduate(t);
  gradNoPhone = await makeGraduate(t);
  await t.sql(`update public.graduates set phone = null where user_id = $1`, [
    gradNoPhone,
  ]);
});
afterAll(() => t.close());

describe("기능 스위치", () => {
  it("연동 스위치 네 개가 꺼진 채로 있다", async () => {
    const rows = await t.sql<{ name: string; enabled: boolean }>(
      `select name, enabled from public.feature_flags
        where name in ('kakao_alimtalk', 'sso_login', 'academic_roster_sync', 'work24_jobs') order by name`,
    );
    expect(rows).toEqual([
      { name: "academic_roster_sync", enabled: false },
      { name: "kakao_alimtalk", enabled: false },
      { name: "sso_login", enabled: false },
      { name: "work24_jobs", enabled: false },
    ]);
  });

  it("integration_switches: 관리자·서버만 읽는다", async () => {
    const [r] = await t.asUser<{ r: Record<string, boolean> }>(
      admin,
      `select public.integration_switches() as r`,
    );
    expect(r.r).toEqual({
      kakao_alimtalk: false,
      sso_login: false,
      academic_roster_sync: false,
      work24_jobs: false,
    });
    const [s] = await t.asService<{ r: Record<string, boolean> }>(
      `select public.integration_switches() as r`,
    );
    expect(s.r.sso_login).toBe(false);
    expect(
      (
        await errorOf(
          t.asUser(counselor, `select public.integration_switches()`),
        )
      ).message,
    ).toBe("forbidden");
    expect(
      (await errorOf(t.asUser(grad, `select public.integration_switches()`)))
        .message,
    ).toBe("forbidden");
  });

  it("새 함수는 anon이 부를 수 없다", async () => {
    for (const call of [
      `select public.integration_switches()`,
      `select public.alimtalk_dispatch_context(array[]::uuid[])`,
      `select public.record_delivery_channel(gen_random_uuid(), 'email')`,
      `select public.my_notify_channel()`,
      `select public.set_notify_channel('email')`,
      `select public.upsert_external_job_postings('work24', '[]')`,
    ]) {
      const e = await errorOf(t.asAnon(call));
      expect(e.message).toMatch(/permission denied/);
    }
  });
});

describe("알림 채널 선택 (X2)", () => {
  beforeEach(() => setFlag("kakao_alimtalk", false));

  it("기본은 메일이고, 스위치가 꺼져 있으면 알림톡을 고를 수 없다", async () => {
    const [r] = await t.asUser<{ r: Record<string, unknown> }>(
      grad,
      `select public.my_notify_channel() as r`,
    );
    expect(r.r).toEqual({
      channel: "email",
      alimtalk_available: false,
      has_phone: true,
    });
    const e = await errorOf(
      t.asUser(grad, `select public.set_notify_channel('alimtalk')`),
    );
    expect(e.message).toBe("feature_disabled");
  });

  it("스위치가 켜지면 고를 수 있고, 같은 값을 다시 보내도 결과가 같다", async () => {
    await setFlag("kakao_alimtalk", true);
    for (let i = 0; i < 2; i += 1) {
      const [r] = await t.asUser<{ r: { channel: string } }>(
        grad,
        `select public.set_notify_channel('alimtalk') as r`,
      );
      expect(r.r.channel).toBe("alimtalk");
    }
    const [g] = await t.sql<{ prefs: Record<string, unknown> }>(
      `select contact_prefs as prefs from public.graduates where user_id = $1`,
      [grad],
    );
    // 다른 연락 선호 값은 그대로 둔다
    expect(g.prefs).toMatchObject({
      channel: "email",
      frequency: "monthly",
      notify_channel: "alimtalk",
    });
    const [m] = await t.asUser<{ r: Record<string, unknown> }>(
      grad,
      `select public.my_notify_channel() as r`,
    );
    expect(m.r).toMatchObject({
      channel: "alimtalk",
      alimtalk_available: true,
    });
  });

  it("휴대전화가 없으면 알림톡을 고를 수 없다", async () => {
    await setFlag("kakao_alimtalk", true);
    const e = await errorOf(
      t.asUser(gradNoPhone, `select public.set_notify_channel('alimtalk')`),
    );
    expect(e.message).toBe("phone_required");
  });

  it("모르는 채널·졸업생이 아닌 사람은 거절한다", async () => {
    expect(
      (await errorOf(t.asUser(grad, `select public.set_notify_channel('sms')`)))
        .message,
    ).toBe("invalid_input");
    expect(
      (
        await errorOf(
          t.asUser(counselor, `select public.set_notify_channel('email')`),
        )
      ).message,
    ).toBe("not_registered");
  });

  it("alimtalk_dispatch_context: 스위치가 꺼져 있으면 받는 사람을 돌려주지 않는다", async () => {
    await t.sql(
      `update public.graduates set contact_prefs = contact_prefs || '{"notify_channel": "alimtalk"}' where user_id = $1`,
      [grad],
    );
    const [off] = await t.asService<{
      r: { enabled: boolean; recipients: unknown[] };
    }>(`select public.alimtalk_dispatch_context($1::uuid[]) as r`, [
      [grad, gradNoPhone],
    ]);
    expect(off.r).toEqual({ enabled: false, recipients: [] });

    await setFlag("kakao_alimtalk", true);
    const [on] = await t.asService<{
      r: {
        enabled: boolean;
        recipients: {
          user_id: string;
          phone: string | null;
          notify_channel: string;
        }[];
      };
    }>(`select public.alimtalk_dispatch_context($1::uuid[]) as r`, [
      [grad, gradNoPhone],
    ]);
    expect(on.r.enabled).toBe(true);
    // 알림톡을 고른 사람만
    expect(on.r.recipients).toEqual([
      { user_id: grad, phone: "010-0000-0000", notify_channel: "alimtalk" },
    ]);
  });

  it("alimtalk_dispatch_context·record_delivery_channel은 서버 전용이다", async () => {
    expect(
      (
        await errorOf(
          t.asUser(
            admin,
            `select public.alimtalk_dispatch_context(array[]::uuid[])`,
          ),
        )
      ).message,
    ).toMatch(/permission denied/);
    expect(
      (
        await errorOf(
          t.asUser(
            admin,
            `select public.record_delivery_channel(gen_random_uuid(), 'email')`,
          ),
        )
      ).message,
    ).toMatch(/permission denied/);
  });

  it("record_delivery_channel: 실제로 나간 채널을 남기고 channel 칸은 그대로 둔다", async () => {
    const [n] = await t.sql<{ id: string }>(
      `insert into public.notifications (user_id, type, target_id) values ($1, 'application_result', 'x1') returning id`,
      [grad],
    );
    await t.asService(`select public.record_delivery_channel($1, 'alimtalk')`, [
      n.id,
    ]);
    await t.asService(`select public.record_delivery_channel($1, 'alimtalk')`, [
      n.id,
    ]);
    const [row] = await t.sql<{
      channel: string;
      delivered_channel: string;
      delivery_note: string | null;
    }>(
      `select channel, delivered_channel, delivery_note from public.notifications where id = $1`,
      [n.id],
    );
    expect(row).toEqual({
      channel: "email",
      delivered_channel: "alimtalk",
      delivery_note: null,
    });
    await t.asService(
      `select public.record_delivery_channel($1, 'email', 'alimtalk_failed:timeout')`,
      [n.id],
    );
    const [row2] = await t.sql<{
      delivered_channel: string;
      delivery_note: string;
    }>(
      `select delivered_channel, delivery_note from public.notifications where id = $1`,
      [n.id],
    );
    expect(row2).toEqual({
      delivered_channel: "email",
      delivery_note: "alimtalk_failed:timeout",
    });
    expect(
      (
        await errorOf(
          t.asService(`select public.record_delivery_channel($1, 'sms')`, [
            n.id,
          ]),
        )
      ).message,
    ).toBe("invalid_input");
  });
});

describe("upsert_external_job_postings (X10)", () => {
  const posting = (over: Record<string, unknown> = {}) => ({
    company: "가상 회사",
    title: "가상 개발자 채용",
    tags: ["it"],
    region: "daegu_gyeongbuk",
    deadline: "2027-01-31T14:59:59.000Z",
    source_url: "https://example.test/work24/1",
    ...over,
  });

  type Result = {
    inserted: number;
    updated: number;
    unchanged: number;
    errors: { row: number; code: string }[];
  };
  async function run(rows: unknown[]) {
    const [r] = await t.asService<{ r: Result }>(
      `select public.upsert_external_job_postings('work24', $1::jsonb) as r`,
      [JSON.stringify(rows)],
    );
    return r.r;
  }

  it("처음 넣으면 추가, 같은 주소를 다시 넣으면 그대로, 내용이 바뀌면 고친다", async () => {
    expect(await run([posting()])).toEqual({
      inserted: 1,
      updated: 0,
      unchanged: 0,
      errors: [],
    });
    expect(await run([posting()])).toEqual({
      inserted: 0,
      updated: 0,
      unchanged: 1,
      errors: [],
    });
    expect(await run([posting({ title: "가상 개발자 채용 (연장)" })])).toEqual({
      inserted: 0,
      updated: 1,
      unchanged: 0,
      errors: [],
    });
    const rows = await t.sql<{ title: string; source: string }>(
      `select title, source from public.job_postings where source_url = 'https://example.test/work24/1'`,
    );
    expect(rows).toEqual([
      { title: "가상 개발자 채용 (연장)", source: "work24" },
    ]);
  });

  it("관리자가 직접 넣은 같은 주소의 공고는 덮어쓰지 않는다", async () => {
    await t.sql(
      `insert into public.job_postings (company, title, source_url) values ('직접 입력 회사', '직접 입력 공고', 'https://example.test/manual/1')`,
    );
    expect(
      await run([posting({ source_url: "https://example.test/manual/1" })]),
    ).toMatchObject({ inserted: 0, updated: 0, unchanged: 1 });
    const [row] = await t.sql<{ title: string; source: string | null }>(
      `select title, source from public.job_postings where source_url = 'https://example.test/manual/1'`,
    );
    expect(row).toEqual({ title: "직접 입력 공고", source: null });
  });

  it("틀린 행은 건너뛰고 번호와 코드를 돌려준다", async () => {
    const r = await run([
      posting({ source_url: "ftp://example.test/x" }),
      posting({ source_url: "https://example.test/work24/2", company: "" }),
      posting({ source_url: "https://example.test/work24/3", region: "mars" }),
      posting({
        source_url: "https://example.test/work24/4",
        deadline: "언젠가",
      }),
      posting({ source_url: "https://example.test/work24/5" }),
    ]);
    expect(r.inserted).toBe(1);
    expect(r.errors).toEqual([
      { row: 1, code: "invalid_source_url" },
      { row: 2, code: "invalid_company" },
      { row: 3, code: "invalid_region" },
      { row: 4, code: "invalid_deadline" },
    ]);
  });

  it("서버 전용이고, 모르는 출처는 거절한다", async () => {
    expect(
      (
        await errorOf(
          t.asUser(
            admin,
            `select public.upsert_external_job_postings('work24', '[]')`,
          ),
        )
      ).message,
    ).toMatch(/permission denied/);
    expect(
      (
        await errorOf(
          t.asService(
            `select public.upsert_external_job_postings('saramin', '[]')`,
          ),
        )
      ).message,
    ).toBe("invalid_input");
  });
});
