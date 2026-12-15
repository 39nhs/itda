import { describe, expect, it } from "vitest";
import { findBannedTerms, hasMessage } from "@/lib/i18n";
import { buildFaqItems, FAQ_IDS } from "@/lib/support/faq";
import {
  CONSENT_KEYS,
  PREF_GROUPS,
  PREF_TYPES,
  groupsToPrefs,
  isContactStopped,
  isGroupEnabled,
  normalizeConsent,
  toPrefsMap,
} from "@/lib/support/prefs";
import { RULE_FALLBACKS, parseRuleSettings } from "@/lib/support/rules";
import {
  employmentState,
  isDateOnly,
  type EmploymentRow,
} from "@/lib/support/employment";

describe("알림 수신 묶음", () => {
  it("묶음마다 문구가 있고 type이 겹치지 않는다", () => {
    for (const g of PREF_GROUPS) {
      expect(
        hasMessage(`graduate.support.settings.prefs.groups.${g.id}.label`),
      ).toBe(true);
    }
    expect(new Set(PREF_TYPES).size).toBe(PREF_TYPES.length);
    expect(PREF_TYPES).not.toContain("all");
  });

  it("행이 없는 type은 켜진 것, 묶음 안 하나라도 꺼지면 꺼진 것", () => {
    const checkin = PREF_GROUPS[0];
    expect(isGroupEnabled({}, checkin)).toBe(true);
    expect(
      isGroupEnabled(
        toPrefsMap([{ type: "checkin_reminder_resend", enabled: false }]),
        checkin,
      ),
    ).toBe(false);
  });

  it("묶음 값 → 묶음 안 type 모두 같은 값. 모르는 묶음은 무시", () => {
    expect(groupsToPrefs({ checkinReminder: false, nope: true })).toEqual({
      checkin_reminder: false,
      checkin_reminder_resend: false,
    });
  });

  it("'all'이 꺼져 있으면 연락 중단 상태", () => {
    expect(isContactStopped({ all: false })).toBe(true);
    expect(isContactStopped({ all: true })).toBe(false);
    expect(isContactStopped({})).toBe(false);
  });

  it("선택 동의는 네 항목을 모두 채우고 boolean이 아니면 false", () => {
    expect(
      normalizeConsent({ notifications: true, mood_share: "yes" }),
    ).toEqual({
      notifications: true,
      counselor_contact: false,
      mood_share: false,
      dept_share: false,
    });
    expect(normalizeConsent(null)).toEqual(
      Object.fromEntries(CONSENT_KEYS.map((k) => [k, false])),
    );
  });
});

describe("규칙 숫자 (settings)", () => {
  it("settings 값을 읽고, 없거나 잘못된 값은 기본 행과 같은 대체값", () => {
    const r = parseRuleSettings([
      { key: "application.confirm_hours", value: 72 },
      { key: "application.selective_limit", value: "x" },
      { key: "counseling.open_weeks", value: -1 },
    ]);
    expect(r.confirmHours).toBe(72);
    expect(r.selectiveLimit).toBe(RULE_FALLBACKS.selectiveLimit);
    expect(r.openWeeks).toBe(RULE_FALLBACKS.openWeeks);
    expect(parseRuleSettings(null)).toEqual(RULE_FALLBACKS);
  });
});

describe("FAQ 12문항", () => {
  it("설정값 숫자가 답에 들어간다", () => {
    const items = buildFaqItems({
      confirmHours: 72,
      selectiveLimit: 5,
      cancelDays: 7,
      fileMonths: 5,
    });
    expect(items).toHaveLength(12);
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(byId.waitlist.answer).toContain("72시간 안에");
    expect(byId.selected.answer).toContain("72시간 안에");
    expect(byId.selectiveLimit.answer).toContain("동시에 5개까지");
    expect(byId.cancel.answer).toContain("시작 7일 전까지");
    expect(byId.stopContact.link?.href).toBe("/settings");
  });

  it("자리표시가 남지 않고 금지어가 없다. 고른 문항만 순서대로", () => {
    for (const item of buildFaqItems(RULE_FALLBACKS)) {
      expect(item.answer).not.toMatch(/\{\w+\}/);
      expect(
        findBannedTerms(`${item.question} ${item.answer}`, "graduate"),
      ).toEqual([]);
    }
    expect(
      buildFaqItems(RULE_FALLBACKS, ["cancel", "ratio"]).map((i) => i.id),
    ).toEqual(["cancel", "ratio"]);
    expect(FAQ_IDS).toHaveLength(12);
  });
});

describe("취업 소식 화면 상태", () => {
  const base: EmploymentRow = {
    id: "e",
    company: "가상상사",
    job_title: null,
    start_date: "2026-03-02",
    verified_at: null,
    rejected_at: null,
    reject_reason: null,
    end_date: null,
    created_at: "2026-03-01T00:00:00Z",
  };

  it("확인된 직장이 있으면 employed, 확인 대기면 pending", () => {
    expect(
      employmentState([{ ...base, verified_at: "2026-03-05T00:00:00Z" }]).mode,
    ).toBe("employed");
    expect(employmentState([base]).mode).toBe("pending");
  });

  it("가장 최근 소식이 반려됐으면 양식과 상담사 메모", () => {
    const s = employmentState([
      {
        ...base,
        id: "old",
        rejected_at: "2026-03-03T00:00:00Z",
        reject_reason: "확인 필요",
      },
    ]);
    expect(s.mode).toBe("form");
    expect(s.mode === "form" && s.lastRejected?.id).toBe("old");
  });

  it("퇴사한 직장은 지난 기록, 그 뒤로는 다시 양식", () => {
    const s = employmentState([
      { ...base, verified_at: "2026-03-05T00:00:00Z", end_date: "2026-09-30" },
    ]);
    expect(s.mode).toBe("form");
    expect(s.history).toHaveLength(1);
    expect(s.mode === "form" && s.lastRejected).toBeNull();
  });

  it("날짜 입력 형식", () => {
    expect(isDateOnly("2026-03-02")).toBe(true);
    expect(isDateOnly("2026-02-30")).toBe(false);
    expect(isDateOnly("2026-3-2")).toBe(false);
  });
});
