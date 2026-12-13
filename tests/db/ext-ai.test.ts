import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { seedWorld, type World } from "./fixtures";
import { call } from "./staff-fixtures";

/**
 * 확장 X13 AI 확장(20261218005000_ext_ai.sql): ai_ext_quota, ai_ext_reserve, ai_ext_finish.
 * 용도별 기능 스위치(기본 꺼짐)·역할·사용자당 하루 한도. 데이터는 모두 가상이다.
 */

let t: TestDb;
let w: World;

const FLAGS = [
  "ai_counsel_briefing",
  "ai_program_tagging",
  "ai_interview_questions",
  "ai_faq_assistant",
];

beforeAll(async () => {
  t = await createTestDb();
  w = await seedWorld(t);
});
afterAll(() => t.close());

beforeEach(async () => {
  await t.sql(`delete from public.ai_calls`);
  await t.sql(
    `update public.feature_flags set enabled = true where name = any($1::text[])`,
    [FLAGS],
  );
  await t.sql(
    `update public.settings set value = '30' where key = 'ai.daily_call_limit'`,
  );
  await t.sql(
    `update public.settings set value = '3' where key = 'ai.interview_questions_daily_limit'`,
  );
});

async function callsOf(uid: string) {
  return t.sql<{ purpose: string; tokens_in: number; tokens_out: number }>(
    `select purpose, tokens_in, tokens_out from public.ai_calls where user_id = $1 order by created_at`,
    [uid],
  );
}

describe("기본값", () => {
  it("기능 스위치 4개는 기본 꺼짐, 한도 설정값이 있다", async () => {
    const db = await createTestDb();
    try {
      const flags = await db.sql<{ name: string; enabled: boolean }>(
        `select name, enabled from public.feature_flags where name = any($1::text[]) order by name`,
        [FLAGS],
      );
      expect(flags).toHaveLength(4);
      expect(flags.every((f) => f.enabled === false)).toBe(true);
      const settings = await db.sql<{ key: string }>(
        `select key from public.settings where key like 'ai.%_daily_limit' and key <> 'ai.daily_call_limit' order by key`,
      );
      expect(settings.map((s) => s.key)).toEqual([
        "ai.counsel_briefing_daily_limit",
        "ai.faq_assistant_daily_limit",
        "ai.interview_questions_daily_limit",
        "ai.program_tagging_daily_limit",
      ]);
    } finally {
      await db.close();
    }
  });
});

describe("ai_ext_quota", () => {
  it("용도별 한도와 남은 횟수를 돌려준다", async () => {
    const q = await call(t, w.gradA, "ai_ext_quota($1)", [
      "interview_questions",
    ]);
    expect(q).toEqual({
      enabled: true,
      used_today: 0,
      limit: 3,
      remaining: 3,
    });
  });

  it("기능 스위치가 꺼지면 enabled = false", async () => {
    await t.sql(
      `update public.feature_flags set enabled = false where name = 'ai_faq_assistant'`,
    );
    const q = await call(t, w.gradA, "ai_ext_quota($1)", ["faq_assistant"]);
    expect(q.enabled).toBe(false);
  });

  it("역할이 맞지 않으면 forbidden, 모르는 용도는 invalid_input", async () => {
    await expect(
      call(t, w.gradA, "ai_ext_quota($1)", ["counsel_briefing"]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, w.c1, "ai_ext_quota($1)", ["program_tagging"]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, w.admin, "ai_ext_quota($1)", ["interview_questions"]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, w.c1, "ai_ext_quota($1)", ["note_summary"]),
    ).rejects.toThrow(/invalid_input/);
    // 도우미는 로그인한 사용자 누구나
    expect(
      (await call(t, w.c1, "ai_ext_quota($1)", ["faq_assistant"])).enabled,
    ).toBe(true);
  });
});

describe("ai_ext_reserve / ai_ext_finish", () => {
  it("잡을 때마다 하루 한도가 줄고, 한도에 닿으면 daily_limit", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await call(t, w.gradA, "ai_ext_reserve($1)", [
        "interview_questions",
      ]);
      expect(r.remaining).toBe(2 - i);
    }
    await expect(
      call(t, w.gradA, "ai_ext_reserve($1)", ["interview_questions"]),
    ).rejects.toThrow(/daily_limit/);
    // 다른 사용자와 섞이지 않는다
    expect(
      (await call(t, w.gradB, "ai_ext_quota($1)", ["interview_questions"]))
        .remaining,
    ).toBe(3);
  });

  it("공용 한도 ai.daily_call_limit도 지킨다", async () => {
    await t.sql(
      `update public.settings set value = '1' where key = 'ai.daily_call_limit'`,
    );
    await t.sql(
      `insert into public.ai_calls (user_id, purpose) values ($1, 'note_summary')`,
      [w.c1],
    );
    await expect(
      call(t, w.c1, "ai_ext_reserve($1)", ["counsel_briefing"]),
    ).rejects.toThrow(/daily_limit/);
  });

  it("어제(KST) 호출은 세지 않는다", async () => {
    await t.sql(
      `insert into public.ai_calls (user_id, purpose, created_at)
       select $1, 'interview_questions', now() - interval '2 day' from generate_series(1, 5)`,
      [w.gradA],
    );
    const q = await call(t, w.gradA, "ai_ext_quota($1)", [
      "interview_questions",
    ]);
    expect(q.remaining).toBe(3);
  });

  it("기능 스위치가 꺼지면 feature_disabled", async () => {
    await t.sql(
      `update public.feature_flags set enabled = false where name = 'ai_counsel_briefing'`,
    );
    await expect(
      call(t, w.c1, "ai_ext_reserve($1)", ["counsel_briefing"]),
    ).rejects.toThrow(/feature_disabled/);
  });

  it("보냈으면 토큰 수를 적고, 다시 불러도 결과가 같다", async () => {
    const r = await call(t, w.admin, "ai_ext_reserve($1)", ["program_tagging"]);
    const f1 = await call(t, w.admin, "ai_ext_finish($1, $2, $3, $4)", [
      r.call_id,
      true,
      120,
      30,
    ]);
    expect(f1).toEqual({ call_id: r.call_id, finished: true });
    // 두 번째 호출(다른 값, 보내지 않음)은 이미 적힌 줄을 바꾸지 않는다
    await call(t, w.admin, "ai_ext_finish($1, $2, $3, $4)", [
      r.call_id,
      false,
      0,
      0,
    ]);
    expect(await callsOf(w.admin)).toEqual([
      { purpose: "program_tagging", tokens_in: 120, tokens_out: 30 },
    ]);
  });

  it("보내지 않았으면 잡아 둔 줄을 지워 한도에서 빼 준다", async () => {
    const r = await call(t, w.gradA, "ai_ext_reserve($1)", ["faq_assistant"]);
    await call(t, w.gradA, "ai_ext_finish($1, $2, $3, $4)", [
      r.call_id,
      false,
      0,
      0,
    ]);
    expect(await callsOf(w.gradA)).toEqual([]);
    const again = await call(t, w.gradA, "ai_ext_finish($1, $2, $3, $4)", [
      r.call_id,
      false,
      0,
      0,
    ]);
    expect(again.finished).toBe(false);
  });

  it("남의 줄이나 MVP 용도 줄은 고치지 못한다", async () => {
    const r = await call(t, w.gradA, "ai_ext_reserve($1)", ["faq_assistant"]);
    const other = await call(t, w.gradB, "ai_ext_finish($1, $2, $3, $4)", [
      r.call_id,
      false,
      0,
      0,
    ]);
    expect(other.finished).toBe(false);
    const [{ id }] = await t.sql<{ id: string }>(
      `insert into public.ai_calls (user_id, purpose) values ($1, 'note_summary') returning id`,
      [w.c1],
    );
    const mvp = await call(t, w.c1, "ai_ext_finish($1, $2, $3, $4)", [
      id,
      false,
      0,
      0,
    ]);
    expect(mvp.finished).toBe(false);
    expect(await callsOf(w.gradA)).toHaveLength(1);
    expect(await callsOf(w.c1)).toHaveLength(1);
  });

  it("음수 토큰은 invalid_input", async () => {
    const r = await call(t, w.gradA, "ai_ext_reserve($1)", ["faq_assistant"]);
    await expect(
      call(t, w.gradA, "ai_ext_finish($1, $2, $3, $4)", [
        r.call_id,
        true,
        -1,
        0,
      ]),
    ).rejects.toThrow(/invalid_input/);
  });
});

describe("실행 권한", () => {
  it("로그인하지 않으면 세 RPC 모두 실행 권한이 없다", async () => {
    for (const expr of [
      "ai_ext_quota('faq_assistant')",
      "ai_ext_reserve('faq_assistant')",
      "ai_ext_finish(gen_random_uuid(), false, 0, 0)",
    ]) {
      await expect(t.asAnon(`select public.${expr}`)).rejects.toThrow(
        /permission denied/,
      );
    }
  });

  it("내부 도우미는 로그인한 사용자도 직접 부를 수 없다", async () => {
    await expect(
      t.asUser(w.gradA, `select public.ai_ext_usage($1, 'faq_assistant')`, [
        w.gradB,
      ]),
    ).rejects.toThrow(/permission denied/);
  });
});
