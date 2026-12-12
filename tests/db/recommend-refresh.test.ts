import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { errorOf, insertCheckin, makeGraduate } from "./graduate-helpers";
import { DAY_MS } from "@/lib/scoring/common";
import {
  pickHomeRecommendations,
  recommend,
  recommendationReason,
} from "@/lib/scoring/recommend";
import type { ItemKind, ProgramStats } from "@/lib/scoring/types";
import {
  toScoringApplication,
  toScoringCheckin,
  toScoringGraduate,
  toScoringItemKind,
  toScoringJobPosting,
  toScoringProgram,
  type ApplicationWithProgramRow,
  type CheckinRow,
  type GraduateRow,
  type JobPostingRow,
  type ProgramRow,
} from "@/lib/codes";

/**
 * 계획서 E15: refresh_recommendations가 lib/scoring/recommend.ts와 같은 점수·제외·정렬·홈 3개·이유 문장을 낸다.
 * 사례는 lib/scoring/recommend.test.ts의 대표 사례를 DB로 옮겼다. 각 졸업생마다 DB 행을 lib/codes로 바꿔
 * TS recommend()에 넣은 결과와 SQL 결과를 통째로 비교한다.
 */

const NOW = "2026-12-13T01:00:00.000Z";
const inDays = (n: number) =>
  new Date(Date.parse(NOW) + n * DAY_MS).toISOString();

let t: TestDb;
const ids: Record<string, string> = {};

async function program(name: string, over: Record<string, unknown> = {}) {
  const p = {
    type: "camp",
    title: `프로그램 ${name}`,
    job_tags: [] as string[],
    selection_type: "first_come",
    capacity: 10,
    apply_opens_at: inDays(-1),
    apply_closes_at: inDays(30),
    starts_at: inDays(40),
    ends_at: inDays(41),
    eligibility: {},
    region: null,
    employment_type: null,
    status: "active",
    created_at: inDays(-10),
    ...over,
  };
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.programs (type, title, job_tags, selection_type, capacity, apply_opens_at, apply_closes_at,
       starts_at, ends_at, eligibility, region, employment_type, status, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
    [
      p.type,
      p.title,
      p.job_tags,
      p.selection_type,
      p.capacity,
      p.apply_opens_at,
      p.apply_closes_at,
      p.starts_at,
      p.ends_at,
      JSON.stringify(p.eligibility),
      p.region,
      p.employment_type,
      p.status,
      p.created_at,
    ],
  );
  ids[name] = id;
  return id;
}

async function posting(
  name: string,
  over: {
    tags?: string[];
    region?: string | null;
    deadline?: string | null;
    created_at?: string;
  } = {},
) {
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.job_postings (company, title, tags, region, deadline, created_at)
     values ('가상기업', $1, $2, $3, $4, coalesce($5::timestamptz, now())) returning id`,
    [
      `공고 ${name}`,
      over.tags ?? [],
      over.region ?? null,
      over.deadline ?? null,
      over.created_at ?? null,
    ],
  );
  ids[name] = id;
  return id;
}

/** 다른 졸업생들의 신청으로 경쟁률을 맞춘다 */
async function fillApplications(programId: string, n: number) {
  for (let i = 0; i < n; i += 1) {
    const g = await makeGraduate(t, { dept: "채우기학과" });
    await t.sql(
      `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'submitted')`,
      [programId, g],
    );
  }
}

const nameOf = (id: string) =>
  Object.keys(ids).find((k) => ids[k] === id) ?? id;

/** DB 행 → lib/codes → TS recommend() */
async function tsResult(g: string) {
  const [grad] = await t.sql<GraduateRow>(
    `select user_id, dept, degree, grad_date::text as grad_date, status, consent_at from public.graduates where user_id = $1`,
    [g],
  );
  const [ck] = await t.sql<CheckinRow>(
    `select status, desired_jobs, desired_region, desired_employment_type, stage, needs, mood, created_at
     from public.checkins where graduate_id = $1 order by created_at desc limit 1`,
    [g],
  );
  const programs = await t.sql<ProgramRow & { stats: ProgramStats }>(
    `select p.*, to_jsonb(s) as stats from public.programs p join public.program_stats s on s.program_id = p.id`,
  );
  const postings = await t.sql<JobPostingRow>(
    `select * from public.job_postings`,
  );
  const apps = await t.sql<ApplicationWithProgramRow>(
    `select a.program_id, a.status, p.selection_type, p.starts_at, p.ends_at
     from public.applications a join public.programs p on p.id = a.program_id where a.graduate_id = $1`,
    [g],
  );
  const penalties = await t.sql<{ until: string }>(
    `select until from public.penalties where graduate_id = $1 and lifted_at is null`,
    [g],
  );
  const dismissed = await t.sql<{ kind: string }>(
    `select distinct case when r.item_type = 'job_posting' then 'job_posting' else p.type end as kind
     from public.recommendations r left join public.programs p on p.id = r.item_id
     where r.graduate_id = $1 and r.dismissed_at is not null`,
    [g],
  );
  const dismissedIds = new Set(
    (
      await t.sql<{ item_id: string }>(
        `select item_id from public.recommendations where graduate_id = $1 and dismissed_at is not null`,
        [g],
      )
    ).map((r) => r.item_id),
  );
  const result = recommend({
    graduate: toScoringGraduate(grad),
    checkin: ck ? toScoringCheckin(ck) : null,
    programs: programs.map((p) => toScoringProgram(p, p.stats)),
    jobPostings: postings.map(toScoringJobPosting),
    applications: apps.map(toScoringApplication),
    penalties,
    dismissedKinds: dismissed.map((d) => toScoringItemKind(d.kind) as ItemKind),
    now: NOW,
  });
  // SQL 추가 규칙: "관심 없음"을 누른 항목 자체는 홈에서 뺀다
  const home = pickHomeRecommendations(
    result.ranked.filter((x) => !dismissedIds.has(x.item_id)),
  );
  return { ...result, home };
}

type Row = {
  item_type: string;
  item_id: string;
  score: number;
  rank: number;
  home_rank: number | null;
  reason: string;
};

async function refresh(g: string) {
  await t.asService(`select public.refresh_recommendations_at($1, $2)`, [
    g,
    NOW,
  ]);
  return t.sql<Row>(
    `select item_type, item_id, score, rank, home_rank, reason from public.recommendations
     where graduate_id = $1 and rank is not null order by rank`,
    [g],
  );
}

/** SQL과 TS가 같은지 통째로 비교하고 SQL 행을 돌려준다 */
async function expectParity(g: string) {
  const rows = await refresh(g);
  const ts = await tsResult(g);
  expect(rows.map((r) => [nameOf(r.item_id), r.score])).toEqual(
    ts.ranked.map((x) => [nameOf(x.item_id), x.score]),
  );
  expect(rows.map((r) => r.reason)).toEqual(
    ts.ranked.map((x) => recommendationReason(x)),
  );
  expect(
    rows
      .filter((r) => r.home_rank != null)
      .sort((a, b) => a.home_rank! - b.home_rank!)
      .map((r) => nameOf(r.item_id)),
  ).toEqual(ts.home.map((x) => nameOf(x.item_id)));
  const [{ ex }] = await t.sql<{
    ex: { item_id: string; exclusions: string[] }[];
  }>(
    `select coalesce(jsonb_agg(jsonb_build_object('item_id', item_id, 'exclusions', exclusions)), '[]') as ex
     from public.compute_recommendations($1, $2) where cardinality(exclusions) > 0`,
    [g, NOW],
  );
  expect(
    Object.fromEntries(ex.map((e) => [nameOf(e.item_id), e.exclusions])),
  ).toEqual(
    Object.fromEntries(ts.excluded.map((e) => [nameOf(e.item_id), e.reasons])),
  );
  return rows;
}

let main: string;

beforeAll(async () => {
  t = await createTestDb();

  // 추천 점수 요소 사례 (recommend.test.ts "추천 점수 요소")
  await program("P1", {
    type: "internship",
    job_tags: ["marketing", "sales", "planning"],
    region: "daegu_gyeongbuk",
    employment_type: "intern",
  });
  await program("P2", {
    type: "training",
    job_tags: ["marketing"],
    region: "online",
    apply_closes_at: inDays(5),
    capacity: 2,
  });
  await program("P3", { type: "camp", region: "capital" });
  await program("Pd", { type: "camp", title: "관심 없음 누를 캠프" });
  await posting("J2", {
    tags: ["sales", "marketing"],
    region: "daegu_gyeongbuk",
    deadline: "2026-12-31T15:00:00Z",
  });
  await posting("J1", {
    tags: ["marketing"],
    region: "daegu_gyeongbuk",
    deadline: "2026-12-15T15:00:00Z",
  });
  await fillApplications(ids.P1, 5); // 5/10 여유
  await fillApplications(ids.P2, 3); // 3/2 여유 아님

  // 제외 조건 사례 (recommend.test.ts "추천 제외 조건")
  await program("Q", { starts_at: inDays(23), ends_at: inDays(38) });
  await program("ineligible", { eligibility: { grad_within_months: 12 } });
  await program("applied");
  await program("cancelledApp");
  await program("conflict", { starts_at: inDays(28), ends_at: inDays(30) });
  await program("touching", { starts_at: inDays(38), ends_at: inDays(39) });
  await program("selective", { selection_type: "selective" });
  await program("closed", {
    apply_closes_at: new Date(Date.parse(NOW) - 3600_000).toISOString(),
    apply_opens_at: inDays(-3),
  });
  await program("opCancelled", { status: "cancelled" });
  await program("notOpenYet", { apply_opens_at: inDays(2) }); // 오픈 전: 예상 경쟁률(담기 0) → 여유
  await posting("J-old", { deadline: "2026-12-12T15:00:00Z" });
  await posting("J-today", { deadline: "2026-12-13T15:00:00Z" });

  main = await makeGraduate(t, { dept: "경영학과", gradDate: "2024-02-15" });
  await insertCheckin(t, main, {
    desired_jobs: ["marketing", "sales"],
    desired_region: "daegu_gyeongbuk",
    desired_employment_type: "intern",
    stage: "documents",
    needs: ["document_review", "internship"],
    created_at: "2026-12-10T00:00:00Z",
  });
  await t.sql(
    `insert into public.applications (program_id, graduate_id, status) values ($1, $4, 'waitlisted'), ($2, $4, 'cancelled'), ($3, $4, 'confirmed')`,
    [ids.applied, ids.cancelledApp, ids.Q, main],
  );
  await t.sql(
    `insert into public.penalties (graduate_id, reason, until) values ($1, '가상 불참', $2)`,
    [main, inDays(10)],
  );
});
afterAll(() => t.close());

describe("점수·제외·정렬이 lib/scoring과 같다", () => {
  it("관심 없음 전: 전체 일치와 대표 점수 (P1 95, P2 80, J2 70, J1 45)", async () => {
    const rows = await expectParity(main);
    const score = Object.fromEntries(
      rows.map((r) => [nameOf(r.item_id), r.score]),
    );
    expect(score).toMatchObject({ P1: 95, P2: 80, J2: 70, J1: 45 });
    const order = rows.map((r) => nameOf(r.item_id));
    expect(order.slice(0, 4)).toEqual(["P1", "P2", "J2", "J1"]);
  });

  it("제외: 자격, 이미 신청, 일정 중복(닫힌 구간), 신청 제한(선발형만), 마감, 운영 취소, 지난 공고", async () => {
    const [{ ex }] = await t.sql<{ ex: Record<string, string[]> }>(
      `select jsonb_object_agg(item_id, exclusions) as ex from public.compute_recommendations($1, $2) where cardinality(exclusions) > 0`,
      [main, NOW],
    );
    expect(
      Object.fromEntries(Object.entries(ex).map(([k, v]) => [nameOf(k), v])),
    ).toEqual({
      Q: ["already_applied"],
      ineligible: ["not_eligible"],
      applied: ["already_applied"],
      conflict: ["schedule_conflict"],
      touching: ["schedule_conflict"],
      selective: ["penalized"],
      closed: ["closed"],
      opCancelled: ["closed"],
      "J-old": ["closed"],
    });
  });

  it("홈 3개: P1, P2, J2 (채용공고 최대 1개), 템플릿 이유 문장", async () => {
    const rows = await refresh(main);
    const home = rows.filter((r) => r.home_rank != null);
    expect(home.map((r) => nameOf(r.item_id))).toEqual(["P1", "P2", "J2"]);
    expect(home.map((r) => r.reason)).toEqual([
      "희망하신 마케팅·영업 직무와 같고, 필요하신 인턴십·일경험 도움과 이어지는 인턴십이에요.",
      "희망하신 마케팅 직무와 같고, 지금 서류 준비 단계에 맞는 교육 프로그램이에요.",
      "희망하신 마케팅·영업 직무와 같고, 희망 지역과 맞는 채용공고예요.",
    ]);
    for (const r of rows) expect(r.reason).not.toMatch(/미취업|위험|취약/);
  });

  it("채용공고가 위에 몰려도 홈에는 1개만", async () => {
    await posting("JA", { tags: ["it", "research"], region: "capital" });
    await posting("JB", { tags: ["it", "research"] });
    await posting("JC", { tags: ["it"] });
    const g = await makeGraduate(t, {
      dept: "컴퓨터학과",
      gradDate: "2025-02-20",
    });
    await insertCheckin(t, g, {
      desired_jobs: ["it", "research"],
      desired_region: "capital",
      created_at: "2026-12-11T00:00:00Z",
    });
    const rows = await expectParity(g);
    expect(rows.slice(0, 3).map((r) => nameOf(r.item_id))).toEqual([
      "JA",
      "JB",
      "JC",
    ]);
    const home = rows
      .filter((r) => r.home_rank != null)
      .map((r) => r.item_type);
    expect(home).toHaveLength(3);
    expect(home.filter((x) => x === "job_posting")).toHaveLength(1);
  });

  it("체크인이 없으면 공통 요소만 (여유·마감 임박)", async () => {
    const g = await makeGraduate(t, { dept: "가상학과" });
    const rows = await expectParity(g);
    expect(rows.find((r) => nameOf(r.item_id) === "P2")!.score).toBe(5);
  });
});

describe("관심 없음, 노출·클릭·신청 기록", () => {
  let g: string;
  beforeAll(async () => {
    g = await makeGraduate(t, { dept: "경영학과", gradDate: "2024-02-15" });
    await insertCheckin(t, g, {
      desired_jobs: ["marketing"],
      stage: "exploring",
      needs: ["counseling"],
      created_at: "2026-12-11T00:00:00Z",
    });
  });

  it("같은 유형 -20, 누른 항목은 홈에서 빠짐, 두 번 눌러도 같다", async () => {
    const before = Object.fromEntries(
      (await expectParity(g)).map((r) => [nameOf(r.item_id), r.score]),
    );
    const [{ r }] = await t.asUser<{
      r: { kind: string; dismissed_at: string };
    }>(g, `select public.dismiss_recommendation('program', $1) as r`, [ids.Pd]);
    expect(r.kind).toBe("camp");
    const [{ r: again }] = await t.asUser<{ r: { dismissed_at: string } }>(
      g,
      `select public.dismiss_recommendation('program', $1) as r`,
      [ids.Pd],
    );
    expect(again.dismissed_at).toBe(r.dismissed_at);
    const rows = await expectParity(g);
    const after = Object.fromEntries(
      rows.map((x) => [nameOf(x.item_id), x.score]),
    );
    expect(after.P3).toBe(before.P3 - 20);
    expect(after.Pd).toBe(before.Pd - 20);
    expect(rows.find((x) => nameOf(x.item_id) === "Pd")!.home_rank).toBeNull();
  });

  it("노출·클릭은 처음 시각만, 이벤트는 매번. 신청하면 applied_at", async () => {
    const [row] = await t.asUser<{ item_id: string; home_rank: number }>(
      g,
      `select item_id, home_rank from public.recommendations
       where home_rank is not null and item_type = 'program' order by home_rank limit 1`,
    );
    const view = async (action: string) =>
      (
        await t.asUser<{
          r: {
            viewed_at: string;
            clicked_at: string | null;
            home_rank: number;
          };
        }>(g, `select public.track_recommendation('program', $1, $2) as r`, [
          row.item_id,
          action,
        ])
      )[0].r;
    const v1 = await view("viewed");
    const v2 = await view("viewed");
    expect(v2.viewed_at).toBe(v1.viewed_at);
    expect(v1.clicked_at).toBeNull();
    const c = await view("clicked");
    expect(c.clicked_at).not.toBeNull();
    const ev = await t.sql<{ name: string; props: { home_rank: number } }>(
      `select name, props from public.events where name like 'recommendation_%' and graduate_hash = public.graduate_hash($1) order by id`,
      [g],
    );
    expect(ev.map((e) => e.name)).toEqual([
      "recommendation_viewed",
      "recommendation_viewed",
      "recommendation_clicked",
    ]);
    expect(ev[0].props.home_rank).toBe(row.home_rank);

    await t.sql(
      `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'submitted')`,
      [row.item_id, g],
    );
    const [rec] = await t.sql<{
      applied_at: string | null;
      rank: number | null;
    }>(
      `select applied_at, rank from public.recommendations where graduate_id = $1 and item_id = $2`,
      [g, row.item_id],
    );
    expect(rec.applied_at).not.toBeNull();
    // 신청한 항목은 다음 갱신에서 추천 대상이 아니지만 기록은 남는다
    await refresh(g);
    const [kept] = await t.sql<{
      applied_at: string | null;
      rank: number | null;
    }>(
      `select applied_at, rank from public.recommendations where graduate_id = $1 and item_id = $2`,
      [g, row.item_id],
    );
    expect(kept.rank).toBeNull();
    expect(kept.applied_at).not.toBeNull();
  });

  it("AI가 쓴 이유는 점수 요소가 그대로면 남고, 바뀌면 템플릿으로 돌아간다", async () => {
    await t.sql(
      `update public.recommendations set reason = 'AI 문장', reason_source = 'ai' where graduate_id = $1 and item_id = $2`,
      [g, ids.notOpenYet],
    );
    await refresh(g);
    const get = async () =>
      (
        await t.sql<{ reason: string; reason_source: string }>(
          `select reason, reason_source from public.recommendations where graduate_id = $1 and item_id = $2`,
          [g, ids.notOpenYet],
        )
      )[0];
    expect(await get()).toEqual({ reason: "AI 문장", reason_source: "ai" });
    await insertCheckin(t, g, {
      desired_jobs: ["sales"],
      stage: "documents",
      created_at: "2026-12-12T00:00:00Z",
    });
    await refresh(g);
    expect((await get()).reason_source).toBe("template");
  });
});

describe("전체 갱신과 권한", () => {
  it("refresh_recommendations_all은 종결이 아닌 졸업생 전체", async () => {
    const [{ n }] = await t.asService<{ n: number }>(
      `select public.refresh_recommendations_all($1) as n`,
      [NOW],
    );
    const [{ total }] = await t.sql<{ total: number }>(
      `select count(*)::int as total from public.graduates where status <> 'closed'`,
    );
    expect(n).toBe(total);
  });

  it("졸업생은 갱신 함수를 못 부르고, 남의 추천은 못 보고 못 건드린다", async () => {
    await expect(
      t.asUser(main, `select public.refresh_recommendations($1)`, [main]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asUser(main, `select public.refresh_recommendations_all()`),
    ).rejects.toThrow(/permission denied/);
    const other = await makeGraduate(t);
    expect(
      await t.asUser(
        other,
        `select 1 from public.recommendations where graduate_id = $1`,
        [main],
      ),
    ).toHaveLength(0);
    expect(
      (
        await errorOf(
          t.asUser(
            other,
            `select public.track_recommendation('program', $1, 'clicked')`,
            [ids.P1],
          ),
        )
      ).message,
    ).toBe("not_found");
    expect(
      (
        await errorOf(
          t.asUser(
            other,
            `select public.dismiss_recommendation('program', gen_random_uuid())`,
          ),
        )
      ).message,
    ).toBe("not_found");
    expect(
      (
        await errorOf(
          t.asUser(
            other,
            `select public.dismiss_recommendation('course', $1)`,
            [ids.P1],
          ),
        )
      ).message,
    ).toBe("invalid_input");
    await expect(
      t.asUser(
        main,
        `update public.recommendations set score = 999 where graduate_id = $1`,
        [main],
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
