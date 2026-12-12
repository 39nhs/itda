import { describe, expect, it } from "vitest";
import { findBannedTerms, hasMessage, t } from "@/lib/i18n";
import {
  STAFF_ERROR_CODES,
  errorMessageKey,
  rpcErrorCode,
} from "@/lib/staff-core/errors";
import { maskEmail, maskPhone } from "@/lib/staff-core/mask";
import {
  computeKpis,
  daysSince,
  filterGraduates,
  filterOptions,
  isRecentCheckin,
  normalizeReasons,
  parseDashboardFilter,
  parseDisplaySettings,
  sortByRisk,
  type DashboardGraduate,
} from "@/lib/staff-core/dashboard";
import { buildTimeline } from "@/lib/staff-core/timeline";
import {
  OUTREACH_TEMPLATE_KEYS,
  getOutreachTemplate,
  parseOutreachFilter,
  sameFilter,
} from "@/lib/staff-core/outreach";
import {
  kstDatePlusDays,
  parseNextDue,
  parseSlotRule,
  parseSummaryForm,
} from "@/lib/staff-core/counseling";

describe("RPC 오류 코드 → 문구", () => {
  it("DB 함수가 메시지에 넣은 코드를 그대로 꺼낸다", () => {
    expect(rpcErrorCode({ message: "forbidden", code: "P0001" })).toEqual({
      code: "forbidden",
      detail: null,
    });
    expect(
      rpcErrorCode({ message: "invalid_state", details: "not_started" }),
    ).toEqual({ code: "invalid_state", detail: "not_started" });
    expect(rpcErrorCode({ message: "no_recipients" }).code).toBe(
      "no_recipients",
    );
  });

  it("실행 권한 없음·JWT·형식 오류·모르는 오류를 나눈다", () => {
    expect(
      rpcErrorCode({
        message: "permission denied for function x",
        code: "42501",
      }).code,
    ).toBe("forbidden");
    expect(
      rpcErrorCode({ message: "JWT expired", code: "PGRST301" }).code,
    ).toBe("not_authenticated");
    expect(
      rpcErrorCode({
        message: "invalid input syntax for type uuid",
        code: "22P02",
      }).code,
    ).toBe("invalid_input");
    expect(rpcErrorCode({ message: "fetch failed" }).code).toBe("unknown");
    expect(rpcErrorCode(null).code).toBe("unknown");
  });

  it("모든 코드에 문구가 있고, detail이 있으면 더 구체적인 문구를 쓴다", () => {
    for (const code of STAFF_ERROR_CODES) {
      const key = errorMessageKey({ code, detail: null });
      expect(hasMessage(key), key).toBe(true);
    }
    expect(
      errorMessageKey({ code: "invalid_state", detail: "not_started" }),
    ).toBe("staff.core.errors.notStarted");
    expect(errorMessageKey({ code: "invalid_state", detail: "other" })).toBe(
      "staff.core.errors.invalid_state",
    );
    expect(errorMessageKey({ code: "invalid_input", detail: "template" })).toBe(
      "staff.core.errors.badTemplate",
    );
  });
});

describe("연락처 가리기", () => {
  it("가운데를 가린다 (010-****-1234)", () => {
    expect(maskPhone("010-1234-5678")).toBe("010-****-5678");
    expect(maskPhone("01012345678")).toBe("010-****-5678");
    expect(maskPhone("010 123 5678")).toBe("010-***-5678");
    expect(maskPhone("02-123-4567")).toBe("02-***-4567");
    expect(maskPhone("02-1234-5678")).toBe("02-****-5678");
    expect(maskPhone("12345")).toBe("***45");
    expect(maskPhone(null)).toBeNull();
    expect(maskPhone("없음")).toBeNull();
  });

  it("이메일은 첫 글자만 남긴다", () => {
    expect(maskEmail("abc@example.test")).toBe("a***@example.test");
    expect(maskEmail("@x")).toBeNull();
    expect(maskEmail(undefined)).toBeNull();
  });
});

const NOW = new Date("2026-12-13T03:00:00Z"); // 12:00 KST

function g(
  over: Partial<DashboardGraduate> & { id: string },
): DashboardGraduate {
  return {
    name: over.id,
    dept: "가상학과",
    gradDate: "2025-02-20",
    status: "active",
    level: null,
    score: null,
    reasons: [],
    lastCheckinAt: null,
    consentAt: null,
    contactCheck: false,
    ...over,
  };
}

describe("대시보드", () => {
  it("위험도 이유: 저장 모양과 예전 모양(코드 문자열)을 모두 받는다", () => {
    expect(
      normalizeReasons([
        { code: "low_mood", label: "마음 상태 낮음", points: 3 },
        "no_counseling",
        { code: "" },
        42,
      ]),
    ).toEqual([
      { code: "low_mood", label: "마음 상태 낮음", points: 3 },
      { code: "no_counseling", label: null, points: null },
    ]);
    expect(normalizeReasons(null)).toEqual([]);
  });

  it("긴급부터, 같은 등급은 점수 → 무응답 기간 → 이름 순", () => {
    const rows = [
      g({ id: "watch", level: "watch", score: 2 }),
      g({ id: "none" }),
      g({ id: "urgent-low", level: "urgent", score: 6 }),
      g({ id: "caution", level: "caution", score: 4 }),
      g({ id: "urgent-high", level: "urgent", score: 9 }),
      g({
        id: "urgent-low-old",
        level: "urgent",
        score: 6,
        lastCheckinAt: "2026-09-01T00:00:00Z",
      }),
    ];
    expect(sortByRisk(rows, NOW).map((r) => r.id)).toEqual([
      "urgent-high",
      "urgent-low-old",
      "urgent-low",
      "caution",
      "watch",
      "none",
    ]);
  });

  it("무응답 기간은 마지막 체크인, 없으면 가입 동의 시각 기준", () => {
    expect(daysSince("2026-10-14T03:00:00Z", NOW)).toBe(60);
    expect(daysSince(null, NOW)).toBeNull();
    const rows = [
      g({ id: "a", lastCheckinAt: "2026-10-14T03:00:00Z" }),
      g({ id: "b", lastCheckinAt: "2026-12-01T00:00:00Z" }),
      g({ id: "c", consentAt: "2026-01-01T00:00:00Z" }),
      g({ id: "d" }),
    ];
    const f = parseDashboardFilter({ noResponse: "60" });
    expect(filterGraduates(rows, f, NOW).map((r) => r.id)).toEqual(["a", "c"]);
  });

  it("필터: 학과·졸업연도·위험도, 모르는 값은 버린다", () => {
    expect(
      parseDashboardFilter({
        dept: " 가상학과 ",
        year: "2025",
        level: "urgent",
        noResponse: "abc",
      }),
    ).toEqual({
      dept: "가상학과",
      gradYear: 2025,
      level: "urgent",
      noResponseDays: null,
    });
    expect(parseDashboardFilter({ level: "red", year: "25" })).toMatchObject({
      level: null,
      gradYear: null,
    });
    const rows = [
      g({ id: "a", dept: "가", gradDate: "2024-02-20", level: "urgent" }),
      g({ id: "b", dept: "나", gradDate: "2025-02-20", level: "urgent" }),
      g({ id: "c", dept: "나", gradDate: "2025-08-20", level: "watch" }),
    ];
    expect(
      filterGraduates(
        rows,
        { dept: "나", gradYear: 2025, level: "urgent", noResponseDays: null },
        NOW,
      ).map((r) => r.id),
    ).toEqual(["b"]);
    expect(filterOptions(rows)).toEqual({
      depts: ["가", "나"],
      years: [2025, 2024],
    });
  });

  it("방금 체크인: 설정한 시간 안의 체크인만", () => {
    expect(
      isRecentCheckin({ lastCheckinAt: "2026-12-12T04:00:00Z" }, NOW, 24),
    ).toBe(true);
    expect(
      isRecentCheckin({ lastCheckinAt: "2026-12-12T02:00:00Z" }, NOW, 24),
    ).toBe(false);
    expect(isRecentCheckin({ lastCheckinAt: null }, NOW, 24)).toBe(false);
  });

  it("KPI 4개 (임의 값): 긴급·주의·무응답·긴급 대응률", () => {
    const rows = [
      g({ id: "u1", level: "urgent", lastCheckinAt: "2026-12-10T00:00:00Z" }),
      g({ id: "u2", level: "urgent", lastCheckinAt: "2026-09-01T00:00:00Z" }),
      g({ id: "c1", level: "caution", consentAt: "2026-01-01T00:00:00Z" }),
      g({ id: "w1", level: "watch" }),
    ];
    const contacts = [
      { graduateId: "u1", createdAt: "2026-12-08T00:00:00Z" },
      { graduateId: "u2", createdAt: "2026-11-01T00:00:00Z" }, // 7일 밖
      { graduateId: "c1", createdAt: "2026-12-12T00:00:00Z" },
    ];
    expect(
      computeKpis(rows, contacts, NOW, {
        noResponseDays: 60,
        urgentResponseDays: 7,
      }),
    ).toEqual({
      urgent: 2,
      caution: 1,
      noResponse: 2,
      urgentResponseRate: 0.5,
      urgentContacted: 1,
    });
    expect(
      computeKpis([g({ id: "x" })], [], NOW, {
        noResponseDays: 60,
        urgentResponseDays: 7,
      }).urgentResponseRate,
    ).toBeNull();
  });

  it("표시 설정: 값이 없거나 숫자가 아니면 기본값", () => {
    expect(parseDisplaySettings(null)).toEqual({
      recentCheckinHours: 24,
      urgentResponseDays: 7,
    });
    expect(
      parseDisplaySettings({
        recent_checkin_hours: 12,
        urgent_response_days: "3",
      }),
    ).toEqual({ recentCheckinHours: 12, urgentResponseDays: 3 });
  });
});

describe("활동 타임라인", () => {
  it("체크인·연락·상담·신청·참여·취업·위기를 최신순으로 합친다", () => {
    const entries = buildTimeline({
      checkins: [
        {
          id: "c1",
          created_at: "2026-12-01T00:00:00Z",
          status: "job_seeking",
          stage: null,
        },
      ],
      contacts: [
        {
          id: "k1",
          created_at: "2026-12-05T00:00:00Z",
          channel: "phone",
          result: "reached",
        },
      ],
      sessions: [
        {
          id: "s1",
          scheduled_at: "2026-12-07T01:00:00Z",
          created_at: "2026-11-30T00:00:00Z",
          status: "completed",
          channel: "phone",
          kind: "career",
          has_note: true,
        },
      ],
      applications: [
        {
          id: "a1",
          applied_at: "2026-11-20T00:00:00Z",
          status: "confirmed",
          program_title: "가상 캠프",
        },
      ],
      applicationEvents: [
        {
          id: "e1",
          created_at: "2026-11-21T00:00:00Z",
          to_status: "confirmed",
          program_title: "가상 캠프",
        },
        {
          id: "e2",
          created_at: "2026-11-20T00:00:00Z",
          to_status: "submitted",
          program_title: "가상 캠프",
        },
      ],
      employments: [
        {
          id: "m1",
          created_at: "2026-12-10T00:00:00Z",
          company: "가상회사",
          job_title: "마케터",
          verified_at: "2026-12-11T00:00:00Z",
          rejected_at: null,
          end_date: null,
        },
      ],
      crisisSignals: [
        { id: "x1", created_at: "2026-12-02T00:00:00Z", sources: ["mood"] },
      ],
    });
    expect(entries.map((e) => e.key)).toEqual([
      "employment:m1:verified",
      "employment:m1:reported",
      "counseling:s1",
      "contact:k1",
      "crisis:x1",
      "checkin:c1",
      "participation:e1",
      "application:a1",
    ]);
  });

  it("예약 시각이 없는 상담은 만든 시각, 퇴사일은 한국 날짜 0시로 놓는다", () => {
    const entries = buildTimeline({
      sessions: [
        {
          id: "s",
          scheduled_at: null,
          created_at: "2026-12-01T00:00:00Z",
          status: "booked",
          channel: null,
          kind: null,
          has_note: false,
        },
      ],
      employments: [
        {
          id: "m",
          created_at: "2026-11-01T00:00:00Z",
          company: "가상회사",
          job_title: null,
          verified_at: null,
          rejected_at: null,
          end_date: "2026-12-01",
        },
      ],
    });
    expect(entries.map((e) => [e.key, e.at])).toEqual([
      ["counseling:s", "2026-12-01T00:00:00Z"],
      ["employment:m:ended", "2026-12-01T00:00:00+09:00"],
      ["employment:m:reported", "2026-11-01T00:00:00Z"],
    ]);
  });
});

describe("일괄 연락", () => {
  it("템플릿 3개가 모두 있고, 졸업생 메일 금지어가 없다", () => {
    expect(OUTREACH_TEMPLATE_KEYS).toHaveLength(3);
    for (const key of OUTREACH_TEMPLATE_KEYS) {
      const tpl = getOutreachTemplate(key);
      expect(tpl.subject).not.toBe("");
      expect(tpl.subject.length).toBeLessThanOrEqual(100);
      expect(tpl.body.length).toBeLessThanOrEqual(2000);
      expect(tpl.subject).not.toMatch(/staff\.core/);
      expect(
        findBannedTerms(`${tpl.subject}\n${tpl.body}`, "graduate"),
      ).toEqual([]);
      expect(/<\s*\/?\s*[A-Za-z!]/.test(tpl.body)).toBe(false);
    }
  });

  it("필터: 모르는 코드는 버리고 정렬, 무응답 일수 범위 검사", () => {
    const f = parseOutreachFilter({
      statuses: ["resting", "active", "bogus", "active"],
      levels: ["urgent", "red"],
      noResponseDays: "60",
    });
    expect(f).toEqual({
      statuses: ["active", "resting"],
      levels: ["urgent"],
      no_response_days: 60,
    });
    expect(
      parseOutreachFilter({ statuses: [], levels: [], noResponseDays: "0" })
        .no_response_days,
    ).toBeNull();
    expect(
      parseOutreachFilter({ statuses: [], levels: [], noResponseDays: null })
        .no_response_days,
    ).toBeNull();
    expect(
      sameFilter(
        f,
        parseOutreachFilter({
          statuses: ["active", "resting"],
          levels: ["urgent"],
          noResponseDays: "60",
        }),
      ),
    ).toBe(true);
  });
});

describe("상담 기록", () => {
  it("반복 일정 폼을 검사한다", () => {
    expect(
      parseSlotRule({
        weekdays: ["4", "2"],
        start: "14:00",
        end: "17:00",
        channel: "",
        until: "",
      }),
    ).toEqual({
      ok: true,
      rule: {
        weekdays: [2, 4],
        start: "14:00",
        end: "17:00",
        channel: null,
        until: null,
      },
    });
    expect(
      parseSlotRule({
        weekdays: [],
        start: "14:00",
        end: "17:00",
        channel: "",
        until: "",
      }),
    ).toEqual({
      ok: false,
      error: "weekdays",
    });
    expect(
      parseSlotRule({
        weekdays: ["8"],
        start: "14:00",
        end: "17:00",
        channel: "",
        until: "",
      }),
    ).toMatchObject({
      error: "weekdays",
    });
    expect(
      parseSlotRule({
        weekdays: ["1"],
        start: "17:00",
        end: "14:00",
        channel: "",
        until: "",
      }),
    ).toMatchObject({
      error: "time",
    });
    expect(
      parseSlotRule({
        weekdays: ["1"],
        start: "09:00",
        end: "10:00",
        channel: "fax",
        until: "",
      }),
    ).toMatchObject({
      error: "channel",
    });
    expect(
      parseSlotRule({
        weekdays: ["1"],
        start: "09:00",
        end: "10:00",
        channel: "video",
        until: "2027-02-30x",
      }),
    ).toMatchObject({ error: "until" });
  });

  it("AI 요약 편집 폼: 줄 나누기, 글머리 기호 제거, 한도 검사", () => {
    expect(
      parseSummaryForm({
        summary: "- 서류 준비 중\n\n• 마케팅 직무 희망",
        nextActions: "자소서 첨삭 안내",
        followUpDays: "14",
      }),
    ).toEqual({
      ok: true,
      value: {
        summary: ["서류 준비 중", "마케팅 직무 희망"],
        next_actions: ["자소서 첨삭 안내"],
        follow_up_days: 14,
      },
    });
    expect(
      parseSummaryForm({ summary: "", nextActions: "", followUpDays: "" }),
    ).toEqual({
      ok: false,
      error: "summary",
    });
    expect(
      parseSummaryForm({
        summary: "a\nb\nc\nd",
        nextActions: "",
        followUpDays: "",
      }),
    ).toMatchObject({
      error: "summary",
    });
    expect(
      parseSummaryForm({
        summary: "a",
        nextActions: "1\n2\n3\n4",
        followUpDays: "",
      }),
    ).toMatchObject({
      error: "nextActions",
    });
    expect(
      parseSummaryForm({ summary: "a", nextActions: "", followUpDays: "0" }),
    ).toMatchObject({
      error: "followUp",
    });
    expect(
      parseSummaryForm({
        summary: "<b>a</b>",
        nextActions: "",
        followUpDays: "",
      }),
    ).toMatchObject({
      error: "html",
    });
  });

  it("다음 연락일: 한국 날짜 기준, 오늘 이전은 받지 않는다", () => {
    const now = new Date("2026-12-13T16:00:00Z"); // 12월 14일 01:00 KST
    expect(kstDatePlusDays(now, 0)).toBe("2026-12-14");
    expect(kstDatePlusDays(now, 14)).toBe("2026-12-28");
    expect(parseNextDue("", now)).toEqual({ ok: true, value: null });
    expect(parseNextDue("2026-12-14", now)).toEqual({
      ok: true,
      value: "2026-12-14",
    });
    expect(parseNextDue("2026-12-13", now)).toEqual({ ok: false });
    expect(parseNextDue("12/20", now)).toEqual({ ok: false });
  });
});

describe("문구 파일", () => {
  it("상담사 핵심 화면 문구는 staff.core 아래에 있다", () => {
    expect(t("staff.core.dashboard.kpi.urgent")).toBe("긴급");
    expect(hasMessage("staff.core.outreach.templates.checkin_nudge.body")).toBe(
      true,
    );
  });
});
