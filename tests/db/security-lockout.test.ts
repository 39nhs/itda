import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  registerGraduateWithLockout,
  signInWithLockout,
} from "@/lib/security/login-guard";
import { createStaff } from "./fixtures";
import { errorOf } from "./graduate-helpers";
import { createTestDb, type TestDb } from "./harness";
import { serviceRpc, userRpc } from "./rpc-adapter";

/**
 * 보안 기능 "로그인": 5회 실패하면 15분 잠금 / 온보딩 2단계: 본인 확인 3회 실패하면 10분 잠금.
 * 세션: 역할 클레임(custom_access_token_hook).
 */
type Status = {
  locked: boolean;
  locked_until: string | null;
  retry_after_seconds: number;
  remaining: number;
};

describe("로그인·본인 확인 실패 잠금 (auth_guard_*)", () => {
  let t: TestDb;
  const T0 = "2027-03-02 01:00:00+00";
  const at = (minutes: number) =>
    new Date(Date.parse(T0) + minutes * 60_000).toISOString();

  const fail = async (kind: string, key: string, now: string) =>
    (
      await t.asService<{ r: Status }>(
        `select public.auth_guard_fail($1, $2, $3) as r`,
        [kind, key, now],
      )
    )[0].r;
  const check = async (kind: string, key: string, now: string) =>
    (
      await t.asService<{ r: Status }>(
        `select public.auth_guard_check($1, $2, $3) as r`,
        [kind, key, now],
      )
    )[0].r;
  const reset = async (kind: string, key: string, now: string) =>
    (
      await t.asService<{ r: boolean }>(
        `select public.auth_guard_reset($1, $2, $3) as r`,
        [kind, key, now],
      )
    )[0].r;

  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(() => t.close());

  it("로그인 4회 실패까지는 잠기지 않고, 5회째에 15분 잠긴다", async () => {
    const key = "lock-a@example.test";
    for (let i = 1; i <= 4; i++) {
      const s = await fail("login", key, at(i * 0.5));
      expect(s).toMatchObject({ locked: false, remaining: 5 - i });
    }
    const s5 = await fail("login", key, at(3));
    expect(s5.locked).toBe(true);
    expect(s5.retry_after_seconds).toBe(15 * 60);
    expect(new Date(s5.locked_until!).toISOString()).toBe(at(18));

    // 잠긴 동안: 확인도 잠김, 실패를 더 해도 잠금이 늘지 않음, 성공 처리(reset)로도 풀 수 없음
    expect((await check("login", key, at(10))).locked).toBe(true);
    const more = await fail("login", key, at(10));
    expect(new Date(more.locked_until!).toISOString()).toBe(at(18));
    expect(await reset("login", key, at(10))).toBe(false);
    expect((await check("login", key, at(17.9))).locked).toBe(true);

    // 15분이 지나면 풀리고 처음부터 다시 센다
    expect(await check("login", key, at(18))).toMatchObject({
      locked: false,
      remaining: 5,
    });
    expect(await fail("login", key, at(19))).toMatchObject({
      locked: false,
      remaining: 4,
    });
  });

  it("실패 사이가 창(15분)보다 길면 1부터 다시 센다", async () => {
    const key = "lock-b@example.test";
    for (let i = 0; i < 4; i++) await fail("login", key, at(i));
    // 첫 실패 뒤 15분이 지나 새 창
    expect(await fail("login", key, at(16))).toMatchObject({
      locked: false,
      remaining: 4,
    });
    expect(await check("login", key, at(16))).toMatchObject({
      locked: false,
      remaining: 4,
    });
  });

  it("성공하면 실패 기록을 지운다", async () => {
    const key = "lock-c@example.test";
    await fail("login", key, at(0));
    await fail("login", key, at(1));
    expect(await reset("login", key, at(2))).toBe(true);
    expect(await check("login", key, at(2))).toMatchObject({
      locked: false,
      remaining: 5,
    });
  });

  it("이메일 대소문자·공백이 달라도 같은 열쇠이고, 표에는 해시만 남는다", async () => {
    await fail("login", "Case@Example.test", at(0));
    expect(await check("login", "  case@example.TEST ", at(1))).toMatchObject({
      remaining: 4,
    });
    const rows = await t.sql<{ key_hash: string }>(
      `select key_hash from public.auth_lockouts`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.key_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.key_hash).not.toContain("example");
    }
  });

  it("본인 확인은 3회 실패하면 10분 잠긴다", async () => {
    const key = "student:T9990001";
    expect(await fail("identity", key, at(0))).toMatchObject({
      locked: false,
      remaining: 2,
    });
    expect(await fail("identity", key, at(1))).toMatchObject({
      locked: false,
      remaining: 1,
    });
    const s = await fail("identity", key, at(2));
    expect(s).toMatchObject({ locked: true, retry_after_seconds: 600 });
    expect((await check("identity", key, at(11.9))).locked).toBe(true);
    expect((await check("identity", key, at(12))).locked).toBe(false);
    // 로그인 잠금과 열쇠 공간이 다르다
    expect((await check("login", key, at(2))).locked).toBe(false);
  });

  it("잠기면 security_events에 기록한다 (관리자만 읽기)", async () => {
    const ev = await t.sql<{ kind: string }>(
      `select kind from public.security_events where kind in ('login_locked', 'identity_locked') order by id`,
    );
    expect(ev.map((e) => e.kind)).toEqual(["login_locked", "identity_locked"]);
    const admin = await createStaff(
      t,
      "sec-admin@example.test",
      "admin",
      "관리자 보안",
    );
    const counselor = await createStaff(
      t,
      "sec-c@example.test",
      "counselor",
      "상담사 보안",
    );
    expect(
      (await t.asUser(admin, `select 1 from public.security_events`)).length,
    ).toBe(2);
    expect(
      await t.asUser(counselor, `select 1 from public.security_events`),
    ).toEqual([]);
  });

  it("잠금 함수와 표는 service_role 전용이다 (로그인 전·후 사용자가 스스로 풀 수 없다)", async () => {
    const u = await t.createAuthUser("sec-g@example.test");
    for (const fn of [
      "auth_guard_check",
      "auth_guard_fail",
      "auth_guard_reset",
    ]) {
      await expect(
        t.asAnon(`select public.${fn}('login', 'x@example.test')`),
      ).rejects.toThrow(/permission denied/);
      await expect(
        t.asUser(u, `select public.${fn}('login', 'x@example.test')`),
      ).rejects.toThrow(/permission denied/);
    }
    await expect(
      t.asUser(u, `select * from public.auth_lockouts`),
    ).rejects.toThrow(/permission denied/);
    await expect(t.asAnon(`delete from public.auth_lockouts`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it("모르는 kind·빈 열쇠는 invalid_input", async () => {
    expect(
      (await errorOf(t.asService(`select public.auth_guard_fail('sms', 'k')`)))
        .message,
    ).toBe("invalid_input");
    expect(
      (
        await errorOf(
          t.asService(`select public.auth_guard_check('login', '  ')`),
        )
      ).detail,
    ).toBe("key");
  });

  it("횟수·시간은 settings에서 읽는다", async () => {
    await t.sql(
      `update public.settings set value = '{"max_failures": 2, "lock_minutes": 1, "window_minutes": 5}' where key = 'security.login_lock'`,
    );
    const key = "lock-settings@example.test";
    await fail("login", key, at(0));
    expect(await fail("login", key, at(0.1))).toMatchObject({
      locked: true,
      retry_after_seconds: 60,
    });
    await t.sql(
      `update public.settings set value = '{"max_failures": 5, "lock_minutes": 15, "window_minutes": 15}' where key = 'security.login_lock'`,
    );
  });
});

describe("lib/security/login-guard (PGlite에 붙여 확인)", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(() => t.close());

  it("signInWithLockout: 틀린 비밀번호 5번이면 잠기고, 잠긴 동안 Supabase에 보내지 않는다", async () => {
    const admin = serviceRpc(t);
    const signIn = vi.fn(async (_e: string, p: string) =>
      p === "correct-horse-1"
        ? { error: null }
        : {
            error: {
              code: "invalid_credentials",
              message: "Invalid login credentials",
            },
          },
    );
    const results = [];
    for (let i = 0; i < 5; i++) {
      results.push(
        await signInWithLockout(
          { email: "Guard@Example.test", password: "wrong-pass" },
          { admin, signIn },
        ),
      );
    }
    expect(
      results
        .slice(0, 4)
        .map((r) =>
          r.ok ? "ok" : r.code === "invalid_credentials" ? r.remaining : r.code,
        ),
    ).toEqual([4, 3, 2, 1]);
    expect(results[4]).toMatchObject({
      ok: false,
      code: "locked",
      retryAfterSeconds: 900,
    });

    signIn.mockClear();
    const locked = await signInWithLockout(
      { email: "guard@example.test", password: "correct-horse-1" },
      { admin, signIn },
    );
    expect(locked).toMatchObject({ ok: false, code: "locked" });
    expect(signIn).not.toHaveBeenCalled();
  });

  it("signInWithLockout: 성공하면 실패 기록이 지워지고, 이메일 미인증 같은 오류는 세지 않는다", async () => {
    const admin = serviceRpc(t);
    const wrong = async () => ({
      error: {
        code: "invalid_credentials",
        message: "Invalid login credentials",
      },
    });
    await signInWithLockout(
      { email: "ok@example.test", password: "x" },
      { admin, signIn: wrong },
    );
    await signInWithLockout(
      { email: "ok@example.test", password: "x" },
      { admin, signIn: wrong },
    );
    expect(
      await signInWithLockout(
        { email: "ok@example.test", password: "y" },
        { admin, signIn: async () => ({ error: null }) },
      ),
    ).toEqual({ ok: true });
    const r = await signInWithLockout(
      { email: "ok@example.test", password: "x" },
      { admin, signIn: wrong },
    );
    expect(r).toEqual({ ok: false, code: "invalid_credentials", remaining: 4 });

    const unconfirmed = async () => ({
      error: { code: "email_not_confirmed", message: "Email not confirmed" },
    });
    for (let i = 0; i < 6; i++) {
      expect(
        await signInWithLockout(
          { email: "new@example.test", password: "x" },
          { admin, signIn: unconfirmed },
        ),
      ).toEqual({
        ok: false,
        code: "auth_error",
        authCode: "email_not_confirmed",
      });
    }
  });

  it("signInWithLockout: 형식이 틀린 입력은 세지 않고 invalid_input", async () => {
    const signIn = vi.fn();
    const r = await signInWithLockout(
      { email: "not-an-email", password: "" },
      { admin: serviceRpc(t), signIn },
    );
    expect(r).toEqual({
      ok: false,
      code: "invalid_input",
      fields: { email: "invalid_email", password: "required" },
    });
    expect(signIn).not.toHaveBeenCalled();
  });

  it("registerGraduateWithLockout: 명단과 이름·생년월일이 3번 다르면 계정과 학번이 10분 잠긴다", async () => {
    await t.sql(
      `insert into public.graduate_roster (student_no, name, birth, dept, grad_date)
       values ('T7770001', '테스트 본인', '2001-03-04', '가상학과', '2025-02-20')`,
    );
    const uid = await t.createAuthUser("idguard@example.test");
    const deps = { admin: serviceRpc(t), user: userRpc(t, uid), userId: uid };
    const wrong = {
      studentNo: "t7770001",
      name: "다른 사람",
      birth: "010304",
      email: "idguard@example.test",
    };

    expect(await registerGraduateWithLockout(wrong, deps)).toEqual({
      ok: false,
      code: "identity_mismatch",
      remaining: 2,
    });
    expect(
      await registerGraduateWithLockout(
        { ...wrong, birth: "1999-01-01" },
        deps,
      ),
    ).toEqual({
      ok: false,
      code: "identity_mismatch",
      remaining: 1,
    });
    expect(await registerGraduateWithLockout(wrong, deps)).toMatchObject({
      ok: false,
      code: "locked",
      retryAfterSeconds: 600,
    });

    // 맞는 정보도 잠긴 동안은 막힌다
    const right = {
      studentNo: "T7770001",
      name: "테스트 본인",
      birth: "010304",
      email: "idguard@example.test",
    };
    expect(await registerGraduateWithLockout(right, deps)).toMatchObject({
      ok: false,
      code: "locked",
    });

    // 다른 계정으로 같은 학번을 시도해도 학번 열쇠가 잠겨 있다
    const other = await t.createAuthUser("idguard2@example.test");
    expect(
      await registerGraduateWithLockout(
        { ...right, email: "idguard2@example.test" },
        { admin: serviceRpc(t), user: userRpc(t, other), userId: other },
      ),
    ).toMatchObject({ ok: false, code: "locked" });

    // 10분 뒤(잠금 시각을 앞당겨 흉내) 맞는 정보로 가입되고 기록이 지워진다
    await t.sql(
      `update public.auth_lockouts set locked_until = now() - interval '1 second' where kind = 'identity'`,
    );
    const ok = await registerGraduateWithLockout(right, deps);
    expect(ok).toMatchObject({
      ok: true,
      data: { approval_status: "approved" },
    });
    expect(
      await t.sql(`select 1 from public.auth_lockouts where kind = 'identity'`),
    ).toEqual([]);
  });

  it("registerGraduateWithLockout: 다른 오류는 세지 않고 그대로 돌려준다", async () => {
    const uid = await t.createAuthUser("idguard3@example.test");
    const deps = { admin: serviceRpc(t), user: userRpc(t, uid), userId: uid };
    const r = await registerGraduateWithLockout(
      {
        studentNo: "T7770001",
        name: "테스트 본인",
        birth: "010304",
        email: "idguard3@example.test",
      },
      deps,
    );
    expect(r).toEqual({
      ok: false,
      code: "already_registered",
      detail: "i***@example.test",
    });
    expect(
      await t.sql(`select 1 from public.auth_lockouts where kind = 'identity'`),
    ).toEqual([]);

    expect(
      await registerGraduateWithLockout(
        { studentNo: "학번", name: "<b>x</b>", birth: "13", email: "x" },
        deps,
      ),
    ).toEqual({
      ok: false,
      code: "invalid_input",
      fields: {
        studentNo: "invalid_student_no",
        name: "html_not_allowed",
        birth: "invalid_birth",
        email: "invalid_email",
      },
    });
  });
});

describe("역할 클레임 (custom_access_token_hook)", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(() => t.close());

  const hook = async (uid: string) =>
    (
      await t.sql<{ r: { claims: Record<string, unknown> } }>(
        `select public.custom_access_token_hook($1::jsonb) as r`,
        [
          JSON.stringify({
            user_id: uid,
            claims: { sub: uid, role: "authenticated", aal: "aal1" },
            authentication_method: "password",
          }),
        ],
      )
    )[0].r;

  it("액세스 토큰에 user_role을 넣고, 원래 클레임은 그대로 둔다", async () => {
    const g = await t.createAuthUser("hook-g@example.test");
    const c = await createStaff(
      t,
      "hook-c@example.test",
      "counselor",
      "상담사 훅",
    );
    expect((await hook(g)).claims).toEqual({
      sub: g,
      role: "authenticated",
      aal: "aal1",
      user_role: "graduate",
    });
    expect((await hook(c)).claims.user_role).toBe("counselor");
  });

  it("비활성 계정·없는 사용자는 user_role을 넣지 않는다", async () => {
    const c = await createStaff(
      t,
      "hook-off@example.test",
      "counselor",
      "상담사 꺼짐",
    );
    await t.sql(`update public.users set is_active = false where id = $1`, [c]);
    expect((await hook(c)).claims.user_role).toBeUndefined();
    expect(
      (await hook("00000000-0000-0000-0000-000000000000")).claims.user_role,
    ).toBeUndefined();
  });

  it("Auth 서버(supabase_auth_admin)만 부를 수 있다", async () => {
    const g = await t.createAuthUser("hook-g2@example.test");
    const ev = JSON.stringify({ user_id: g, claims: {} });
    await expect(
      t.asUser(g, `select public.custom_access_token_hook($1::jsonb)`, [ev]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asAnon(`select public.custom_access_token_hook($1::jsonb)`, [ev]),
    ).rejects.toThrow(/permission denied/);
    const r = await t.db.transaction(async (tx) => {
      await tx.exec(`set local role supabase_auth_admin`);
      return (
        await tx.query<{ r: { claims: { user_role: string } } }>(
          `select public.custom_access_token_hook($1::jsonb) as r`,
          [ev],
        )
      ).rows[0].r;
    });
    expect(r.claims.user_role).toBe("graduate");
  });
});
