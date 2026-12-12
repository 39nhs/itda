import { describe, expect, it } from "vitest";
import {
  matchedFactorLabels,
  pickHomeRecommendations,
  recommend,
  recommendationReason,
  type RecommendInput,
  type ScoredItem,
} from "./recommend";
import { DAY_MS } from "./common";
import type { JobPosting, Program, ProgramStats } from "./types";

const NOW = new Date("2026-12-13T01:00:00Z");
const inDays = (n: number) =>
  new Date(NOW.getTime() + n * DAY_MS).toISOString();

function program(
  id: string,
  over: Partial<Program> & { stats?: Partial<ProgramStats> } = {},
) {
  const { stats, ...rest } = over;
  const p: Program & { stats?: ProgramStats } = {
    id,
    type: "캠프",
    title: `프로그램 ${id}`,
    job_tags: [],
    selection_type: "선착순",
    capacity: 10,
    apply_opens_at: inDays(-1),
    apply_closes_at: inDays(30),
    starts_at: inDays(40),
    ends_at: inDays(41),
    eligibility: null,
    region: null,
    employment_type: null,
    created_at: inDays(-10),
    ...rest,
  };
  if (stats) {
    p.stats = {
      program_id: id,
      wish_count: 0,
      applied_count: 0,
      confirmed_count: 0,
      waitlist_count: 0,
      capacity: p.capacity,
      ...stats,
    };
  }
  return p;
}

function posting(id: string, over: Partial<JobPosting> = {}): JobPosting {
  return {
    id,
    company: "가상기업",
    title: `공고 ${id}`,
    tags: [],
    region: null,
    deadline: null,
    ...over,
  };
}

const checkin: NonNullable<RecommendInput["checkin"]> = {
  desired_jobs: ["마케팅", "영업"],
  desired_region: "대구·경북",
  desired_employment_type: "인턴",
  stage: "서류 준비",
  needs: ["서류 첨삭", "인턴십·일경험"],
};

function base(over: Partial<RecommendInput> = {}): RecommendInput {
  return {
    graduate: { dept: "경영학과", degree: "학사", grad_date: "2024-02-15" },
    checkin,
    programs: [],
    jobPostings: [],
    applications: [],
    penalties: [],
    dismissedKinds: [],
    now: NOW,
    ...over,
  };
}

const scoreOf = (r: { ranked: ScoredItem[] }, id: string) =>
  r.ranked.find((x) => x.item_id === id)?.score;
const codesOf = (r: { ranked: ScoredItem[] }, id: string) =>
  r.ranked.find((x) => x.item_id === id)?.factors.map((f) => f.code);

describe("추천 점수 요소", () => {
  const programs = [
    // 직무 2개(60) + 도움(인턴십·일경험 → 인턴십 15) + 지역 10 + 고용형태 5 + 여유 5 = 95
    program("P1", {
      type: "인턴십",
      job_tags: ["마케팅", "영업", "기획"],
      region: "대구·경북",
      employment_type: "인턴",
      stats: { applied_count: 5 },
    }),
    // 직무 1개(30) + 단계(서류→교육 20) + 도움(서류 첨삭 15) + 온라인 10 + 마감 7일 이내 5 = 80
    program("P2", {
      type: "교육",
      job_tags: ["마케팅"],
      region: "온라인",
      apply_closes_at: inDays(5),
      stats: { applied_count: 30 },
    }),
    // 관심 없음 유형(캠프) -20, 지역 불일치
    program("P3", { type: "캠프", region: "수도권" }),
  ];
  const postings = [
    // 직무 2개 60 + 지역 10 = 70
    posting("J2", {
      tags: ["영업", "마케팅"],
      region: "대구·경북",
      deadline: "2026-12-31",
    }),
    // 직무 1개 30 + 지역 10 + 마감 7일 이내 5 = 45
    posting("J1", {
      tags: ["마케팅"],
      region: "대구·경북",
      deadline: "2026-12-15",
    }),
  ];
  const r = recommend(
    base({ programs, jobPostings: postings, dismissedKinds: ["캠프"] }),
  );

  it("요소별 점수 합계", () => {
    expect(scoreOf(r, "P1")).toBe(95);
    expect(codesOf(r, "P1")).toEqual([
      "job_match",
      "need",
      "region",
      "employment_type",
      "relaxed",
    ]);
    expect(scoreOf(r, "P2")).toBe(80);
    expect(codesOf(r, "P2")).toEqual([
      "job_match",
      "stage",
      "need",
      "region",
      "closing_soon",
    ]);
    expect(scoreOf(r, "P3")).toBe(-20);
    expect(scoreOf(r, "J2")).toBe(70);
    expect(scoreOf(r, "J1")).toBe(45);
  });

  it("추천순 정렬", () => {
    expect(r.ranked.map((x) => x.item_id)).toEqual([
      "P1",
      "P2",
      "J2",
      "J1",
      "P3",
    ]);
  });

  it("직무 태그는 최대 60점", () => {
    const r2 = recommend(
      base({
        checkin: { ...checkin, desired_jobs: ["마케팅", "영업", "기획"] },
        programs: [program("X", { job_tags: ["마케팅", "영업", "기획"] })],
      }),
    );
    expect(r2.ranked[0].factors[0]).toEqual({
      code: "job_match",
      points: 60,
      values: ["마케팅", "영업", "기획"],
    });
  });

  it("희망 지역·고용형태 무관은 항상 일치, 항목 지역이 다르면 불일치", () => {
    const p = program("X", { region: "수도권", employment_type: "정규직" });
    const any = recommend(
      base({
        checkin: {
          ...checkin,
          desired_region: "무관",
          desired_employment_type: "무관",
        },
        programs: [p],
      }),
    );
    expect(any.ranked[0].score).toBe(15);
    expect(recommend(base({ programs: [p] })).ranked[0].score).toBe(0);
  });

  it("예상 경쟁률(오픈 전 관심 담기)로도 여유를 판단한다", () => {
    const p = program("X", {
      apply_opens_at: inDays(2),
      stats: { wish_count: 3, applied_count: 0 },
    });
    expect(codesOf(recommend(base({ programs: [p] })), "X")).toEqual([
      "relaxed",
    ]);
    const busy = program("Y", {
      apply_opens_at: inDays(2),
      stats: { wish_count: 48 },
    });
    expect(codesOf(recommend(base({ programs: [busy] })), "Y")).toEqual([]);
  });

  it("마감 7일 이내: 경계 포함, 지난 것은 제외", () => {
    const r2 = recommend(
      base({
        programs: [
          program("A", { apply_closes_at: inDays(7) }),
          program("B", {
            apply_closes_at: new Date(
              NOW.getTime() + 7 * DAY_MS + 1,
            ).toISOString(),
          }),
        ],
      }),
    );
    expect(codesOf(r2, "A")).toEqual(["closing_soon"]);
    expect(codesOf(r2, "B")).toEqual([]);
  });

  it("체크인이 없으면 공통 요소만", () => {
    const r2 = recommend(
      base({
        checkin: null,
        programs: [
          program("A", { job_tags: ["마케팅"], apply_closes_at: inDays(3) }),
        ],
      }),
    );
    expect(codesOf(r2, "A")).toEqual(["closing_soon"]);
  });

  it("준비 단계 매핑: 방향 탐색→캠프, 지원 중→채용추천·채용공고", () => {
    const explore = recommend(
      base({
        checkin: { ...checkin, stage: "방향 탐색", needs: [] },
        programs: [program("C")],
      }),
    );
    expect(codesOf(explore, "C")).toEqual(["stage"]);
    const applying = recommend(
      base({
        checkin: { ...checkin, stage: "지원 중", needs: [] },
        programs: [program("R", { type: "채용추천" })],
        jobPostings: [posting("J")],
      }),
    );
    expect(codesOf(applying, "R")).toEqual(["stage"]);
    expect(codesOf(applying, "J")).toEqual(["stage"]);
  });
});

describe("추천 제외 조건", () => {
  const confirmed = program("Q", {
    starts_at: inDays(23),
    ends_at: inDays(38),
  });
  const programs = [
    program("ineligible", { eligibility: { grad_within_months: 12 } }),
    program("applied", {}),
    program("cancelled", {}),
    program("conflict", { starts_at: inDays(28), ends_at: inDays(30) }),
    program("touching", { starts_at: inDays(38), ends_at: inDays(39) }),
    program("selective", { selection_type: "선발형" }),
    program("closed", {
      apply_closes_at: new Date(NOW.getTime() - 3600_000).toISOString(),
    }),
    program("ok", {}),
  ];
  const r = recommend(
    base({
      programs,
      jobPostings: [
        posting("J-old", { deadline: "2026-12-12" }),
        posting("J-today", { deadline: "2026-12-13" }),
      ],
      applications: [
        {
          program_id: "applied",
          status: "대기",
          selection_type: "선착순",
          starts_at: null,
          ends_at: null,
        },
        {
          program_id: "cancelled",
          status: "취소",
          selection_type: "선착순",
          starts_at: null,
          ends_at: null,
        },
        {
          program_id: "Q",
          status: "확정",
          selection_type: "선착순",
          starts_at: confirmed.starts_at,
          ends_at: confirmed.ends_at,
        },
      ],
      penalties: [{ until: inDays(10) }],
    }),
  );
  const reasons = Object.fromEntries(
    r.excluded.map((e) => [e.item_id, e.reasons]),
  );

  it("자격 미충족, 이미 신청, 일정 중복(닫힌 구간), 신청 제한(선발형만), 마감 지남", () => {
    expect(reasons).toEqual({
      ineligible: ["not_eligible"],
      applied: ["already_applied"],
      conflict: ["schedule_conflict"],
      touching: ["schedule_conflict"],
      selective: ["penalized"],
      closed: ["closed"],
      "J-old": ["closed"],
    });
  });

  it("취소한 신청과 오늘 마감 채용공고는 남는다", () => {
    expect(r.ranked.map((x) => x.item_id).sort()).toEqual([
      "J-today",
      "cancelled",
      "ok",
    ]);
  });

  it("운영 취소된 프로그램은 마감으로 뺀다", () => {
    const r2 = recommend(
      base({
        programs: [
          program("x", { status: "운영 취소" }),
          program("y", { status: "신청 일시 중지" }),
        ],
      }),
    );
    expect(r2.excluded).toEqual([
      { item_type: "program", item_id: "x", reasons: ["closed"] },
    ]);
    expect(r2.ranked.map((i) => i.item_id)).toEqual(["y"]);
  });

  it("제한 기간이 끝났으면 선발형도 추천", () => {
    const r2 = recommend(
      base({
        programs: [program("selective", { selection_type: "선발형" })],
        penalties: [{ until: inDays(-1) }],
      }),
    );
    expect(r2.excluded).toEqual([]);
  });
});

describe("동점 정렬과 홈 상위 3개", () => {
  it("동점은 마감 가까운 순, 그다음 최근 등록 순", () => {
    const r = recommend(
      base({
        checkin: null,
        programs: [
          program("late", {
            apply_closes_at: inDays(20),
            created_at: inDays(-1),
          }),
          program("old", {
            apply_closes_at: inDays(10),
            created_at: inDays(-30),
          }),
          program("new", {
            apply_closes_at: inDays(10),
            created_at: inDays(-2),
          }),
          program("nodate", { apply_closes_at: inDays(10), created_at: null }),
        ],
      }),
    );
    expect(r.ranked.map((x) => x.item_id)).toEqual([
      "new",
      "old",
      "nodate",
      "late",
    ]);
  });

  it("홈 3개 중 채용공고는 최대 1개", () => {
    const r = recommend(
      base({
        programs: [program("P", { job_tags: ["마케팅"] }), program("P0")],
        jobPostings: [
          posting("J1", { tags: ["마케팅", "영업"], region: "대구·경북" }),
          posting("J2", { tags: ["마케팅", "영업"] }),
          posting("J3", { tags: ["마케팅"] }),
        ],
      }),
    );
    expect(r.ranked.map((x) => x.item_id)).toEqual([
      "J1",
      "J2",
      "P",
      "J3",
      "P0",
    ]);
    expect(pickHomeRecommendations(r.ranked).map((x) => x.item_id)).toEqual([
      "J1",
      "P",
      "P0",
    ]);
  });

  it("후보가 모자라면 있는 만큼만", () => {
    const r = recommend(base({ jobPostings: [posting("J1"), posting("J2")] }));
    expect(pickHomeRecommendations(r.ranked).map((x) => x.item_id)).toEqual([
      "J1",
    ]);
  });
});

describe("템플릿 이유 문장", () => {
  const r = recommend(
    base({
      programs: [
        program("edu", {
          type: "교육",
          job_tags: ["마케팅"],
          region: "온라인",
        }),
        program("camp", { type: "캠프" }),
        program("online", { type: "캠프", region: "온라인" }),
      ],
      jobPostings: [posting("job", { tags: ["영업"] })],
    }),
  );
  const item = (id: string) => r.ranked.find((x) => x.item_id === id)!;

  it("일치 요소 앞 2개를 이어 붙인다", () => {
    expect(recommendationReason(item("edu"))).toBe(
      "희망하신 마케팅 직무와 같고, 지금 서류 준비 단계에 맞는 교육 프로그램이에요.",
    );
  });

  it("요소 하나, 받침 없는 유형", () => {
    expect(recommendationReason(item("job"))).toBe(
      "희망하신 영업 직무와 같은 채용공고예요.",
    );
    expect(recommendationReason(item("online"))).toBe(
      "온라인으로 참여할 수 있는 캠프예요.",
    );
  });

  it("일치 요소가 없으면 기본 문장", () => {
    expect(recommendationReason(item("camp"))).toBe("살펴볼 만한 캠프예요.");
  });

  it("AI 프롬프트용 일치 항목 목록", () => {
    expect(matchedFactorLabels(item("edu"))).toEqual([
      "희망 직무 일치(마케팅)",
      "준비 단계에 맞음(서류 준비)",
      "필요한 도움에 맞음(서류 첨삭)",
      "온라인 참여",
    ]);
  });

  it("졸업생 문구 금지어가 없다", () => {
    for (const x of r.ranked) {
      expect(recommendationReason(x)).not.toMatch(/미취업|위험|취약/);
    }
  });
});
