import { describe, expect, it } from "vitest";
import { SELECTION_DEFAULTS } from "@/lib/scoring/selection";
import { findBannedTerms, listMessages } from "@/lib/i18n";
import {
  EVIDENCE_MAX_BYTES,
  checkEvidenceFile,
  evidencePath,
  isOwnEvidencePath,
} from "./evidence";
import { applicationStatusLabel } from "./labels";
import { scoreRuleRows, selectionWeightsOrDefault } from "./rules";
import { sameStats, toStats } from "./stats";

const UID = "11111111-2222-4333-8444-555555555555";

describe("이의 신청 증빙 파일", () => {
  it("PDF·JPG·PNG만, 크기 한도 안에서", () => {
    expect(
      checkEvidenceFile({ size: 1000, type: "application/pdf", name: "a.pdf" }),
    ).toEqual({ ok: true, ext: "pdf" });
    expect(
      checkEvidenceFile({ size: 1000, type: "", name: "사진.JPEG" }),
    ).toEqual({ ok: true, ext: "jpg" });
    expect(
      checkEvidenceFile({ size: 1000, type: "text/plain", name: "a.txt" }),
    ).toEqual({ ok: false, reason: "type" });
    expect(
      checkEvidenceFile({
        size: EVIDENCE_MAX_BYTES + 1,
        type: "image/png",
        name: "a.png",
      }),
    ).toEqual({
      ok: false,
      reason: "too_large",
    });
  });

  it("경로는 본인 uid 폴더 아래, 원래 파일 이름을 쓰지 않는다 (submit_appeal 규칙)", () => {
    const path = evidencePath(UID, "pen-1", "pdf", 1700000000000);
    expect(path).toBe(`${UID}/appeals/pen-1/1700000000000.pdf`);
    expect(isOwnEvidencePath(UID, path)).toBe(true);
    expect(isOwnEvidencePath(UID, `other/${path}`)).toBe(false);
    expect(isOwnEvidencePath(UID, `${UID}/`)).toBe(false);
    expect(isOwnEvidencePath(UID, `${UID}/../x.pdf`)).toBe(false);
    expect(isOwnEvidencePath(UID, `${UID}/${"a".repeat(500)}`)).toBe(false);
  });
});

describe("선발 점수 공개 규칙", () => {
  it("settings 값이 없으면 설계서 배점(기본값)을 쓴다", () => {
    const w = selectionWeightsOrDefault(null);
    expect(w.job_match_max).toBe(SELECTION_DEFAULTS.jobMatchMax);
    expect(w.recent_engagement_months).toBe(3);
    expect(w.recent_selective_months).toBe(6);
    expect(scoreRuleRows(w).map((r) => r.points)).toEqual([
      "최대 40점",
      "최대 20점",
      "최대 20점",
      "최대 20점",
      "-10점",
    ]);
  });

  it("settings 값이 있으면 그 값을 쓴다", () => {
    const w = selectionWeightsOrDefault({
      job_match_max: 50,
      recent_selective_penalty: -5,
    });
    expect(scoreRuleRows(w)[0].points).toBe("최대 50점");
    expect(scoreRuleRows(w)[4].points).toBe("-5점");
  });

  it("졸업생 화면이라 '미취업' 대신 '졸업 후 기간'이라고 쓴다", () => {
    const text = scoreRuleRows(selectionWeightsOrDefault(null))
      .map((r) => r.label)
      .join(" ");
    expect(text).toContain("졸업 후 기간 (6개월마다 +5점)");
    expect(findBannedTerms(text, "graduate")).toEqual([]);
  });
});

describe("program_stats 행 정리", () => {
  it("numeric 문자열을 숫자로, 빈 값은 null로", () => {
    const s = toStats({
      program_id: "p",
      wish_count: 3,
      applied_count: "42",
      capacity: 10,
      ratio: "4.20",
      remaining: 0,
      waitlist_remaining: null,
      prev_cutoff_score: "71.5",
    });
    expect(s.applied_count).toBe(42);
    expect(s.ratio).toBe(4.2);
    expect(s.prev_cutoff_score).toBe(71.5);
    expect(s.waitlist_remaining).toBeNull();
    expect(s.confirmed_count).toBe(0);
  });

  it("값이 같으면 같다고 본다 (다시 그리지 않음)", () => {
    const a = toStats({ program_id: "p", applied_count: 1 });
    expect(sameStats(a, toStats({ program_id: "p", applied_count: 1 }))).toBe(
      true,
    );
    expect(sameStats(a, toStats({ program_id: "p", applied_count: 2 }))).toBe(
      false,
    );
    expect(sameStats(undefined, a)).toBe(false);
  });
});

describe("문구", () => {
  it("신청 상태 라벨은 졸업생 화면 문구를 쓴다", () => {
    expect(applicationStatusLabel("selected")).toBe("선발됨");
    expect(applicationStatusLabel("rejected")).toBe("선발되지 않음");
    expect(applicationStatusLabel("unknown_status")).toBe("unknown_status");
  });

  it("프로그램 영역 문구는 graduate.programs 아래에만 있고 금지어가 없다", () => {
    const mine = listMessages().filter((m) =>
      m.key.startsWith("graduate.programs."),
    );
    expect(mine.length).toBeGreaterThan(100);
    for (const m of mine)
      expect(findBannedTerms(m.value, "graduate"), m.key).toEqual([]);
  });
});
