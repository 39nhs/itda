import { describe, expect, it } from "vitest";
import { checkEligibility } from "./common";
import {
  computeRiskExceptPreGraduation,
  isBeforeGraduation,
} from "./pre-graduation";
import {
  RESIDENCE_LABELS,
  RESIDENCE_STATUS_CODES,
  isResidenceStatus,
  residenceIneligible,
  residenceLabel,
  residenceMessage,
} from "./residence";
import { selectionScore } from "./selection";

const NOW = "2026-12-13T03:00:00Z";

describe("체류 자격", () => {
  it("코드마다 라벨이 있다", () => {
    for (const c of RESIDENCE_STATUS_CODES)
      expect(RESIDENCE_LABELS[c]).toBeTruthy();
    expect(isResidenceStatus("d10")).toBe(true);
    expect(isResidenceStatus("D-10")).toBe(false);
    expect(residenceLabel("xx")).toBe("xx");
  });

  it("조건이 없거나 비어 있으면 통과, 기록이 없으면 내국인", () => {
    expect(residenceIneligible("d2", undefined)).toBe(false);
    expect(residenceIneligible("d2", [])).toBe(false);
    expect(residenceIneligible(null, ["citizen"])).toBe(false);
    expect(residenceIneligible(undefined, ["d10"])).toBe(true);
    expect(residenceIneligible("d10", ["d10", "f2"])).toBe(false);
  });

  it("문구", () => {
    expect(residenceMessage(["d10", "f2"])).toBe(
      "D-10(구직)·F-2(거주) 체류 자격만 가능",
    );
  });

  it("checkEligibility가 체류 자격을 마지막 항목으로 본다", () => {
    const r = checkEligibility(
      {
        dept: "경영학과",
        degree: "bachelor",
        grad_date: "2025-02-20",
        residence_status: "d2",
      },
      { depts: ["컴퓨터공학과"], residence_statuses: ["d10"] },
      NOW,
    );
    expect(r.failures).toEqual(["dept", "residence"]);
    expect(r.messages[1]).toBe("D-10(구직) 체류 자격만 가능");
  });

  it("선발 점수: 체류 자격 미달이면 자격 점수 0", () => {
    const input = {
      application: { id: "a", applied_at: NOW },
      graduate: {
        dept: "경영학과",
        degree: "bachelor",
        grad_date: "2025-02-20",
        status: "활동 중" as const,
        residence_status: "d2",
      },
      latestCheckin: null,
      program: {
        id: "p",
        job_tags: [],
        eligibility: { residence_statuses: ["d10"] },
      },
      checkins: [],
      counselingSessions: [],
      otherApplications: [],
      asOf: NOW,
    };
    const bad = selectionScore(input);
    const ok = selectionScore({
      ...input,
      graduate: { ...input.graduate, residence_status: "d10" },
    });
    expect(bad.eligible).toBe(false);
    expect(bad.score_detail.eligibility).toBe(0);
    expect(ok.score - bad.score).toBe(20);
  });
});

describe("졸업 예정자 위험도 제외", () => {
  it("졸업일 당일부터 졸업생 (한국 날짜)", () => {
    expect(isBeforeGraduation("2026-12-14", NOW)).toBe(true);
    expect(isBeforeGraduation("2026-12-13", NOW)).toBe(false);
    // UTC로는 12일이지만 한국 시간으로 13일
    expect(isBeforeGraduation("2026-12-13", "2026-12-12T16:00:00Z")).toBe(
      false,
    );
    expect(isBeforeGraduation(null, NOW)).toBe(false);
    expect(isBeforeGraduation("", NOW)).toBe(false);
  });

  const base = {
    graduate: {
      grad_date: "2027-02-20",
      status: "활동 중" as const,
      consent_at: "2026-01-01T00:00:00Z",
    },
    latestCheckin: {
      status: "잠시 쉬는 중" as const,
      mood: 2,
      created_at: "2026-01-01T00:00:00Z",
    },
    counselingCount: 0,
    now: NOW,
  };

  it("졸업 예정이면 계산하지 않는다", () => {
    expect(computeRiskExceptPreGraduation(base)).toBeNull();
  });

  it("위기 신호는 그대로 긴급", () => {
    const r = computeRiskExceptPreGraduation({ ...base, crisisOpen: true });
    expect(r).toMatchObject({ score: 0, level: "긴급" });
    expect(r?.reasons.map((x) => x.code)).toEqual(["crisis_signal"]);
  });

  it("졸업 뒤에는 평소대로", () => {
    const r = computeRiskExceptPreGraduation({
      ...base,
      graduate: { ...base.graduate, grad_date: "2025-02-20" },
    });
    expect(r?.level).toBe("긴급");
    expect(r?.score).toBeGreaterThan(0);
  });
});
