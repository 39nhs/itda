import { describe, expect, it } from "vitest";
import { findBannedTerms, hasMessage } from "@/lib/i18n";
import {
  MENTOR_INDUSTRIES,
  MENTOR_REGIONS,
  MENTOR_STATUSES,
  MENTOR_TOPICS,
  REPORT_REASONS,
  REQUEST_STATES,
} from "@/lib/mentoring/codes";
import { mentoringErrorMessage } from "@/lib/mentoring/errors";
import {
  FIELD_NAMES,
  parseMentorProfileForm,
  parseReportForm,
  parseRequestForm,
  parseReviewForm,
  parseSlotsForm,
} from "@/lib/mentoring/form";
import {
  DEFAULT_WEIGHTS,
  parseWeights,
  recommendMentors,
  scoreMentor,
  type MentorCandidate,
} from "@/lib/mentoring/match";
import {
  parseMentoringStatus,
  parseRecommendations,
  parseStaffOverview,
} from "@/lib/mentoring/parse";
import {
  parseQuarterParams,
  quarterOf,
  recentQuarters,
} from "@/lib/mentoring/quarter";
import {
  fillVideoLinkTemplate,
  isValidVideoLinkTemplate,
  templateVideoLinkProvider,
} from "@/lib/mentoring/video-link";
import { MENTORING_TEMPLATES } from "@/lib/notify/templates-mentoring";
import { Vars } from "@/lib/notify/templates";

function form(entries: [string, string][]) {
  const fd = new FormData();
  for (const [k, v] of entries) fd.append(k, v);
  return fd;
}

describe("매칭 점수 (설계서: 같은 직무 +3, 같은 학과 +2, 같은 지역 +1)", () => {
  const mentee = {
    desiredJobs: ["marketing", "it"],
    dept: "경영학과",
    region: "capital",
  };

  it("세 가지가 모두 같으면 6점, 하나씩 더한다", () => {
    expect(
      scoreMentor(mentee, {
        job: "marketing",
        dept: "경영학과",
        region: "capital",
      }),
    ).toBe(6);
    expect(scoreMentor(mentee, { job: "it", dept: null, region: null })).toBe(
      3,
    );
    expect(
      scoreMentor(mentee, { job: "design", dept: " 경영학과 ", region: null }),
    ).toBe(2);
    expect(
      scoreMentor(mentee, {
        job: "design",
        dept: "다른학과",
        region: "capital",
      }),
    ).toBe(1);
    expect(scoreMentor(mentee, { job: null, dept: null, region: null })).toBe(
      0,
    );
  });

  it("희망 지역 '무관'과 빈 학과는 같은 것으로 보지 않는다", () => {
    expect(
      scoreMentor(
        { desiredJobs: [], dept: "", region: "any" },
        { job: null, dept: "", region: "capital" },
      ),
    ).toBe(0);
  });

  it("이번 달 남은 대화가 없는 멘토는 빼고, 점수 → 남은 대화 → id 순", () => {
    const ms: MentorCandidate[] = [
      {
        id: "c",
        job: "marketing",
        dept: null,
        region: null,
        monthlyLimit: 2,
        monthUsed: 0,
      },
      {
        id: "a",
        job: "marketing",
        dept: null,
        region: null,
        monthlyLimit: 2,
        monthUsed: 0,
      },
      {
        id: "b",
        job: "marketing",
        dept: null,
        region: null,
        monthlyLimit: 3,
        monthUsed: 0,
      },
      {
        id: "d",
        job: "marketing",
        dept: "경영학과",
        region: "capital",
        monthlyLimit: 1,
        monthUsed: 1,
      },
      {
        id: "e",
        job: "design",
        dept: null,
        region: null,
        monthlyLimit: 5,
        monthUsed: 0,
      },
    ];
    const r = recommendMentors(mentee, ms);
    expect(r.map((x) => x.id)).toEqual(["b", "a", "c", "e"]);
    expect(r[0]).toMatchObject({
      score: 3,
      remaining: 3,
      matches: { job: true, dept: false, region: false },
    });
    expect(recommendMentors(mentee, ms, { limit: 2 })).toHaveLength(2);
  });

  it("settings 가중치를 읽고, 모양이 틀리면 기본값", () => {
    expect(parseWeights({ job: 5, dept: 1, region: 0 })).toEqual({
      job: 5,
      dept: 1,
      region: 0,
    });
    expect(parseWeights(null)).toEqual(DEFAULT_WEIGHTS);
    expect(parseWeights({ job: "x" })).toEqual(DEFAULT_WEIGHTS);
  });
});

describe("화상 링크 형식", () => {
  it("https://로 시작하고 {code}가 있어야 링크를 만든다", () => {
    expect(isValidVideoLinkTemplate("https://meet.example.test/{code}")).toBe(
      true,
    );
    expect(isValidVideoLinkTemplate("http://meet.example.test/{code}")).toBe(
      false,
    );
    expect(isValidVideoLinkTemplate("https://meet.example.test/room")).toBe(
      false,
    );
    expect(isValidVideoLinkTemplate("https://meet example/{code}")).toBe(false);
    expect(fillVideoLinkTemplate("", "c", "s")).toBeNull();
    expect(fillVideoLinkTemplate(null, "c", "s")).toBeNull();
    expect(
      fillVideoLinkTemplate(
        " https://m.example.test/{code}?s={session}&k={code} ",
        "abc",
        "sid",
      ),
    ).toBe("https://m.example.test/abc?s=sid&k=abc");
  });

  it("기본 구현은 VideoLinkProvider 모양이다", async () => {
    const p = templateVideoLinkProvider("https://m.example.test/{code}");
    await expect(p.create({ sessionId: "s", code: "x" })).resolves.toBe(
      "https://m.example.test/x",
    );
  });
});

describe("폼 검사", () => {
  const profile: [string, string][] = [
    ["job", "marketing"],
    ["industry", "media"],
    ["years", "2"],
    ["region", "capital"],
    ["topics", "interview"],
    ["topics", "job_intro"],
    ["topics", "job_intro"],
    ["monthly_limit", "3"],
    ["company_name", " 가상회사 "],
    ["company_public", "no"],
    ["intro", ""],
    ["agree_rules", "on"],
  ];

  it("멘토 프로필: 주제는 중복을 빼고 정렬, 약속 동의 필수, 월 한도는 설정 상한까지", () => {
    const r = parseMentorProfileForm(form(profile), 10);
    expect(r).toEqual({
      ok: true,
      data: {
        job: "marketing",
        industry: "media",
        years: 2,
        region: "capital",
        topics: ["interview", "job_intro"],
        monthly_limit: 3,
        company_name: "가상회사",
        company_public: false,
        intro: null,
        agree_rules: true,
      },
    });
    const without = profile.filter(([k]) => k !== "agree_rules");
    expect(parseMentorProfileForm(form(without), 10)).toEqual({
      ok: false,
      field: "agree_rules",
    });
    expect(parseMentorProfileForm(form(profile), 2)).toEqual({
      ok: false,
      field: "monthly_limit",
    });
    const badJob = profile.map(
      ([k, v]) => [k, k === "job" ? "nope" : v] as [string, string],
    );
    expect(parseMentorProfileForm(form(badJob), 10)).toEqual({
      ok: false,
      field: "job",
    });
  });

  it("신청: 주제 + 질문 3개(2~200자)", () => {
    expect(
      parseRequestForm(
        form([
          ["topic", "documents"],
          ["q1", "질문하나"],
          ["q2", "질문둘"],
          ["q3", "질문셋"],
        ]),
      ),
    ).toEqual({
      ok: true,
      data: { topic: "documents", questions: ["질문하나", "질문둘", "질문셋"] },
    });
    expect(
      parseRequestForm(
        form([
          ["topic", "documents"],
          ["q1", "질문"],
          ["q2", "x"],
          ["q3", "질문"],
        ]),
      ),
    ).toEqual({
      ok: false,
      field: "questions",
    });
    expect(parseRequestForm(form([["topic", "x"]]))).toEqual({
      ok: false,
      field: "topic",
    });
  });

  it("시간 제시: 한국 시간 입력 → UTC, 개수·중복·범위", () => {
    const now = new Date("2027-03-01T00:00:00Z"); // 09:00 KST
    const opts = { count: 3, leadHours: 24, windowDays: 30, now };
    const ok = parseSlotsForm(
      form([
        ["slot1", "2027-03-05T10:00"],
        ["slot2", "2027-03-03T19:30"],
        ["slot3", "2027-03-04T09:00"],
      ]),
      opts,
    );
    expect(ok).toEqual({
      ok: true,
      data: [
        "2027-03-03T10:30:00.000Z",
        "2027-03-04T00:00:00.000Z",
        "2027-03-05T01:00:00.000Z",
      ],
    });
    expect(
      parseSlotsForm(
        form([
          ["slot1", "2027-03-05T10:00"],
          ["slot2", "2027-03-05T10:00"],
          ["slot3", "2027-03-04T09:00"],
        ]),
        opts,
      ),
    ).toEqual({ ok: false, field: "slots" });
    expect(
      parseSlotsForm(
        form([
          ["slot1", "2027-03-01T12:00"],
          ["slot2", "2027-03-05T10:00"],
          ["slot3", "2027-03-04T09:00"],
        ]),
        opts,
      ),
    ).toEqual({ ok: false, field: "slot_range" });
    expect(parseSlotsForm(form([["slot1", "2027-03-05T10:00"]]), opts)).toEqual(
      { ok: false, field: "slots" },
    );
  });

  it("후기·신고", () => {
    expect(
      parseReviewForm(
        form([
          ["r1", "5"],
          ["r2", "4"],
          ["r3", "3"],
          ["comment", " 좋았어요 "],
        ]),
      ),
    ).toEqual({
      ok: true,
      data: { ratings: [5, 4, 3], comment: "좋았어요" },
    });
    expect(
      parseReviewForm(
        form([
          ["r1", "5"],
          ["r2", "6"],
          ["r3", "3"],
        ]),
      ),
    ).toEqual({ ok: false, field: "ratings" });
    expect(
      parseReviewForm(
        form([
          ["r1", "5"],
          ["r2", "4"],
          ["r3", "3"],
          ["comment", "가".repeat(101)],
        ]),
      ),
    ).toEqual({ ok: false, field: "comment" });
    expect(
      parseReportForm(
        form([
          ["reason", "money"],
          ["source", "review"],
        ]),
      ),
    ).toEqual({
      ok: true,
      data: { reason: "money", detail: null, source: "review" },
    });
    expect(parseReportForm(form([["reason", "nope"]]))).toEqual({
      ok: false,
      field: "reason",
    });
  });
});

describe("분기", () => {
  it("한국 시간 기준 분기, 최근 분기 목록, 미래 분기 거절", () => {
    expect(quarterOf(new Date("2027-03-31T15:30:00Z"))).toEqual({
      year: 2027,
      quarter: 2,
    }); // 4/1 00:30 KST
    expect(recentQuarters(new Date("2027-02-01T00:00:00Z"), 3)).toEqual([
      { year: 2027, quarter: 1 },
      { year: 2026, quarter: 4 },
      { year: 2026, quarter: 3 },
    ]);
    const now = new Date("2027-05-01T00:00:00Z");
    expect(parseQuarterParams("2027", "2", now)).toEqual({
      year: 2027,
      quarter: 2,
    });
    expect(parseQuarterParams("2027", "3", now)).toBeNull();
    expect(parseQuarterParams("2027", "5", now)).toBeNull();
    expect(parseQuarterParams(undefined, "1", now)).toBeNull();
  });
});

describe("문구", () => {
  it("코드마다 화면 라벨이 있다", () => {
    for (const x of MENTOR_TOPICS)
      expect(hasMessage(`graduate.mentoring.topic.${x}`), x).toBe(true);
    for (const x of MENTOR_INDUSTRIES)
      expect(hasMessage(`graduate.mentoring.industry.${x}`), x).toBe(true);
    for (const x of MENTOR_REGIONS)
      expect(hasMessage(`graduate.mentoring.region.${x}`), x).toBe(true);
    for (const x of MENTOR_STATUSES) {
      expect(hasMessage(`graduate.mentoring.me.status.${x}`), x).toBe(true);
      expect(hasMessage(`graduate.mentoring.me.statusBody.${x}`), x).toBe(true);
      expect(hasMessage(`staff.mentoring.status.${x}`), x).toBe(true);
    }
    for (const x of REQUEST_STATES) {
      expect(hasMessage(`graduate.mentoring.state.${x}`), x).toBe(true);
      expect(hasMessage(`staff.mentoring.state.${x}`), x).toBe(true);
    }
    for (const x of REPORT_REASONS) {
      expect(hasMessage(`graduate.mentoring.report.reasons.${x}`), x).toBe(
        true,
      );
      expect(hasMessage(`staff.mentoring.reports.reason.${x}`), x).toBe(true);
    }
    for (const f of FIELD_NAMES)
      expect(hasMessage(`graduate.mentoring.errors.field.${f}`), f).toBe(true);
  });

  it("RPC 오류 코드 → 문구, invalid_input은 칸 문구", () => {
    expect(mentoringErrorMessage({ message: "request_limit" })).toContain(
      "한도",
    );
    expect(
      mentoringErrorMessage({ message: "invalid_input", details: "questions" }),
    ).toContain("질문 3개");
    expect(mentoringErrorMessage({ message: "weird error" })).toBe(
      mentoringErrorMessage({ message: "unknown" }),
    );
  });
});

describe("메일 템플릿 (lib/notify/templates-mentoring.ts)", () => {
  const link = (p: string) => `https://itda.example.test${p}`;

  it("payload가 비어 있어도 자리표시가 남지 않고, 졸업생 메일에 금지어·연락처가 없다", () => {
    for (const [type, tpl] of Object.entries(MENTORING_TEMPLATES)) {
      for (const payload of [
        {},
        { accepted: true, approved: true, role: "mentor" },
      ]) {
        const out = tpl.render(new Vars(payload), link);
        const text = `${out.subject}\n${out.lines.join("\n")}`;
        expect(text, type).not.toMatch(/\{\w+\}|undefined|null/);
        if (tpl.audience === "graduate")
          expect(findBannedTerms(text, "graduate"), type).toEqual([]);
        expect(text, type).not.toMatch(/@|010-/);
        expect(text, type).toMatch(/https:\/\/itda\.example\.test\//);
      }
    }
  });

  it("일정 메일은 시각(KST)과 화상 링크, 시간 제시 메일은 시간 목록", () => {
    const s = MENTORING_TEMPLATES.mentor_session_scheduled.render(
      new Vars({
        scheduled_at: "2027-03-03T10:30:00Z",
        video_url: "https://m.example.test/abc",
      }),
      link,
    );
    expect(s.lines.join("\n")).toContain("KST");
    expect(s.lines.join("\n")).toContain("https://m.example.test/abc");
    const p = MENTORING_TEMPLATES.mentor_slots_proposed.render(
      new Vars({
        slots: ["2027-03-03T10:30:00Z", "2027-03-04T00:00:00Z", "bad"],
      }),
      link,
    );
    expect(p.lines.filter((l) => l.startsWith("· "))).toHaveLength(2);
  });
});

describe("RPC 결과 읽기", () => {
  it("꺼져 있으면 enabled=false만", () => {
    expect(parseMentoringStatus({ enabled: false })).toEqual({
      enabled: false,
    });
    expect(parseMentoringStatus(null)).toEqual({ enabled: false });
  });

  it("추천 목록과 관리자 집계를 안전하게 읽는다", () => {
    const [r] = parseRecommendations([
      {
        mentor_id: "m1",
        display_name: "가**",
        job: "it",
        topics: ["interview", "bad"],
        remaining: 2,
        score: 4,
        matches: { job: true },
      },
    ]);
    expect(r).toMatchObject({
      mentorId: "m1",
      topics: ["interview"],
      score: 4,
      matches: { job: true, dept: false, region: false },
    });
    const o = parseStaffOverview({
      enabled: true,
      is_admin: true,
      counts: { approved: 2, weird: 1 },
      reports: [],
      stats: {
        requests: { done: 3 },
        mentee_reviews: { count: 1, avg: [4.5, null, "3.00"] },
      },
    });
    expect(o.counts).toEqual({ approved: 2 });
    expect(o.stats?.requests.done).toBe(3);
    expect(o.stats?.menteeReviews.avg).toEqual([4.5, null, 3]);
    expect(parseStaffOverview({ reports: null, stats: null })).toMatchObject({
      reports: null,
      stats: null,
    });
  });
});
