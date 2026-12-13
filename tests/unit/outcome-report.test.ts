import { describe, expect, it } from "vitest";
import {
  barWidth,
  buildMetricRows,
  buildOutcomeCsvRows,
  delta,
  formatDelta,
  formatMetric,
  meanOfVisible,
  meetsTarget,
  periodLabel,
  periodOptions,
  previousPeriod,
  programEffect,
  resolvePeriod,
  semesterOf,
  type PeriodData,
} from "@/lib/outcome/report";
import type { StatsOverview } from "@/lib/staff-ops/stats";
import type { SurveyReport } from "@/lib/surveys/parse";

// 성과 분석 보고서 (확장 X13): 학기·학년도 기간, 지표 줄, 5명 미만 가림 유지. 모두 가상 값.
const STARTS = ["03-01", "09-01"];
const NOW = new Date("2026-12-13T03:00:00Z"); // KST 2026-12-13

describe("기간 (학기·학년도)", () => {
  it("오늘이 속한 학기: 12월은 2학기, 1~2월은 앞 학년도 2학기", () => {
    expect(semesterOf("2026-12-13", STARTS).key).toBe("2026-2");
    expect(semesterOf("2027-02-28", STARTS).key).toBe("2026-2");
    expect(semesterOf("2027-03-01", STARTS).key).toBe("2027-1");
    expect(semesterOf("2026-08-31", STARTS).key).toBe("2026-1");
  });

  it("학기와 학년도의 날짜 범위 (KST, 끝 포함)와 DB 인자 [from, to) UTC", () => {
    const s = resolvePeriod("2026-2", STARTS, NOW);
    expect([s.fromDate, s.toDate]).toEqual(["2026-09-01", "2027-02-28"]);
    expect(s.fromIso).toBe("2026-08-31T15:00:00.000Z");
    expect(s.toIso).toBe("2027-02-28T15:00:00.000Z");
    const y = resolvePeriod("2027", STARTS, NOW);
    expect([y.fromDate, y.toDate]).toEqual(["2027-03-01", "2028-02-29"]);
    expect(y.kind).toBe("year");
  });

  it("틀린 값이면 이번 학기로 바꾸고 알린다", () => {
    for (const raw of ["2026-3", "abc", "1980", "2099-1"]) {
      const p = resolvePeriod(raw, STARTS, NOW);
      expect(p.key, raw).toBe("2026-2");
      expect(p.corrected, raw).toBe(true);
    }
    expect(resolvePeriod(undefined, STARTS, NOW).corrected).toBe(false);
  });

  it("앞 기간: 1학기의 앞은 지난 학년도 2학기, 학년도의 앞은 지난 학년도", () => {
    expect(
      previousPeriod(resolvePeriod("2026-1", STARTS, NOW), STARTS).key,
    ).toBe("2025-2");
    expect(
      previousPeriod(resolvePeriod("2026-2", STARTS, NOW), STARTS).key,
    ).toBe("2026-1");
    expect(previousPeriod(resolvePeriod("2026", STARTS, NOW), STARTS).key).toBe(
      "2025",
    );
  });

  it("학기가 셋인 학교도 된다 (기관 설정)", () => {
    const three = ["03-01", "07-01", "09-01"];
    expect(semesterOf("2026-07-15", three).key).toBe("2026-2");
    expect(resolvePeriod("2026-3", three, NOW).toDate).toBe("2027-02-28");
  });

  it("고르기 목록은 최근 순이고 오지 않은 학기는 없다", () => {
    const keys = periodOptions(STARTS, 2, NOW).map((p) => p.key);
    expect(keys).toEqual([
      "2026",
      "2026-2",
      "2026-1",
      "2025",
      "2025-2",
      "2025-1",
    ]);
    expect(
      periodOptions(STARTS, 1, new Date("2026-04-01T00:00:00Z")).map(
        (p) => p.key,
      ),
    ).toEqual(["2026", "2026-1"]);
  });

  it("기간 이름", () => {
    expect(periodLabel(resolvePeriod("2026-2", STARTS, NOW))).toBe(
      "2026학년도 2학기",
    );
    expect(periodLabel(resolvePeriod("2026", STARTS, NOW))).toBe("2026학년도");
  });
});

function stats(kpis: Partial<StatsOverview["kpis"]>): StatsOverview {
  return {
    from: "",
    to: "",
    generated_at: "",
    departments: [
      {
        dept: "가상학과",
        graduates: 12,
        not_employed: "<5",
        checkin_responded: "<5",
        checkin_rate: "<5",
        checked_in: 6,
        counseling_converted: 0,
        counseling_rate: 0,
        employment_confirmed: 7,
      },
    ],
    programs: [],
    monthly_employment: [],
    kpis: {
      checkin_seconds_median: 150,
      checkin_seconds_n: 40,
      checkin_completion_rate: 82.5,
      checkin_started: 40,
      checkin_completed: 33,
      overbooked_seats: 0,
      urgent_response_rate: "<5",
      urgent_total: 3,
      urgent_contacted: 2,
      confirm_rate: 90,
      selected_total: 20,
      confirmed_total: 18,
      recheckin_rate: null,
      reminded_total: 0,
      rechecked_total: 0,
      employment_confirmed: 9,
      ...kpis,
    },
  };
}

function program(over: Partial<SurveyReport> = {}): SurveyReport {
  return {
    program: {
      id: "p1",
      title: "가상 프로그램",
      type: "training",
      selectionType: "fcfs",
      capacity: 10,
      startsAt: null,
      endsAt: null,
    },
    applied: 10,
    ratio: 1,
    seats: 10,
    completed: 8,
    noShow: "<5",
    attendanceRate: 80,
    completionRate: 80,
    respondents: 6,
    responseRate: 75,
    satisfactionHidden: false,
    avgScore: 4.2,
    choices: [],
    comments: [],
    connect: {
      months: 3,
      windowStart: null,
      windowEnd: null,
      complete: true,
      participants: 8,
      participantsEmployed: "<5",
      participantRate: "<5",
      others: 40,
      othersEmployed: 10,
      otherRate: 25,
    },
    outcome: {
      answered: null,
      documentsRate: null,
      interviewRate: null,
      employedRate: null,
    },
    generatedAt: null,
    ...over,
  };
}

const current: PeriodData = {
  stats: stats({}),
  retention: {
    months: 6,
    cohort: 10,
    retained: 8,
    rate: 80,
    confirmedByFollowup: 5,
    milestones: [],
  },
  programs: [program(), program({ avgScore: 3.8, completionRate: 60 })],
};
const previous: PeriodData = {
  stats: stats({ checkin_completion_rate: 70, checkin_seconds_median: "<5" }),
  retention: null,
  programs: [],
};

describe("지표 줄", () => {
  const rows = buildMetricRows(current, previous);
  const row = (id: string) => rows.find((r) => r.id === id)!;

  it("설계서 성과지표 8개와 확장 지표 4개", () => {
    expect(rows.filter((r) => r.group === "design")).toHaveLength(8);
    expect(rows.map((r) => r.id)).toEqual(
      expect.arrayContaining([
        "retention_rate",
        "program_satisfaction",
        "program_completion",
        "program_connect",
      ]),
    );
    expect(row("apply_response").notInDb).toBe(true);
  });

  it("5명 미만 칸은 그대로 가리고, 가린 칸으로 차이를 만들지 않는다", () => {
    expect(row("urgent_response").current).toBe("<5");
    expect(
      delta(row("urgent_response").current, row("urgent_response").previous),
    ).toBeNull();
    expect(
      delta(row("checkin_seconds").current, row("checkin_seconds").previous),
    ).toBeNull();
    expect(
      delta(
        row("checkin_completion").current,
        row("checkin_completion").previous,
      ),
    ).toBe(12.5);
  });

  it("프로그램 효과 평균은 가린 회차를 빼고 계산한다", () => {
    const e = programEffect(current.programs);
    expect(e.satisfaction).toEqual({ mean: 4, n: 2 });
    expect(e.completion).toEqual({ mean: 70, n: 2 });
    expect(e.connect).toEqual({ mean: null, n: 0 }); // 둘 다 "<5"
    expect(e.otherConnect).toEqual({ mean: 25, n: 2 });
    expect(row("program_connect").current).toBeNull();
    expect(meanOfVisible(["<5", null, 10, 20])).toEqual({ mean: 15, n: 2 });
    expect(
      programEffect([program({ satisfactionHidden: true, avgScore: 5 })])
        .satisfaction.n,
    ).toBe(0);
  });

  it("목표: 체크인 3분 이내·완료율 80% 이상·정원 초과 0건", () => {
    expect(meetsTarget(row("checkin_seconds"))).toBe(true);
    expect(meetsTarget(row("checkin_completion"))).toBe(true);
    expect(meetsTarget(row("overbooked"))).toBe(true);
    expect(meetsTarget(row("urgent_response"))).toBeNull();
  });

  it("막대 길이: 비율은 0~100, 그 밖은 큰 값 대비, 가린 칸은 없음", () => {
    expect(barWidth(row("checkin_completion"), "current")).toBe(82.5);
    expect(barWidth(row("checkin_seconds"), "current")).toBe(83); // 150 / 180
    expect(barWidth(row("checkin_seconds"), "previous")).toBeNull();
    expect(barWidth(row("program_satisfaction"), "current")).toBe(80);
  });

  it("표시 형식", () => {
    expect(formatMetric(150, "seconds", "5명 미만")).toBe("2분 30초");
    expect(formatMetric("<5", "percent", "5명 미만")).toBe("5명 미만");
    expect(formatMetric(null, "count", "5명 미만")).toBe("–");
    expect(formatMetric(4, "score", "x")).toBe("4 / 5");
    expect(formatDelta(12.5, "percent")).toBe("+12.5%p");
    expect(formatDelta(-30, "seconds")).toBe("−30초");
    expect(formatDelta(0, "count")).toBe("±0");
    expect(formatDelta(null, "count")).toBe("–");
  });
});

describe("CSV 행", () => {
  it("화면과 같은 숫자를 내보내고 가린 칸은 가린 그대로", () => {
    const metrics = buildMetricRows(current, previous);
    const rows = buildOutcomeCsvRows({
      metrics,
      metricName: (r) => r.id,
      metricNote: () => "",
      current,
      maskedLabel: "5명 미만",
      sections: {
        metrics: "성과지표",
        departments: "학과별",
        programs: "프로그램",
      },
      deptLabels: {
        graduates: "졸업생",
        notEmployed: "준비 중",
        checkinRate: "체크인 응답률",
        counselingRate: "상담 전환율",
        employment: "취업 확인",
      },
      programLabels: {
        completion: "수료율",
        satisfaction: "만족도",
        connect: "연결률",
        others: "비참여자",
      },
    });
    expect(rows.filter((r) => r.section === "성과지표")).toHaveLength(
      metrics.length,
    );
    expect(rows.find((r) => r.item === "가상학과 · 준비 중")?.current).toBe(
      "5명 미만",
    );
    expect(rows.find((r) => r.item === "가상 프로그램 · 연결률")?.current).toBe(
      "5명 미만",
    );
    expect(rows.find((r) => r.item === "checkin_completion")?.delta).toBe(
      "+12.5%p",
    );
  });
});
