import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGraduate } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/** 추천 이유 AI 문장 채우기 준비·저장 (refresh_recommendations 서버 경로, 추천 이유 캐시). */
describe("prepare_recommendation_reasons / save_recommendation_reason", () => {
  let t: TestDb;
  let grad: string;
  let checkinId: string;
  const programs: string[] = [];
  const recs: string[] = [];
  const PREFIX = "reco-reason:p1:";
  const NOW = "2026-12-14 03:00:00+00";

  type Cand = {
    recommendation_id: string;
    cache_key: string;
    program_title: string;
    desired_jobs: string[];
  };
  const prepare = (limit: number | null = null) =>
    t.asService<Cand>(
      `select recommendation_id, cache_key, program_title, desired_jobs
         from public.prepare_recommendation_reasons($1, $2, 3, $3)`,
      [PREFIX, limit, NOW],
    );

  beforeAll(async () => {
    t = await createTestDb();
    grad = await createGraduate(t, {
      email: "reason@example.test",
      name: "테스트 추천",
      studentNo: "C0000001",
      dept: "가상학과",
      counselorId: null,
    });
    [{ id: checkinId }] = await t.sql<{ id: string }>(
      `insert into public.checkins (graduate_id, status, desired_jobs, stage) values ($1, 'job_seeking', '{marketing}', 'documents') returning id`,
      [grad],
    );
    for (let i = 0; i < 5; i += 1) {
      const [{ id }] = await t.sql<{ id: string }>(
        `insert into public.programs (type, title, job_tags, selection_type, capacity, apply_opens_at, apply_closes_at)
         values ('training', $1, '{marketing}', 'first_come', 10, '2026-12-01', '2026-12-31') returning id`,
        [`가상 교육 ${i}`],
      );
      programs.push(id);
      const [{ id: rec }] = await t.sql<{ id: string }>(
        `insert into public.recommendations (graduate_id, item_type, item_id, reason, score)
         values ($1, 'program', $2, '템플릿 문장', $3) returning id`,
        [grad, id, 100 - i],
      );
      recs.push(rec);
    }
    // E15가 합쳐진 DB면 홈 노출 순서(home_rank)가 있는 항목만 대상이다. 점수 순으로 매겨 둔다
    const [{ has }] = await t.sql<{ has: boolean }>(
      `select exists (select 1 from information_schema.columns
                       where table_schema = 'public' and table_name = 'recommendations' and column_name = 'home_rank') as has`,
    );
    if (has)
      await t.sql(
        `update public.recommendations r set home_rank = x.n
           from (select id, row_number() over (order by score desc) as n from public.recommendations) x
          where x.id = r.id`,
      );
    // 관심 없음을 누른 추천은 제외
    await t.sql(
      `update public.recommendations set dismissed_at = now() where id = $1`,
      [recs[1]],
    );
  });
  afterAll(() => t.close());

  it("졸업생마다 점수 상위 3개(관심 없음 제외)를 캐시 키와 함께 돌려준다", async () => {
    const rows = await prepare();
    expect(rows.map((r) => r.recommendation_id)).toEqual([
      recs[0],
      recs[2],
      recs[3],
    ]);
    expect(rows[0].cache_key).toBe(
      `${PREFIX}${grad}:${programs[0]}:${checkinId}`,
    );
    expect(rows[0]).toMatchObject({
      program_title: "가상 교육 0",
      desired_jobs: ["marketing"],
    });
  });

  it("저장한 AI 문장은 캐시되어 다시 고르지 않고, 템플릿으로 덮여도 캐시 문장으로 되돌린다", async () => {
    const [first] = await prepare(1);
    await t.asService(
      `select public.save_recommendation_reason($1, $2, $3, 'model-x')`,
      [first.recommendation_id, "AI가 쓴 문장이에요.", first.cache_key],
    );
    expect((await prepare()).map((r) => r.recommendation_id)).toEqual([
      recs[2],
      recs[3],
    ]);

    await t.sql(
      `update public.recommendations set reason = '템플릿 문장' where id = $1`,
      [recs[0]],
    );
    await prepare();
    const [row] = await t.sql<{ reason: string }>(
      `select reason from public.recommendations where id = $1`,
      [recs[0]],
    );
    expect(row.reason).toBe("AI가 쓴 문장이에요.");
  });

  it("기능 스위치 ai_recommendation_reason이 꺼져 있으면 AI 대상은 없다", async () => {
    await t.sql(
      `update public.feature_flags set enabled = false where name = 'ai_recommendation_reason'`,
    );
    try {
      expect(await prepare()).toEqual([]);
    } finally {
      await t.sql(
        `update public.feature_flags set enabled = true where name = 'ai_recommendation_reason'`,
      );
    }
  });

  it("캐시 키 없이 저장하면(템플릿 문장) 캐시하지 않는다", async () => {
    await t.asService(
      `select public.save_recommendation_reason($1, '템플릿 문장 2')`,
      [recs[2]],
    );
    expect((await prepare()).map((r) => r.recommendation_id)).toContain(
      recs[2],
    );
    await expect(
      t.asService(`select public.save_recommendation_reason($1, ' ')`, [
        recs[2],
      ]),
    ).rejects.toThrow(/invalid_input/);
  });

  it("클라이언트는 부를 수 없다", async () => {
    await expect(
      t.asUser(
        grad,
        `select * from public.prepare_recommendation_reasons('reco-reason:p1:')`,
      ),
    ).rejects.toThrow();
  });
});
