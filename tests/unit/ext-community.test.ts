import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BADGE_CODES,
  GOAL_CODES,
  GROUP_KINDS,
  capacityOptions,
  checkinStreakMonths,
  communityErrorCode,
  earnedBadges,
  kstMonthKey,
  normalizeGoalSelection,
  progressSchema,
  recentCheer,
} from "@/lib/community";
import { communityErrorMessage } from "@/lib/community/messages";
import { findBannedTerms, listMessages, t } from "@/lib/i18n";
import { EXT_COMMUNITY_TEMPLATES } from "@/lib/notify/templates-community";
import { Vars } from "@/lib/notify/templates";

/** 확장 X7 스터디·동료 그룹, 동기부여 장치 (순수 함수·문구·메일 템플릿) */

const ROOT = process.cwd();
const MIGRATION = readFileSync(
  join(ROOT, "supabase", "migrations", "20261218002000_ext_community.sql"),
  "utf8",
);

describe("연속 체크인 (checkinStreakMonths)", () => {
  // 2026-12-13 10:00 KST
  const now = new Date("2026-12-13T01:00:00Z");

  it("이번 달부터 거꾸로 이어진 달 수", () => {
    expect(checkinStreakMonths(["2026-12", "2026-11", "2026-10"], now)).toBe(3);
  });

  it("이번 달 체크인 전이면 지난달부터 센다 (이번 달은 거른 것으로 보지 않음)", () => {
    expect(checkinStreakMonths(["2026-11", "2026-10"], now)).toBe(2);
  });

  it("한 달이 비면 거기서 멈춘다. 순서·중복은 상관없다", () => {
    expect(
      checkinStreakMonths(["2026-09", "2026-12", "2026-11", "2026-12"], now),
    ).toBe(2);
  });

  it("해를 넘겨 이어진다", () => {
    const jan = new Date("2027-01-05T00:00:00Z");
    expect(checkinStreakMonths(["2027-01", "2026-12", "2026-11"], jan)).toBe(3);
  });

  it("없거나 끊겨 있으면 0 (화면에 아무것도 보이지 않음)", () => {
    expect(checkinStreakMonths([], now)).toBe(0);
    expect(checkinStreakMonths(["2026-09"], now)).toBe(0);
    expect(checkinStreakMonths(["bad", "2026-13"], now)).toBe(0);
  });

  it("달 경계는 한국 시간", () => {
    // 2026-11-30 15:30 UTC = 2026-12-01 00:30 KST
    expect(kstMonthKey(new Date("2026-11-30T15:30:00Z"))).toBe("2026-12");
  });
});

describe("이번 주 할 일 고르기 (normalizeGoalSelection)", () => {
  it("1~max개, 직접 쓴 할 일은 custom으로 하나 더한다", () => {
    expect(normalizeGoalSelection(["view_postings"], "", 3)).toEqual({
      ok: true,
      value: { codes: ["view_postings"], custom: null },
    });
    expect(
      normalizeGoalSelection(
        ["view_postings", "view_postings"],
        " 포트폴리오 ",
        3,
      ),
    ).toEqual({
      ok: true,
      value: { codes: ["view_postings", "custom"], custom: "포트폴리오" },
    });
  });

  it("개수·코드·길이를 검사한다", () => {
    expect(normalizeGoalSelection([], "", 3)).toEqual({
      ok: false,
      field: "count",
    });
    expect(
      normalizeGoalSelection(
        ["view_postings", "write_essay", "apply_one"],
        "하나 더",
        3,
      ),
    ).toEqual({ ok: false, field: "count" });
    expect(normalizeGoalSelection(["win"], "", 3)).toEqual({
      ok: false,
      field: "code",
    });
    expect(normalizeGoalSelection([], "가".repeat(41), 3)).toEqual({
      ok: false,
      field: "custom",
    });
  });

  it("선택지 코드는 DB check 제약과 같다", () => {
    for (const code of [...GOAL_CODES, "custom"]) {
      expect(MIGRATION).toContain(`'${code}'`);
    }
  });
});

describe("코드표와 규칙", () => {
  it("그룹 유형 4가지, 배지 4개만", () => {
    expect(GROUP_KINDS).toEqual([
      "job_study",
      "interview_study",
      "cert_study",
      "life_share",
    ]);
    expect(BADGE_CODES).toEqual([
      "first_checkin",
      "first_application",
      "first_counseling",
      "first_completion",
    ]);
  });

  it("정원 선택지는 settings 범위 그대로", () => {
    expect(capacityOptions({ min: 4, max: 6 })).toEqual([4, 5, 6]);
    expect(capacityOptions({ min: 5, max: 3 })).toEqual([5]);
  });

  it("홈 응원 메시지는 14일 안의 가장 최근 것만", () => {
    const now = new Date("2026-12-13T00:00:00Z");
    expect(
      recentCheer([{ created_at: "2026-12-01T00:00:00Z" }], now),
    ).not.toBeNull();
    expect(
      recentCheer([{ created_at: "2026-11-20T00:00:00Z" }], now),
    ).toBeNull();
    expect(recentCheer([], now)).toBeNull();
  });

  it("받은 배지만 센다", () => {
    expect(
      earnedBadges({
        badges: [
          { code: "first_checkin", earned_at: "2026-10-05T01:00:00Z" },
          { code: "first_application", earned_at: null },
        ],
      }),
    ).toEqual(["first_checkin"]);
  });

  it("내 진행 결과에 비교·졸업일 칸이 없어도 읽고, 모르는 칸은 버린다", () => {
    const parsed = progressSchema.parse({
      week_start: "2026-12-07",
      checkin_months: ["2026-12"],
      badges: [{ code: "first_checkin", earned_at: null }],
      current_goals: null,
      pending_check: null,
      timeline: [],
      cheers: [],
      rank: 3,
    });
    expect(parsed).not.toHaveProperty("rank");
  });
});

describe("오류 문구", () => {
  it("코드와 칸에 맞는 문구", () => {
    expect(communityErrorCode({ message: "group_full" })).toBe("group_full");
    expect(communityErrorCode({ message: "boom" })).toBe("unknown");
    expect(communityErrorMessage({ message: "group_full" })).toBe(
      t("graduate.community.errors.group_full"),
    );
    expect(
      communityErrorMessage({ message: "invalid_input", details: "capacity" }),
    ).toBe(t("graduate.community.errors.field.capacity"));
    expect(
      communityErrorMessage({ message: "invalid_input", details: "count" }, 3),
    ).toContain("1~3");
    expect(
      communityErrorMessage({ message: "group_limit", details: "3" }),
    ).toContain("3개");
    expect(
      communityErrorMessage({ message: "forbidden", details: "approval" }),
    ).toBe(t("graduate.community.errors.forbidden_approval"));
    expect(communityErrorMessage(new Error("x"))).toBe(
      t("graduate.community.errors.unknown"),
    );
  });
});

/**
 * 설계서 "만들지 않는 것": 순위표, 학과별 비교, "다른 사람은 이만큼 했어요" 문구, 연속 기록이 끊겼다는 알림,
 * 미취업 기간을 크게 보여 주는 화면. 문구와 메일에서 확인할 수 있는 것은 여기서 막는다.
 */
const COMPARISON_TERMS = [
  "순위",
  "등수",
  "랭킹",
  "1위",
  "상위",
  "하위",
  "평균",
  "학과별",
  "다른 사람",
  "다른 졸업생",
  "남들",
  "동기들",
  "끊겼",
  "끊어졌",
  "끊김",
  "놓쳤",
  "미취업 기간",
  "졸업한 지",
  "개월째 준비",
];

describe("만들지 않는 것 (문구 금지어)", () => {
  const community = listMessages().filter(
    (m) =>
      m.key.startsWith("graduate.community.") ||
      m.key.startsWith("staff.community."),
  );

  it("문구가 있다", () => {
    expect(community.length).toBeGreaterThan(50);
  });

  it("비교·순위·끊김·기간 강조 문구가 없다", () => {
    const hits = community
      .map((m) => ({
        key: m.key,
        terms: COMPARISON_TERMS.filter((w) =>
          m.value.replace(/\s+/g, "").includes(w.replace(/\s+/g, "")),
        ),
      }))
      .filter((h) => h.terms.length > 0);
    expect(hits).toEqual([]);
  });

  it("졸업생 문구에 문구 가이드 금지어가 없다", () => {
    const hits = community
      .filter((m) => m.key.startsWith("graduate."))
      .map((m) => ({ key: m.key, terms: findBannedTerms(m.value, "graduate") }))
      .filter((h) => h.terms.length > 0);
    expect(hits).toEqual([]);
  });

  it("연속 체크인은 이어 가는 달 수만 말한다", () => {
    expect(t("graduate.community.streak.months", { count: 3 })).toBe(
      "체크인 3개월째 이어 가는 중",
    );
  });
});

describe("메일 템플릿 (templates-community)", () => {
  const link = (p: string) => `https://itda.example.test${p}`;
  const payloads: Record<string, Record<string, unknown>> = {
    study_join_requested: { group_id: "g1", group_name: "아침 NCS" },
    study_join_approved: { group_id: "g1", group_name: "아침 NCS" },
    study_group_dormant: { group_id: "g1", group_name: "아침 NCS", weeks: 4 },
    cheer_message: {
      occasion: "completion",
      program_title: "가상 캠프",
      counselor_name: "가상",
      message: "수료 축하해요.",
    },
  };

  it("DB가 예약하는 알림 type과 템플릿이 같다 (연속 기록 끊김 알림은 없다)", () => {
    const enqueued = [
      ...MIGRATION.matchAll(/enqueue_notification\(\s*[\w.]+,\s*'([a-z_]+)'/g),
    ].map((m) => m[1]);
    expect([...new Set(enqueued)].sort()).toEqual(
      Object.keys(EXT_COMMUNITY_TEMPLATES).sort(),
    );
    expect(
      Object.keys(EXT_COMMUNITY_TEMPLATES).some((k) => /streak|rank/.test(k)),
    ).toBe(false);
  });

  it("값이 있든 없든 자리표시자 없이 그려지고, 금지어·비교 문구가 없다", () => {
    for (const [type, tpl] of Object.entries(EXT_COMMUNITY_TEMPLATES)) {
      for (const payload of [payloads[type] ?? {}, {}]) {
        const { subject, lines } = tpl.render(new Vars(payload), link);
        const text = [subject, ...lines].join("\n");
        expect(text, type).not.toMatch(/\{[a-z_]+\}/);
        expect(text, type).not.toContain("undefined");
        expect(findBannedTerms(text, "graduate"), type).toEqual([]);
        for (const w of COMPARISON_TERMS)
          expect(text, `${type}:${w}`).not.toContain(w);
        expect(text, type).toContain("https://itda.example.test/");
      }
    }
  });

  it("응원 메시지 메일에 상담사가 쓴 문장이 들어간다", () => {
    const { subject, lines } = EXT_COMMUNITY_TEMPLATES.cheer_message.render(
      new Vars(payloads.cheer_message),
      link,
    );
    expect(subject).toContain("가상 상담사");
    expect(lines.join("\n")).toContain("수료 축하해요.");
    expect(lines.join("\n")).toContain("/me/progress");
  });
});

describe("마이그레이션 합치기 규칙", () => {
  it("이미 있는 함수를 다시 만들지 않는다 (create or replace 없음)", () => {
    expect(MIGRATION).not.toMatch(/create\s+or\s+replace/i);
    for (const fn of [
      "job_kind",
      "invoke_job_function",
      "submit_checkin",
      "compute_risk",
    ]) {
      expect(MIGRATION).not.toMatch(
        new RegExp(`create\\s+function\\s+public\\.${fn}`),
      );
    }
  });

  it("새 함수는 anon에게 열지 않는다", () => {
    expect(MIGRATION).not.toMatch(/to\s+anon/i);
    expect(MIGRATION).toMatch(/from public, anon, authenticated;/);
  });
});
