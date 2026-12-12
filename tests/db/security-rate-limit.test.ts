import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkRateLimit,
  enforceRateLimit,
  RateLimitError,
} from "@/lib/security/rate-limit";
import { createGraduate } from "./fixtures";
import { errorOf } from "./graduate-helpers";
import { createTestDb, type TestDb } from "./harness";
import { userRpc } from "./rpc-adapter";

/**
 * 보안 기능 "신청 남용 방지": 계정당 요청 속도 제한, 오픈 직후 비정상적으로 빠른 반복 요청은 기록(자동 차단은 확장).
 */
type Hit = {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  window_seconds: number;
  reset_at: string;
};

describe("계정당 요청 속도 제한 (check_rate_limit / rate_limit_hit)", () => {
  let t: TestDb;
  let g1: string;
  let g2: string;
  let program: string;
  const T0 = Date.parse("2027-03-02T01:00:00Z"); // 창 경계(60초)에 맞춘 시각
  const at = (sec: number) => new Date(T0 + sec * 1000).toISOString();

  const hit = async (
    uid: string,
    action: string,
    sec: number,
    subject: string | null = null,
  ) =>
    (
      await t.asService<{ r: Hit }>(
        `select public.rate_limit_hit($1, $2, $3, $4) as r`,
        [uid, action, subject, at(sec)],
      )
    )[0].r;

  beforeAll(async () => {
    t = await createTestDb();
    g1 = await createGraduate(t, {
      email: "rl-1@example.test",
      name: "테스트 제한1",
      studentNo: "R0000001",
      dept: "가상학과",
      counselorId: null,
    });
    g2 = await createGraduate(t, {
      email: "rl-2@example.test",
      name: "테스트 제한2",
      studentNo: "R0000002",
      dept: "가상학과",
      counselorId: null,
    });
    [{ id: program }] = await t.sql<{ id: string }>(
      `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
       values ('camp', '가상 캠프', 'first_come', 30, $1, $2) returning id`,
      [at(-10), at(86_400)],
    );
  });
  afterAll(() => t.close());

  it("apply는 1분에 10번까지 허용하고 11번째부터 막는다. 다음 창에서 다시 센다", async () => {
    for (let i = 1; i <= 10; i++) {
      expect(await hit(g1, "apply", 1)).toMatchObject({
        allowed: true,
        count: i,
        limit: 10,
        remaining: 10 - i,
      });
    }
    const over = await hit(g1, "apply", 30);
    expect(over).toMatchObject({
      allowed: false,
      count: 11,
      remaining: 0,
      window_seconds: 60,
    });
    expect(new Date(over.reset_at).toISOString()).toBe(at(60));
    expect(await hit(g1, "apply", 61)).toMatchObject({
      allowed: true,
      count: 1,
    });
  });

  it("계정마다, action마다 따로 센다", async () => {
    expect(await hit(g2, "apply", 120)).toMatchObject({
      allowed: true,
      count: 1,
    });
    expect(await hit(g1, "checkin", 120)).toMatchObject({
      allowed: true,
      count: 1,
      limit: 10,
    });
  });

  it("settings에 없는 action은 default 한도(1분 30번)", async () => {
    expect(await hit(g1, "something_new", 180)).toMatchObject({
      allowed: true,
      limit: 30,
      window_seconds: 60,
    });
  });

  it("지난 창의 카운터는 지운다", async () => {
    await hit(g1, "wishlist", 240);
    await hit(g1, "wishlist", 300);
    const rows = await t.sql(
      `select 1 from public.rate_limit_counters where user_id = $1 and action = 'wishlist'`,
      [g1],
    );
    expect(rows).toHaveLength(1);
  });

  it("한도를 넘으면 창마다 한 번만 security_events(rate_limited)에 기록한다", async () => {
    const ev = await t.sql<{
      user_id: string;
      action: string;
      detail: { limit: number };
    }>(
      `select user_id, action, detail from public.security_events where kind = 'rate_limited'`,
    );
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      user_id: g1,
      action: "apply",
      detail: { limit: 10 },
    });
  });

  it("신청 오픈 직후 같은 창에서 5번 이상 요청하면 open_burst를 한 번 기록한다", async () => {
    // 프로그램은 at(-10)에 열렸다. at(420)~: 오픈 7분 뒤라 기록하지 않음 → 새 프로그램으로 확인
    const [{ id: fresh }] = await t.sql<{ id: string }>(
      `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
       values ('camp', '가상 캠프2', 'first_come', 30, $1, $2) returning id`,
      [at(600), at(86_400)],
    );
    for (let i = 0; i < 7; i++) await hit(g2, "apply", 601, fresh);
    // 오픈 5분 넘어서는 기록하지 않는다
    for (let i = 0; i < 6; i++) await hit(g2, "apply", 1200, program);
    const ev = await t.sql<{
      user_id: string;
      detail: { program_id: string; count: number; seconds_after_open: number };
    }>(
      `select user_id, detail from public.security_events where kind = 'open_burst'`,
    );
    expect(ev).toEqual([
      {
        user_id: g2,
        detail: expect.objectContaining({
          program_id: fresh,
          count: 5,
          seconds_after_open: 1,
        }),
      },
    ]);
  });

  it("check_rate_limit: 로그인한 본인 카운터만 올린다. 로그인 전에는 not_authenticated, 이상한 action은 invalid_input", async () => {
    const r = await t.asUser<{ r: Hit }>(
      g1,
      `select public.check_rate_limit('counseling') as r`,
    );
    expect(r[0].r).toMatchObject({ allowed: true, count: 1, limit: 10 });
    await expect(
      t.asAnon(`select public.check_rate_limit('apply')`),
    ).rejects.toThrow(/permission denied/);
    expect(
      (
        await errorOf(
          t.asUser(g1, `select public.check_rate_limit('Drop table')`),
        )
      ).detail,
    ).toBe("action");
    // 사용자가 시각을 정하는 본체(rate_limit_hit)는 부를 수 없다 (창을 골라 우회 방지)
    await expect(
      t.asUser(g1, `select public.rate_limit_hit($1, 'apply', null, now())`, [
        g1,
      ]),
    ).rejects.toThrow(/permission denied/);
    // 카운터 표를 직접 고칠 수 없다
    await expect(
      t.asUser(g1, `delete from public.rate_limit_counters`),
    ).rejects.toThrow(/permission denied/);
  });

  it("lib/security/rate-limit: enforceRateLimit은 한도를 넘으면 RateLimitError(rate_limited)를 던진다", async () => {
    await t.sql(
      `update public.settings set value = value || '{"employment": {"limit": 2, "window_seconds": 3600}}' where key = 'security.rate_limits'`,
    );
    const client = userRpc(t, g2);
    expect(await checkRateLimit(client, "employment")).toMatchObject({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    });
    await enforceRateLimit(client, "employment");
    const err = await enforceRateLimit(client, "employment").catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.code).toBe("rate_limited");
    expect(err.result.allowed).toBe(false);
    expect(err.result.retryAfterSeconds).toBeGreaterThan(0);
    expect(err.result.retryAfterSeconds).toBeLessThanOrEqual(3600);
  });
});
