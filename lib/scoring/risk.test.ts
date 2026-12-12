import { describe, expect, it } from "vitest";
import { computeRisk, riskLevel, type RiskInput } from "./risk";
import { DAY_MS } from "./common";

// 기준 시각: 2026-12-13 10:00 KST
const NOW = new Date("2026-12-13T01:00:00Z");
const daysAgo = (n: number) =>
  new Date(NOW.getTime() - n * DAY_MS).toISOString();

function make(over: {
  grad_date?: string;
  gradStatus?: RiskInput["graduate"]["status"];
  consent_at?: string | null;
  checkin?: Partial<NonNullable<RiskInput["latestCheckin"]>> | null;
  counselingCount?: number;
}): RiskInput {
  return {
    graduate: {
      grad_date: over.grad_date ?? "2026-08-20",
      status: over.gradStatus ?? "활동 중",
      consent_at: over.consent_at ?? null,
    },
    latestCheckin:
      over.checkin === null
        ? null
        : {
            status: "구직 중",
            mood: 4,
            created_at: daysAgo(10),
            ...over.checkin,
          },
    counselingCount: over.counselingCount ?? 1,
    now: NOW,
  };
}

const codes = (r: ReturnType<typeof computeRisk>) =>
  r.reasons.map((x) => x.code);

describe("위험도: 조건별 가상 졸업생 10명 (계획서 E5)", () => {
  const cases: {
    name: string;
    input: RiskInput;
    score: number;
    level: "관심" | "주의" | "긴급";
    tags: string[];
  }[] = [
    {
      name: "1. 해당 조건 없음",
      input: make({}),
      score: 0,
      level: "관심",
      tags: [],
    },
    {
      name: "2. 졸업 후 딱 6개월 미취업",
      input: make({ grad_date: "2026-06-13" }),
      score: 2,
      level: "관심",
      tags: ["unemployed_6m"],
    },
    {
      name: "3. 졸업 후 딱 12개월 미취업 (+2 대신 +3)",
      input: make({ grad_date: "2025-12-13" }),
      score: 3,
      level: "주의",
      tags: ["unemployed_12m"],
    },
    {
      name: "4. 마지막 체크인 후 딱 60일 무응답",
      input: make({ checkin: { created_at: daysAgo(60) } }),
      score: 2,
      level: "관심",
      tags: ["no_response_60d"],
    },
    {
      name: "5. 마음 상태 2",
      input: make({ checkin: { mood: 2 } }),
      score: 3,
      level: "주의",
      tags: ["low_mood"],
    },
    {
      name: "6. 잠시 쉬는 중",
      input: make({ checkin: { status: "잠시 쉬는 중" } }),
      score: 2,
      level: "관심",
      tags: ["resting"],
    },
    {
      name: "7. 상담 이력 없음",
      input: make({ counselingCount: 0 }),
      score: 1,
      level: "관심",
      tags: ["no_counseling"],
    },
    {
      name: "8. 데모 시나리오: 6개월 이상 미취업 + 마음 상태 2 + 상담 이력 없음",
      input: make({
        grad_date: "2026-05-01",
        checkin: { mood: 2, created_at: daysAgo(0) },
        counselingCount: 0,
      }),
      score: 6,
      level: "긴급",
      tags: ["unemployed_6m", "low_mood", "no_counseling"],
    },
    {
      name: "9. 군 복무 중: 미취업 기간 점수 멈춤, 무응답·상담 없음은 계산",
      input: make({
        grad_date: "2025-01-01",
        checkin: { status: "군 복무 중", mood: 3, created_at: daysAgo(70) },
        counselingCount: 0,
      }),
      score: 3,
      level: "주의",
      tags: ["no_response_60d", "no_counseling"],
    },
    {
      name: "10. 모든 조건 (12개월 이상 + 무응답 + 마음 1 + 쉬는 중 + 상담 없음)",
      input: make({
        grad_date: "2024-12-01",
        checkin: { status: "잠시 쉬는 중", mood: 1, created_at: daysAgo(90) },
        counselingCount: 0,
      }),
      score: 11,
      level: "긴급",
      tags: [
        "unemployed_12m",
        "no_response_60d",
        "low_mood",
        "resting",
        "no_counseling",
      ],
    },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const r = computeRisk(c.input);
      expect(r.score).toBe(c.score);
      expect(r.level).toBe(c.level);
      expect(codes(r)).toEqual(c.tags);
    });
  }
});

describe("위험도: 경계값과 세부 규칙", () => {
  it("졸업 5개월 30일은 미취업 점수 없음", () => {
    expect(codes(computeRisk(make({ grad_date: "2026-06-14" })))).toEqual([]);
  });

  it("11개월이면 +2, 12개월이면 +3", () => {
    expect(computeRisk(make({ grad_date: "2026-01-13" })).score).toBe(2);
    expect(computeRisk(make({ grad_date: "2025-12-13" })).score).toBe(3);
  });

  it("월말 졸업: 8월 31일 졸업자는 2월 28일에 아직 5개월", () => {
    const r = computeRisk({
      ...make({ grad_date: "2025-08-31" }),
      now: new Date("2026-02-28T03:00:00Z"),
    });
    expect(codes(r)).toEqual([]);
    const r2 = computeRisk({
      ...make({ grad_date: "2025-08-31" }),
      now: new Date("2026-03-01T03:00:00Z"),
    });
    expect(codes(r2)).toEqual(["unemployed_6m"]);
  });

  it("지금 시각은 한국 시간 날짜로 센다 (UTC 6월 12일 15시 = KST 6월 13일 0시)", () => {
    const input = make({
      grad_date: "2025-12-13",
      checkin: { created_at: "2026-06-10T00:00:00Z" },
    });
    expect(
      codes(computeRisk({ ...input, now: new Date("2026-06-12T14:59:59Z") })),
    ).toEqual([]);
    expect(
      codes(computeRisk({ ...input, now: new Date("2026-06-12T15:00:00Z") })),
    ).toEqual(["unemployed_6m"]);
  });

  it("59일 무응답은 점수 없음", () => {
    expect(
      computeRisk(make({ checkin: { created_at: daysAgo(59) } })).score,
    ).toBe(0);
  });

  it("마음 상태 3은 점수 없음, null도 점수 없음", () => {
    expect(computeRisk(make({ checkin: { mood: 3 } })).score).toBe(0);
    expect(computeRisk(make({ checkin: { mood: null } })).score).toBe(0);
  });

  it("라이프사이클 상태가 휴식이면 쉬는 중 +2", () => {
    expect(codes(computeRisk(make({ gradStatus: "휴식" })))).toEqual([
      "resting",
    ]);
  });

  it("취업했어요·이직 준비 중·상태 취업은 미취업 점수 없음", () => {
    expect(
      computeRisk(
        make({ grad_date: "2024-01-01", checkin: { status: "취업했어요" } }),
      ).score,
    ).toBe(0);
    expect(
      computeRisk(
        make({
          grad_date: "2024-01-01",
          checkin: { status: "취업했지만 이직 준비 중" },
        }),
      ).score,
    ).toBe(0);
    expect(
      computeRisk(make({ grad_date: "2024-01-01", gradStatus: "취업" })).score,
    ).toBe(0);
  });

  it("창업·프리랜서와 취업 확인 대기는 미취업으로 센다", () => {
    expect(
      codes(
        computeRisk(
          make({
            grad_date: "2024-01-01",
            checkin: { status: "창업·프리랜서" },
          }),
        ),
      ),
    ).toEqual(["unemployed_12m"]);
    expect(
      codes(
        computeRisk(
          make({ grad_date: "2024-01-01", gradStatus: "취업 확인 대기" }),
        ),
      ),
    ).toEqual(["unemployed_12m"]);
  });

  it("해외 체류도 미취업 기간 점수를 멈추고 paused에 표시", () => {
    const r = computeRisk(
      make({ grad_date: "2024-01-01", checkin: { status: "해외 체류" } }),
    );
    expect(r.score).toBe(0);
    expect(r.paused).toEqual(["unemployed"]);
  });

  it("설정으로 60일 무응답도 멈출 수 있다", () => {
    const input = make({
      grad_date: "2025-01-01",
      checkin: { status: "군 복무 중", mood: 3, created_at: daysAgo(70) },
      counselingCount: 0,
    });
    const r = computeRisk(input, {
      pausedItems: ["unemployed", "no_response"],
    });
    expect(codes(r)).toEqual(["no_counseling"]);
  });

  it("체크인이 없으면 가입 시각부터 60일을 센다, 가입 전이면 적용 안 함", () => {
    expect(
      codes(computeRisk(make({ checkin: null, consent_at: daysAgo(61) }))),
    ).toEqual(["no_response_60d"]);
    expect(
      codes(computeRisk(make({ checkin: null, consent_at: daysAgo(30) }))),
    ).toEqual([]);
    expect(
      codes(computeRisk(make({ checkin: null, consent_at: null }))),
    ).toEqual([]);
  });

  it("조건 태그에 상담사용 문구와 점수가 붙는다", () => {
    const r = computeRisk(
      make({
        grad_date: "2026-05-01",
        checkin: { mood: 2 },
        counselingCount: 0,
      }),
    );
    expect(r.reasons).toEqual([
      { code: "unemployed_6m", label: "6개월 이상 미취업", points: 2 },
      { code: "low_mood", label: "마음 상태 낮음", points: 3 },
      { code: "no_counseling", label: "상담 이력 없음", points: 1 },
    ]);
  });

  it("등급 경계: 0~2 관심, 3~5 주의, 6 이상 긴급", () => {
    expect([0, 2, 3, 5, 6, 11].map((s) => riskLevel(s))).toEqual([
      "관심",
      "관심",
      "주의",
      "주의",
      "긴급",
      "긴급",
    ]);
  });

  it("숫자는 설정으로 바꿀 수 있다 (긴급 기준 7이면 데모 졸업생은 주의)", () => {
    const demo = make({
      grad_date: "2026-05-01",
      checkin: { mood: 2 },
      counselingCount: 0,
    });
    expect(computeRisk(demo, { urgentMin: 7 }).level).toBe("주의");
    expect(computeRisk(demo, { lowMoodPoints: 4 }).score).toBe(7);
  });

  it("위기 신호가 열려 있으면 점수는 그대로, 등급만 긴급 (태그 crisis_signal 0점)", () => {
    const r = computeRisk({
      ...make({ checkin: { mood: 1 } }),
      crisisOpen: true,
    });
    expect(r.score).toBe(3);
    expect(r.level).toBe("긴급");
    expect(r.reasons.at(-1)).toEqual({
      code: "crisis_signal",
      label: "위기 신호",
      points: 0,
    });
    expect(computeRisk(make({ checkin: { mood: 1 } })).level).toBe("주의");
  });
});
