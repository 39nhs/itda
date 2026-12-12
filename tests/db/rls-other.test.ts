import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { seedWorld, type World } from "./fixtures";

/**
 * 권한 매트릭스에 없는 MVP 테이블: 결정 전까지 가장 좁게(본인 것 읽기만, 나머지는 service_role).
 * TODO(결정 필요: 권한 매트릭스 빈칸) 정책이 정해지면 이 테스트를 매트릭스 테스트로 옮긴다.
 */

let t: TestDb;
let w: World;

beforeAll(async () => {
  t = await createTestDb();
  w = await seedWorld(t);
  await t.sql(
    `insert into public.checkin_drafts (graduate_id, answers) values ($1, '{"q1":"job_seeking"}'), ($2, '{}')`,
    [w.gradA, w.gradB],
  );
  const [{ id: penA }] = await t.sql<{ id: string }>(
    `insert into public.penalties (graduate_id, reason, until) values ($1, 'no_show', now() + interval '30 day') returning id`,
    [w.gradA],
  );
  await t.sql(
    `insert into public.penalties (graduate_id, reason) values ($1, 'late_cancel')`,
    [w.gradB],
  );
  await t.sql(
    `insert into public.appeals (graduate_id, penalty_id, reason) values ($1, $2, '병원 진료')`,
    [w.gradA, penA],
  );
  await t.sql(
    `insert into public.recommendations (graduate_id, item_type, item_id, reason) values ($1, 'program', $3, '이유'), ($2, 'program', $3, '이유')`,
    [w.gradA, w.gradB, w.p1],
  );
  await t.sql(
    `insert into public.notifications (user_id, type, target_id) values ($1, 'application_result', $3), ($2, 'application_result', $3)`,
    [w.gradA, w.gradB, w.appA],
  );
  await t.sql(
    `insert into public.notification_prefs (user_id, type, enabled) values ($1, 'reminder', false), ($2, 'reminder', true)`,
    [w.gradA, w.gradB],
  );
  await t.sql(
    `insert into public.ai_calls (user_id, purpose, tokens_in, tokens_out) values ($1, 'summarize_note', 10, 5), ($2, 'summarize_note', 1, 1)`,
    [w.c1, w.c3],
  );
  await t.sql(
    `insert into public.counselor_slots (counselor_id, starts_at, ends_at, channel)
     values ($1, now() + interval '1 day', now() + interval '1 day 30 min', 'phone'),
            ($2, now() + interval '1 day', now() + interval '1 day 30 min', 'video')`,
    [w.c1, w.c3],
  );
  await t.sql(
    `insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at) values ($1, $2, 'next_contact', now()), ($3, $4, 'crisis_contact', now())`,
    [w.c1, w.gradA, w.c3, w.gradB],
  );
  // 상태 이력은 graduates.status 변경 트리거로 생긴다
  await t.sql(
    `update public.graduates set status = 'resting' where user_id = $1`,
    [w.gradA],
  );
});
afterAll(() => t.close());

describe("졸업생 본인 것만 읽기", () => {
  it.each([
    ["checkin_drafts", "graduate_id"],
    ["status_history", "graduate_id"],
    ["wishlists", "graduate_id"],
    ["penalties", "graduate_id"],
    ["appeals", "graduate_id"],
    ["recommendations", "graduate_id"],
    ["notifications", "user_id"],
    ["notification_prefs", "user_id"],
  ])(
    "%s: 본인 것만 보이고 담당 상담사·관리자에게도 안 보인다",
    async (table, col) => {
      const mine = await t.asUser<Record<string, string>>(
        w.gradA,
        `select ${col} as owner from public.${table}`,
      );
      expect(mine.length).toBeGreaterThan(0);
      expect(new Set(mine.map((r) => r.owner))).toEqual(new Set([w.gradA]));
      for (const who of [w.c1, w.admin]) {
        expect(
          await t.asUser(
            who,
            `select 1 from public.${table} where ${col} = $1`,
            [w.gradA],
          ),
        ).toEqual([]);
      }
    },
  );

  it("직접 쓰기는 RPC 전용이라 불가", async () => {
    await expect(
      t.asUser(
        w.gradA,
        `insert into public.wishlists (graduate_id, program_id) values ($1, $2)`,
        [w.gradA, w.p2],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asUser(
        w.gradA,
        `update public.notifications set read_at = now() where user_id = $1`,
        [w.gradA],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asUser(
        w.gradA,
        `update public.checkin_drafts set answers = '{}' where graduate_id = $1`,
        [w.gradA],
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("상태 이력에 바꾼 주체가 남는다", async () => {
    const rows = await t.asUser(
      w.gradA,
      `select from_status, to_status, actor_type from public.status_history order by created_at, from_status nulls first`,
    );
    expect(rows).toEqual([
      { from_status: null, to_status: "active", actor_type: "system" },
      { from_status: "active", to_status: "resting", actor_type: "system" },
    ]);
  });
});

describe("상담사 본인 것만 읽기", () => {
  it.each([["counselor_slots"], ["counselor_tasks"]])("%s", async (table) => {
    const mine = await t.asUser<{ counselor_id: string }>(
      w.c1,
      `select counselor_id from public.${table}`,
    );
    expect(mine.map((r) => r.counselor_id)).toEqual([w.c1]);
    expect(await t.asUser(w.gradA, `select 1 from public.${table}`)).toEqual(
      [],
    );
    expect(await t.asUser(w.admin, `select 1 from public.${table}`)).toEqual(
      [],
    );
  });

  it("ai_calls: 본인 호출 기록만", async () => {
    const mine = await t.asUser<{ user_id: string }>(
      w.c1,
      `select user_id from public.ai_calls`,
    );
    expect(mine.map((r) => r.user_id)).toEqual([w.c1]);
    expect(await t.asUser(w.admin, `select 1 from public.ai_calls`)).toEqual(
      [],
    );
  });
});

describe("service_role 전용", () => {
  it.each([
    ["graduate_roster"],
    ["departments"],
    ["notification_templates"],
    ["feature_flags"],
    ["job_runs"],
    ["events"],
  ])(
    "%s: 로그인 사용자는 관리자라도 직접 접근 불가, service_role은 가능",
    async (table) => {
      for (const who of [w.gradA, w.c1, w.admin]) {
        await expect(
          t.asUser(who, `select 1 from public.${table}`),
        ).rejects.toThrow(/permission denied/);
      }
      await expect(
        t.asService(`select 1 from public.${table}`),
      ).resolves.toBeDefined();
    },
  );
});

describe("program_operators", () => {
  it("상담사는 자기 지정만, 관리자는 전부 본다", async () => {
    expect(
      await t.asUser(w.c2, `select program_id from public.program_operators`),
    ).toEqual([{ program_id: w.p1 }]);
    expect(
      await t.asUser(w.c1, `select 1 from public.program_operators`),
    ).toEqual([]);
    expect(
      await t.asUser(w.gradA, `select 1 from public.program_operators`),
    ).toEqual([]);
    expect(
      (await t.asUser(w.admin, `select 1 from public.program_operators`))
        .length,
    ).toBe(1);
  });
});

describe("비활성 계정", () => {
  it("비활성화된 상담사는 담당 졸업생도 못 본다", async () => {
    expect(
      await t.asUser(
        w.c3,
        `select 1 from public.graduates where user_id = $1`,
        [w.gradB],
      ),
    ).toHaveLength(1);
    await t.sql(`update public.users set is_active = false where id = $1`, [
      w.c3,
    ]);
    expect(
      await t.asUser(
        w.c3,
        `select 1 from public.graduates where user_id = $1`,
        [w.gradB],
      ),
    ).toEqual([]);
    expect(
      await t.asUser(w.c3, `select public.current_user_role() as r`),
    ).toEqual([{ r: null }]);
    const logs = await t.sql<{
      action: string;
      detail: { new: { is_active: boolean } };
    }>(
      `select action, detail from public.audit_logs where target_id = $1 order by id`,
      [w.c3],
    );
    // 첫 기록은 fixtures의 역할 지정(graduate → counselor), 두 번째가 비활성화
    expect(logs.at(-1)).toEqual({
      action: "users_update",
      detail: {
        old: { role: "counselor", is_active: true },
        new: { role: "counselor", is_active: false },
      },
    });
  });
});
