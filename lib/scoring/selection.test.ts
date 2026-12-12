import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DAY_MS } from "./common";
import { md5 } from "./md5";
import {
  draftSelection,
  lotteryKey,
  rankApplications,
  selectionScore,
  type ScoredApplication,
  type SelectionInput,
} from "./selection";
import type { ApplicationWithProgram, CheckinStatus } from "./types";

// 기준 시각(신청 마감): 2026-12-13 10:00 KST
const AS_OF = new Date("2026-12-13T01:00:00Z");
const ago = (d: number) => new Date(AS_OF.getTime() - d * DAY_MS).toISOString();
const APPLY_BASE = new Date("2026-12-01T01:00:00Z").getTime();
const appliedMin = (m: number) =>
  new Date(APPLY_BASE + m * 60_000).toISOString();

const PROGRAM = {
  id: "prog",
  job_tags: ["마케팅", "영업"],
  eligibility: { grad_within_months: 36, degrees: ["학사"] },
};

const JOBS = {
  2: ["마케팅", "영업"],
  1: ["마케팅", "디자인"],
  0: ["IT"],
} as const;

interface Spec {
  id: string;
  /** 일치 직무 수, null이면 체크인 없음 */
  jobs: 0 | 1 | 2 | null;
  grad: string;
  degree?: string;
  checkinStatus?: CheckinStatus;
  checkins?: number[];
  counsel?: number[];
  others?: (Omit<ApplicationWithProgram, "selection_type"> & {
    selection_type?: ApplicationWithProgram["selection_type"];
  })[];
  applied: number;
}

function toInput(s: Spec): SelectionInput {
  return {
    application: { id: s.id, applied_at: appliedMin(s.applied) },
    graduate: {
      dept: "경영학과",
      degree: s.degree ?? "학사",
      grad_date: s.grad,
      status: "활동 중",
    },
    latestCheckin:
      s.jobs == null
        ? null
        : {
            status: s.checkinStatus ?? "구직 중",
            desired_jobs: [...JOBS[s.jobs]],
          },
    program: PROGRAM,
    checkins: (s.checkins ?? []).map((d) => ({ created_at: ago(d) })),
    counselingSessions: (s.counsel ?? []).map((d) => ({
      scheduled_at: ago(d),
    })),
    otherApplications: (s.others ?? []).map((o) => ({
      selection_type: "선발형",
      ...o,
    })),
    asOf: AS_OF,
  };
}

const 선발형수료 = (startAgo: number, endAgo: number) => ({
  program_id: `other-${startAgo}`,
  status: "수료" as const,
  starts_at: ago(startAgo),
  ends_at: ago(endAgo),
});

// 졸업일 → 기준 시각까지 개월: 2024-06-13=30, 2024-12-13=24, 2025-06-13=18, 2025-12-13=12, 2026-06-13=6, 2026-09-01=3
const SPECS: Spec[] = [
  {
    id: "A01",
    jobs: 2,
    grad: "2024-12-13",
    checkins: [10, 40],
    counsel: [20, 50],
    applied: 10,
  }, // 40+20+20+10+10 = 100
  {
    id: "A02",
    jobs: 2,
    grad: "2025-06-13",
    checkins: [5, 35, 65],
    counsel: [30],
    applied: 30,
  }, // 40+20+15+10+5 = 90
  { id: "A03", jobs: 1, grad: "2024-12-13", checkins: [10], applied: 40 }, // 20+20+20+5 = 65
  {
    id: "A04",
    jobs: 1,
    grad: "2025-12-13",
    checkins: [10, 40],
    counsel: [60],
    applied: 20,
  }, // 20+20+10+10+5 = 65
  // 40+20+20(30개월 상한)+10+10-10(지금 진행 중인 선발형 확정) = 90
  {
    id: "A05",
    jobs: 2,
    grad: "2024-06-13",
    checkins: [1, 31],
    counsel: [2, 32],
    others: [
      {
        program_id: "running",
        status: "확정",
        starts_at: ago(30),
        ends_at: ago(-30),
      },
    ],
    applied: 25,
  },
  { id: "A06", jobs: 0, grad: "2026-06-13", checkins: [120], applied: 1 }, // 0+20+5+0 = 25
  {
    id: "A07",
    jobs: 2,
    grad: "2024-12-13",
    degree: "석사",
    checkins: [10],
    applied: 2,
  }, // 자격 미달(학위)
  { id: "A08", jobs: 2, grad: "2023-06-13", checkins: [10], applied: 3 }, // 자격 미달(졸업 42개월)
  { id: "A09", jobs: 1, grad: "2025-12-13", checkins: [10], applied: 100 }, // 55, A10·A11과 신청 시각까지 같음
  { id: "A10", jobs: 1, grad: "2025-12-13", checkins: [11], applied: 100 }, // 55
  { id: "A11", jobs: 1, grad: "2025-12-13", checkins: [12], applied: 100 }, // 55
  // 이직 준비 중(취업 상태) → 미취업 기간 0: 40+20+0+5 = 65
  {
    id: "A12",
    jobs: 2,
    grad: "2024-12-13",
    checkinStatus: "취업했지만 이직 준비 중",
    checkins: [3],
    applied: 50,
  },
  {
    id: "A13",
    jobs: 1,
    grad: "2026-06-13",
    checkins: [100],
    counsel: [80],
    applied: 60,
  }, // 20+20+5+0+5 = 50
  {
    id: "A14",
    jobs: 2,
    grad: "2025-12-13",
    checkins: [10],
    others: [선발형수료(200, 170)],
    applied: 45,
  }, // 40+20+10+5-10 = 65
  {
    id: "A15",
    jobs: 2,
    grad: "2025-12-13",
    checkins: [10],
    others: [선발형수료(230, 200)],
    applied: 70,
  }, // 75 (200일 전 종료는 감점 없음)
  // 선착순 참여는 감점 없음: 20+20+15 = 55
  {
    id: "A16",
    jobs: 1,
    grad: "2025-06-13",
    others: [{ ...선발형수료(30, 20), selection_type: "선착순" }],
    applied: 90,
  },
  // 불참·취소는 참여가 아님: 0+20+20+0+5 = 45
  {
    id: "A17",
    jobs: 0,
    grad: "2024-12-13",
    counsel: [15],
    others: [
      {
        program_id: "x1",
        status: "불참",
        starts_at: ago(40),
        ends_at: ago(35),
      },
      {
        program_id: "x2",
        status: "취소",
        starts_at: ago(20),
        ends_at: ago(10),
      },
    ],
    applied: 80,
  },
  { id: "A18", jobs: null, grad: "2025-12-13", applied: 5 }, // 체크인 없음: 0+20+10 = 30
  {
    id: "A19",
    jobs: 0,
    grad: "2026-09-01",
    checkins: [200],
    others: [선발형수료(90, 60)],
    applied: 4,
  }, // 0+20+0+0-10 = 10
  { id: "A20", jobs: 2, grad: "2027-02-20", applied: 6 }, // 졸업 전(음수 개월): 40+20+0 = 60
];

const EXPECTED_SCORES: Record<string, number> = {
  A01: 100,
  A02: 90,
  A03: 65,
  A04: 65,
  A05: 90,
  A06: 25,
  A07: 65,
  A08: 65,
  A09: 55,
  A10: 55,
  A11: 55,
  A12: 65,
  A13: 50,
  A14: 65,
  A15: 75,
  A16: 55,
  A17: 45,
  A18: 30,
  A19: 10,
  A20: 60,
};

const SEED = "selection-2026-12-13-prog";
const scored = SPECS.map((s) => selectionScore(toInput(s)));
const byId = Object.fromEntries(scored.map((x) => [x.application_id, x]));

describe("선발 점수: 20명 (계획서 E12)", () => {
  it("20명 모두 기대 점수", () => {
    expect(scored).toHaveLength(20);
    expect(
      Object.fromEntries(scored.map((x) => [x.application_id, x.score])),
    ).toEqual(EXPECTED_SCORES);
  });

  it("score_detail 항목별 구성 (A05: 상한과 감점)", () => {
    const d = byId.A05.score_detail;
    expect(d).toMatchObject({
      job_match: 40,
      eligibility: 20,
      unemployed_period: 20,
      engagement: 20,
      recent_participation: -10,
      total: 90,
    });
    expect(d.basis).toMatchObject({
      matched_tags: ["마케팅", "영업"],
      eligible: true,
      unemployed_months: 30,
      checkins_3m: 2,
      counseling_3m: 2,
      recent_program_ids: ["running"],
      as_of: "2026-12-13T01:00:00.000Z",
    });
  });

  it("체크인은 3개월 안 것만, 최대 10점 (A02: 3건 중 3건 → 10)", () => {
    expect(byId.A02.score_detail.basis.checkins_3m).toBe(3);
    expect(byId.A02.score_detail.engagement).toBe(15);
    expect(byId.A13.score_detail.basis).toMatchObject({
      checkins_3m: 0,
      counseling_3m: 1,
    });
  });

  it("자격 미달은 자격 0점과 이유", () => {
    expect(byId.A07.eligible).toBe(false);
    expect(byId.A07.score_detail.eligibility).toBe(0);
    expect(byId.A07.score_detail.basis.eligibility_messages).toEqual([
      "학사 학위만 가능",
    ]);
    expect(byId.A08.score_detail.basis.eligibility_messages).toEqual([
      "졸업 3년 이내만 가능",
    ]);
  });

  it("미취업 기간 6개월마다 5점, 최대 20", () => {
    expect(byId.A06.score_detail.unemployed_period).toBe(5);
    expect(byId.A04.score_detail.unemployed_period).toBe(10);
    expect(byId.A02.score_detail.unemployed_period).toBe(15);
    expect(byId.A01.score_detail.unemployed_period).toBe(20);
    expect(byId.A05.score_detail.unemployed_period).toBe(20);
    expect(byId.A12.score_detail.unemployed_period).toBe(0);
    expect(byId.A20.score_detail.basis.unemployed_months).toBe(0);
  });

  describe("순위와 선발 초안 (정원 5, 대기 5)", () => {
    const ranking = rankApplications(scored, SEED);
    const lotteryOrder = ["A09", "A10", "A11"].sort((a, b) =>
      lotteryKey(SEED, a) < lotteryKey(SEED, b) ? -1 : 1,
    );
    const expectedOrder = [
      "A01", // 100
      "A05", // 90, 신청 25분
      "A02", // 90, 신청 30분
      "A15", // 75
      "A04", // 65, 신청 20분  ← 정원 경계: 동점 4명 중 신청이 가장 빠름
      "A03", // 65, 40분
      "A14", // 65, 45분
      "A12", // 65, 50분
      "A20", // 60
      "A16", // 55, 90분
      ...lotteryOrder, // 55, 100분 동시 → 추첨
      "A13", // 50
      "A17", // 45
      "A18", // 30
      "A06", // 25
      "A19", // 10
    ];

    it("점수 내림차순 → 신청 시각 → 시드 추첨", () => {
      expect(ranking.ranked.map((x) => x.application_id)).toEqual(
        expectedOrder,
      );
      expect(ranking.ranked.map((x) => x.rank)).toEqual(
        expectedOrder.map((_, i) => i + 1),
      );
    });

    it("자격 미달은 순위에서 빠진다", () => {
      expect(ranking.ineligible.map((x) => x.application_id)).toEqual([
        "A07",
        "A08",
      ]);
    });

    it("추첨을 썼고 시드를 돌려준다", () => {
      expect(ranking.lottery_used).toBe(true);
      expect(ranking.seed).toBe(SEED);
    });

    it("같은 시드면 같은 결과, 입력 순서와 무관", () => {
      const again = rankApplications([...scored].reverse(), SEED);
      expect(again.ranked.map((x) => x.application_id)).toEqual(expectedOrder);
    });

    it("선발 5, 대기 5(순번 1~5), 나머지와 자격 미달은 탈락", () => {
      const draft = draftSelection(ranking, { capacity: 5, waitlist_limit: 5 });
      const pick = (s: string) =>
        draft.filter((d) => d.status === s).map((d) => d.application_id);
      expect(pick("선발")).toEqual(["A01", "A05", "A02", "A15", "A04"]);
      expect(pick("대기")).toEqual(["A03", "A14", "A12", "A20", "A16"]);
      expect(
        draft.filter((d) => d.status === "대기").map((d) => d.waitlist_no),
      ).toEqual([1, 2, 3, 4, 5]);
      expect(pick("탈락")).toEqual([
        ...lotteryOrder,
        "A13",
        "A17",
        "A18",
        "A06",
        "A19",
        "A07",
        "A08",
      ]);
      expect(draft).toHaveLength(20);
    });
  });
});

describe("선발 순위 세부", () => {
  const item = (
    id: string,
    score: number,
    applied: number,
  ): ScoredApplication => ({
    application_id: id,
    applied_at: appliedMin(applied),
    score,
    eligible: true,
    score_detail: {} as ScoredApplication["score_detail"],
  });

  it("추첨 키는 Postgres md5(seed || ':' || id)와 같은 값", () => {
    const expected = createHash("md5").update("seed-1:app-42").digest("hex");
    expect(lotteryKey("seed-1", "app-42")).toBe(expected);
  });

  it("정원 경계의 완전 동점은 시드로 갈린다 (시드가 다르면 순서가 바뀔 수 있음)", () => {
    const items = ["a", "b", "c", "d", "e", "f"].map((id) => item(id, 50, 0));
    const orders = new Set(
      ["s1", "s2", "s3", "s4", "s5"].map((s) =>
        rankApplications(items, s)
          .ranked.map((x) => x.application_id)
          .join(),
      ),
    );
    expect(orders.size).toBeGreaterThan(1);
    const r = rankApplications(items, "s1");
    const keys = r.ranked.map((x) => x.lottery_key);
    expect(keys).toEqual([...keys].sort());
  });

  it("동점이 없으면 추첨을 쓰지 않는다", () => {
    expect(
      rankApplications(
        [item("a", 50, 0), item("b", 50, 1), item("c", 40, 0)],
        "s",
      ).lottery_used,
    ).toBe(false);
  });

  it("신청자가 정원보다 적으면 자격 충족자 전원 선발", () => {
    const r = rankApplications([item("a", 50, 0), item("b", 30, 1)], "s");
    expect(
      draftSelection(r, { capacity: 5, waitlist_limit: 0 }).map(
        (d) => d.status,
      ),
    ).toEqual(["선발", "선발"]);
  });

  it("대기 한도 없음(null)이면 나머지 모두 대기", () => {
    const r = rankApplications(
      [item("a", 50, 0), item("b", 40, 0), item("c", 30, 0)],
      "s",
    );
    expect(draftSelection(r, { capacity: 1, waitlist_limit: null })).toEqual([
      { application_id: "a", status: "선발", rank: 1, waitlist_no: null },
      { application_id: "b", status: "대기", rank: 2, waitlist_no: 1 },
      { application_id: "c", status: "대기", rank: 3, waitlist_no: 2 },
    ]);
  });

  it("직무 태그가 없는 프로그램은 직무 만점, 설정으로 숫자 변경", () => {
    const input = toInput(SPECS[5]); // A06
    const noTags = { ...input, program: { ...input.program, job_tags: [] } };
    expect(selectionScore(noTags).score_detail.job_match).toBe(40);
    expect(selectionScore(input, { eligibilityPoints: 10 }).score).toBe(15);
  });
});

describe("md5", () => {
  it("RFC 1321 테스트 벡터와 한글", () => {
    expect(md5("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(md5("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(md5("message digest")).toBe("f96b697d7cb7938d525a2f31aaf161d0");
    const long = "1234567890".repeat(8);
    expect(md5(long)).toBe("57edf4a22be3c955ac49da2e2107b67a");
    for (const s of [
      "잇다",
      "a".repeat(55),
      "a".repeat(56),
      "a".repeat(64),
      "선발-2026:가",
    ]) {
      expect(md5(s)).toBe(createHash("md5").update(s).digest("hex"));
    }
  });
});
