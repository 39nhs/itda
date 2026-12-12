import { describe, expect, it } from "vitest";
import { createT, koT } from "@/lib/i18n";
import { HOUR_MS } from "@/lib/scoring/common";
import { NOW, card, program, stats } from "./fixtures.test-helpers";
import {
  bestClockOffset,
  canWish,
  competitionDisplay,
  competitionText,
  computeBadges,
  eligibilityFailures,
  eligibilityReasonTexts,
  eligibilityRuleTexts,
  estimateClockOffset,
  formatCountdown,
  formatHoursMinutes,
  isWaitlistClosed,
  phaseLabel,
  programPhase,
} from "./view";
import { errorMessage } from "./errors";

describe("신청 단계", () => {
  it("운영 취소 → 마감 → 일시 중지 → 담기 전 → 오픈 전 → 신청 중 순서로 판정한다", () => {
    expect(programPhase(program({ status: "cancelled" }), NOW)).toBe(
      "cancelled",
    );
    expect(
      programPhase(program({ apply_closes_at: "2026-12-14T01:00:00Z" }), NOW),
    ).toBe("closed");
    expect(programPhase(program({ status: "paused" }), NOW)).toBe("paused");
    expect(
      programPhase(
        program({
          wish_opens_at: "2026-12-15T00:00:00Z",
          apply_opens_at: "2026-12-16T01:00:00Z",
        }),
        NOW,
      ),
    ).toBe("before_wish");
    expect(
      programPhase(program({ apply_opens_at: "2026-12-16T01:00:00Z" }), NOW),
    ).toBe("wishing");
    expect(programPhase(program(), NOW)).toBe("open");
    // 오픈 시각 그 순간부터 신청 중 (서버: now < apply_opens_at이면 not_open)
    expect(
      programPhase(program({ apply_opens_at: "2026-12-14T01:00:00Z" }), NOW),
    ).toBe("open");
  });

  it("담기는 담기 기간부터 마감 전까지", () => {
    expect(canWish("wishing")).toBe(true);
    expect(canWish("open")).toBe(true);
    expect(canWish("before_wish")).toBe(false);
    expect(canWish("closed")).toBe(false);
  });

  it("단계 문구에 시각을 KST로 적는다", () => {
    expect(
      phaseLabel(program({ apply_opens_at: "2026-12-15T01:00:00Z" }), NOW),
    ).toBe("12월 15일 (화) 10:00 KST 신청 오픈");
    expect(phaseLabel(program(), NOW)).toBe(
      "신청 중 · 12월 20일 (일) 10:00 KST 마감",
    );
  });
});

describe("경쟁률 표시 (설계서 문구)", () => {
  it("오픈 전에는 관심 담기 인원으로 예상 경쟁률", () => {
    const d = competitionDisplay(
      program({ apply_opens_at: "2026-12-16T01:00:00Z" }),
      stats({ wish_count: 48 }),
      NOW,
    );
    expect(competitionText(d)).toBe("관심 48명 / 정원 10명 · 예상 4.8 : 1");
  });

  it("신청 중 선발형은 신청 수 / 정원 · 경쟁률", () => {
    const d = competitionDisplay(
      program({ selection_type: "selective" }),
      stats({ applied_count: 42 }),
      NOW,
    );
    expect(competitionText(d)).toBe("신청 42명 / 정원 10명 · 4.2 : 1");
  });

  it("신청 중 선착순은 남은 자리, 차면 대기 인원, 대기 한도가 차면 대기 마감", () => {
    expect(
      competitionText(
        competitionDisplay(program(), stats({ remaining: 7 }), NOW),
      ),
    ).toBe("남은 자리 7 / 정원 10명");
    expect(
      competitionText(
        competitionDisplay(
          program(),
          stats({ remaining: 0, waitlist_count: 12 }),
          NOW,
        ),
      ),
    ).toBe("정원이 찼어요 · 대기 12명");
    expect(
      competitionText(
        competitionDisplay(program(), stats({ remaining: 0 }), NOW),
      ),
    ).toBe("정원이 찼어요");
    expect(
      competitionText(
        competitionDisplay(
          program(),
          stats({ remaining: 0, waitlist_count: 5, waitlist_remaining: 0 }),
          NOW,
        ),
      ),
    ).toBe("대기 마감");
  });

  it("대기 마감 판정은 선착순이고 자리가 없고 대기 한도까지 찼을 때만", () => {
    expect(
      isWaitlistClosed(
        program(),
        stats({ remaining: 0, waitlist_remaining: 0 }),
      ),
    ).toBe(true);
    expect(
      isWaitlistClosed(
        program(),
        stats({ remaining: 0, waitlist_remaining: null }),
      ),
    ).toBe(false);
    expect(
      isWaitlistClosed(
        program(),
        stats({ remaining: 1, waitlist_remaining: 0 }),
      ),
    ).toBe(false);
    expect(
      isWaitlistClosed(
        program({ selection_type: "selective" }),
        stats({ remaining: 0, waitlist_remaining: 0 }),
      ),
    ).toBe(false);
  });
});

describe("배지", () => {
  it("마감 24시간 안이면 마감 임박, 1 : 1 미만이면 여유", () => {
    const c = card(
      { apply_closes_at: new Date(NOW + 5 * HOUR_MS).toISOString() },
      { applied_count: 3 },
    );
    const badges = computeBadges([c], NOW).get(c.program.id);
    expect(badges).toEqual(["마감 임박", "여유"]);
  });

  it("인기는 마감 전 프로그램 중 경쟁률 상위 10%이고, 마감·운영 취소된 것은 배지가 없다", () => {
    const items = Array.from({ length: 10 }, (_, i) =>
      card(
        { id: `p${i}`, selection_type: "selective" },
        { program_id: `p${i}`, applied_count: 10 + i * 5 },
      ),
    );
    const closed = card(
      { id: "closed", apply_closes_at: "2026-12-13T00:00:00Z" },
      { program_id: "closed", applied_count: 999 },
    );
    const cancelled = card(
      { id: "cancelled", status: "cancelled" },
      { program_id: "cancelled", applied_count: 999 },
    );
    const badges = computeBadges([...items, closed, cancelled], NOW);
    expect(badges.get("p9")).toEqual(["인기"]);
    expect(badges.get("p8")).toEqual([]);
    expect(badges.get("closed")).toEqual([]);
    expect(badges.get("cancelled")).toEqual([]);
  });
});

describe("자격", () => {
  const profile = {
    dept: "경영학과",
    degree: "bachelor",
    grad_date: "2023-02-20",
  };

  it("졸업 N개월 이내·학과·학위 조건을 판정한다", () => {
    expect(
      eligibilityFailures(profile, { grad_within_months: 24 }, NOW),
    ).toEqual(["grad_within"]);
    expect(
      eligibilityFailures(profile, { depts: ["컴퓨터공학과"] }, NOW),
    ).toEqual(["dept"]);
    expect(eligibilityFailures(profile, { grad_years: [2023] }, NOW)).toEqual(
      [],
    );
    expect(eligibilityFailures(profile, {}, NOW)).toEqual([]);
  });

  it("학위 조건은 코드와 한국어 라벨을 모두 받는다 (서버와 같음)", () => {
    expect(
      eligibilityFailures(profile, { degrees: ["bachelor"] }, NOW),
    ).toEqual([]);
    expect(eligibilityFailures(profile, { degrees: ["학사"] }, NOW)).toEqual(
      [],
    );
    expect(eligibilityFailures(profile, { degrees: ["master"] }, NOW)).toEqual([
      "degree",
    ]);
  });

  it("졸업일이 없으면 졸업 조건은 미달 (서버와 같음), 본인 정보가 없으면 판정하지 않는다", () => {
    expect(
      eligibilityFailures(
        { ...profile, grad_date: null },
        { grad_within_months: 24, grad_years: [2025] },
        NOW,
      ),
    ).toEqual(["grad_year", "grad_within"]);
    expect(eligibilityFailures(null, { depts: ["x"] }, NOW)).toEqual([]);
  });

  it("조건과 미달 이유를 문구로 만든다 (설계서 예: 졸업 2년 이내만 가능)", () => {
    const e = {
      grad_within_months: 24,
      grad_years: [2025, 2026],
      depts: ["경영학과"],
      degrees: ["bachelor", "석사"],
    };
    expect(eligibilityRuleTexts(e)).toEqual([
      "2025·2026년 졸업생만 가능",
      "졸업 2년 이내만 가능",
      "경영학과 학과만 가능",
      "학사·석사 학위만 가능",
    ]);
    expect(
      eligibilityReasonTexts(["grad_within"], { grad_within_months: 18 }),
    ).toEqual(["졸업 18개월 이내만 가능"]);
    expect(
      eligibilityReasonTexts(["dept", "unknown"], { depts: ["경영학과"] }),
    ).toEqual(["경영학과 학과만 가능"]);
    expect(eligibilityRuleTexts(null)).toEqual([]);
  });
});

describe("서버 시각 보정과 카운트다운", () => {
  it("왕복의 가운데를 서버가 읽은 시각으로 본다", () => {
    expect(
      estimateClockOffset({ sentAt: 1000, serverNow: 6100, receivedAt: 1200 }),
    ).toBe(5000);
    expect(
      estimateClockOffset({ sentAt: 1000, serverNow: 900, receivedAt: 1200 }),
    ).toBe(-200);
  });

  it("여러 번 잰 값 중 왕복이 가장 짧은 것을 쓴다", () => {
    expect(
      bestClockOffset([
        { sentAt: 0, serverNow: 5000, receivedAt: 2000 },
        { sentAt: 3000, serverNow: 8050, receivedAt: 3100 },
      ]),
    ).toBe(5000);
    expect(bestClockOffset([])).toBeNull();
  });

  it("남은 시간을 초 단위로 올림해서 보여 주고, 지나면 00:00:00", () => {
    expect(formatCountdown(3_723_000)).toBe("01:02:03");
    expect(formatCountdown(200)).toBe("00:00:01");
    expect(formatCountdown(-5)).toBe("00:00:00");
    expect(formatCountdown(90_061_000)).toBe("1일 01:01:01");
  });

  it("확정 남은 시간은 시간·분으로", () => {
    expect(formatHoursMinutes(5 * HOUR_MS + 3 * 60_000)).toBe("5시간 3분");
    expect(formatHoursMinutes(12 * 60_000)).toBe("12분");
    expect(formatHoursMinutes(30_000)).toBe("1분");
  });
});

describe("영어 화면 (확장 X13): 마지막 인자로 locale이 묶인 t를 받는다", () => {
  const en = createT("en");

  it("단계 문구와 날짜가 영어로 나온다", () => {
    const label = phaseLabel(program(), NOW, en);
    expect(label).toContain("Accepting applications");
    expect(label).toContain("Dec 20");
    expect(label).toContain("KST");
  });

  it("인자를 주지 않으면 지금처럼 한국어다", () => {
    expect(phaseLabel(program(), NOW)).toBe(phaseLabel(program(), NOW, koT));
    expect(formatHoursMinutes(65 * 60000)).toBe(
      formatHoursMinutes(65 * 60000, koT),
    );
  });

  it("경쟁률·카운트다운·오류 문구도 locale을 따른다", () => {
    const text = competitionText(
      competitionDisplay(program(), stats(), NOW),
      en,
    );
    expect(text).not.toMatch(/[가-힣]/);
    expect(formatCountdown(2 * 86400000, en)).not.toMatch(/[가-힣]/);
    expect(errorMessage({ code: "network", detail: null }, {}, en)).not.toMatch(
      /[가-힣]/,
    );
  });
});
