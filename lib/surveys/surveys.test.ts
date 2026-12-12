import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hasMessage } from "@/lib/i18n";
import { renderEmail } from "@/lib/notify/templates";
import { notificationHref } from "@/lib/support/notifications";
import { TASK_KIND } from "@/lib/codes";
import {
  FOLLOWUP_HELP,
  FOLLOWUP_INTENTS,
  SURVEY_CHOICES,
  followupExtraQuestion,
  followupState,
  isFollowupRisk,
} from "./codes";
import { surveyErrorMessageKey, SURVEY_ERROR_CODES } from "./errors";
import {
  formatScore,
  parseCheckinExtras,
  parseFollowupSubmit,
  parseMyFollowups,
  parsePublicReviews,
  parseSurveyReport,
  toCell,
} from "./parse";

const migration = readFileSync(
  join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    "20261217002000_surveys_followups.sql",
  ),
  "utf8",
);

describe("사후관리 규칙", () => {
  it("3개월은 필요한 도움, 6개월(마지막)은 멘토 의향, 1개월은 2문항만", () => {
    expect(followupExtraQuestion(1)).toBeNull();
    expect(followupExtraQuestion(3)).toBe("help");
    expect(followupExtraQuestion(6)).toBe("mentor");
    expect(followupExtraQuestion(12, [1, 6, 12])).toBe("mentor");
    expect(followupExtraQuestion(6, [1, 6, 12])).toBe("help");
  });

  it('위험 신호: 만족도 2 이하 또는 "아니오"', () => {
    expect(isFollowupRisk(2, "yes")).toBe(true);
    expect(isFollowupRisk(3, "considering")).toBe(false);
    expect(isFollowupRisk(5, "no")).toBe(true);
    expect(isFollowupRisk(3, "yes", 3)).toBe(true);
  });

  it("상태: 응답함 > 멈춤 > 기간 지남 > 아직 > 응답 가능", () => {
    const row = {
      due_at: "2027-01-10T01:00:00Z",
      closes_at: "2027-02-09T01:00:00Z",
      answered_at: null,
    };
    expect(followupState(row, new Date("2027-01-01T00:00:00Z"))).toBe(
      "upcoming",
    );
    expect(followupState(row, new Date("2027-01-20T00:00:00Z"))).toBe("open");
    expect(followupState(row, new Date("2027-03-01T00:00:00Z"))).toBe("missed");
    expect(
      followupState(
        { ...row, stopped: true },
        new Date("2027-01-20T00:00:00Z"),
      ),
    ).toBe("stopped");
    expect(followupState({ ...row, answered_at: "2027-01-11T00:00:00Z" })).toBe(
      "answered",
    );
  });

  it("코드 목록이 DB check 제약과 같다", () => {
    for (const c of [
      ...SURVEY_CHOICES,
      ...FOLLOWUP_INTENTS,
      ...FOLLOWUP_HELP,
    ]) {
      expect(migration).toContain(`'${c}'`);
    }
    expect(TASK_KIND.label("followup_risk")).toBe("사후관리 확인");
  });
});

describe("문구 키", () => {
  it("선택지·응답 값·오류 코드마다 문구가 있다", () => {
    for (const c of SURVEY_CHOICES)
      expect(hasMessage(`graduate.surveys.choices.${c}`)).toBe(true);
    for (const v of FOLLOWUP_INTENTS) {
      expect(hasMessage(`graduate.surveys.followup.intent.${v}`)).toBe(true);
      expect(hasMessage(`staff.surveys.followups.intent.${v}`)).toBe(true);
    }
    for (const v of FOLLOWUP_HELP) {
      expect(hasMessage(`graduate.surveys.followup.help.${v}`)).toBe(true);
      expect(hasMessage(`staff.surveys.followups.help.${v}`)).toBe(true);
    }
    for (const s of ["upcoming", "open", "answered", "missed", "stopped"])
      expect(hasMessage(`graduate.surveys.followup.state.${s}`)).toBe(true);
    for (const code of SURVEY_ERROR_CODES)
      expect(hasMessage(surveyErrorMessageKey({ message: code }))).toBe(true);
    expect(surveyErrorMessageKey({ message: "boom" })).toBe(
      "graduate.surveys.errors.unknown",
    );
    expect(surveyErrorMessageKey(null)).toBe("graduate.surveys.errors.unknown");
  });
});

describe("RPC 반환값 읽기", () => {
  it("사람 수 칸: 숫자, <5, 나머지는 null", () => {
    expect(toCell(7)).toBe(7);
    expect(toCell("<5")).toBe("<5");
    expect(toCell("12.5")).toBe(12.5);
    expect(toCell(undefined)).toBeNull();
    expect(toCell("x")).toBeNull();
  });

  it("체크인에 붙인 문항은 아는 kind만", () => {
    expect(
      parseCheckinExtras([
        {
          kind: "program_outcome",
          target_id: "a",
          program_title: "가상 교육",
          ended_at: null,
        },
        { kind: "other", target_id: "b" },
        null,
      ]),
    ).toEqual([
      {
        kind: "program_outcome",
        targetId: "a",
        programTitle: "가상 교육",
        endedAt: null,
      },
    ]);
    expect(parseCheckinExtras(null)).toEqual([]);
  });

  it("공개 후기와 사후관리 응답", () => {
    expect(
      parsePublicReviews({
        respondents: 3,
        avg_score: null,
        hidden: true,
        reviews: [
          { comment: "좋았어요", round_title: "1회차" },
          { comment: "" },
        ],
      }),
    ).toEqual({
      respondents: 3,
      avgScore: null,
      hidden: true,
      reviews: [{ comment: "좋았어요", roundTitle: "1회차", endedAt: null }],
    });
    const f = parseMyFollowups({
      enabled: false,
      employment: { id: "e", company: "가상회사", start_date: "2027-01-02" },
      items: [
        {
          id: "f",
          milestone: 3,
          state: "weird",
          extra: "help",
          intent: "no",
          help_needed: "x",
        },
      ],
    });
    expect(f.enabled).toBe(false);
    expect(f.employment).toMatchObject({
      id: "e",
      company: "가상회사",
      jobTitle: null,
    });
    expect(f.items[0]).toMatchObject({
      state: "missed",
      extra: "help",
      intent: "no",
      helpNeeded: null,
    });
    expect(parseMyFollowups({}).employment).toBeNull();
    expect(
      parseFollowupSubmit({
        counselor_will_contact: true,
        next: "mentor_guide",
        closed: true,
      }),
    ).toEqual({
      counselorWillContact: true,
      next: "mentor_guide",
      closed: true,
    });
  });

  it("회차 리포트: 모르는 선택지는 버리고 가린 칸은 그대로", () => {
    const r = parseSurveyReport({
      program: { id: "p", title: "가상 교육", capacity: 10 },
      applied: 12,
      ratio: 1.2,
      completed: "<5",
      choices: [
        { code: "documents", count: "<5" },
        { code: "nope", count: 3 },
      ],
      connect: {
        months: 3,
        participant_rate: 40,
        other_rate: null,
        complete: true,
      },
    });
    expect(r.completed).toBe("<5");
    expect(r.choices).toEqual([{ code: "documents", count: "<5" }]);
    expect(r.connect).toMatchObject({
      months: 3,
      participantRate: 40,
      otherRate: null,
      complete: true,
    });
    expect(formatScore(3.6)).toBe("3.6 / 5");
    expect(formatScore(4)).toBe("4.0 / 5");
    expect(formatScore(null)).toBeNull();
  });
});

describe("알림", () => {
  it("메일 템플릿이 있고 링크가 설문·사후관리 화면으로 간다", () => {
    const s = renderEmail(
      "program_survey",
      {
        program_title: "가상 교육",
        application_id: "00000000-0000-4000-8000-000000000001",
      },
      { appUrl: "https://itda.example.test", recipientName: "가상 졸업생" },
    );
    expect(s.usedDefault).toBe(false);
    expect(s.text).toContain("/surveys/00000000-0000-4000-8000-000000000001");
    const f = renderEmail(
      "followup_due",
      { milestone: 3 },
      { appUrl: "https://itda.example.test" },
    );
    expect(f.subject).toContain("입사 3개월");
    expect(f.text).toContain("/followup");
  });

  it("알림함에서 누르면 설문·사후관리 화면으로 간다", () => {
    expect(
      notificationHref("program_survey", {
        application_id: "00000000-0000-4000-8000-000000000001",
      }),
    ).toBe("/surveys/00000000-0000-4000-8000-000000000001");
    expect(notificationHref("followup_due", {})).toBe("/followup");
  });
});
