import { describe, expect, it } from "vitest";
import {
  contactPrefsDone,
  mergeContactPrefs,
  needsSignup,
  resolveSignupRoute,
  signupProgress,
  type OnboardingSnapshot,
} from "@/lib/onboarding/signup-steps";
import {
  buildScreens,
  draftPayload,
  initialAnswers,
  previousSummary,
  questionsToSend,
  resumeFromDraft,
  screenForAnswerKey,
  submitPayload,
  validateScreen,
  type CheckinAnswers,
  type PreviousCheckin,
  type Question,
} from "@/lib/onboarding/checkin-flow";
import {
  isCheckinDue,
  pickHomeRecommendations,
  prioritizeInterviewCounseling,
  pwaPlatform,
  shouldShowPwaHint,
  summarizeApplications,
  upcomingOpenings,
} from "@/lib/onboarding/home";

const grad = (
  over: Partial<NonNullable<OnboardingSnapshot["graduate"]>> = {},
) => ({
  consent_at: "2026-12-01T00:00:00Z",
  contact_prefs: { channel: "email", frequency: "monthly", quiet_hours: null },
  ...over,
});

describe("가입 단계 판단", () => {
  it("로그인 전에는 본인 확인부터", () => {
    expect(
      resolveSignupRoute({
        signedIn: false,
        role: null,
        graduate: null,
        hasCheckin: false,
      }),
    ).toEqual({
      kind: "step",
      step: "identity",
    });
  });

  it("로그인했지만 졸업생 정보가 없으면 본인 확인만 다시", () => {
    expect(
      resolveSignupRoute({
        signedIn: true,
        role: "graduate",
        graduate: null,
        hasCheckin: false,
      }),
    ).toEqual({
      kind: "step",
      step: "identity",
    });
  });

  it("동의 → 연락 선호 → 체크인 순서", () => {
    expect(
      resolveSignupRoute({
        signedIn: true,
        role: "graduate",
        graduate: grad({ consent_at: null }),
        hasCheckin: false,
      }),
    ).toEqual({ kind: "step", step: "consent" });
    expect(
      resolveSignupRoute({
        signedIn: true,
        role: "graduate",
        graduate: grad({
          contact_prefs: { channel: "email", frequency: "monthly" },
        }),
        hasCheckin: false,
      }),
    ).toEqual({ kind: "step", step: "contact" });
    expect(
      resolveSignupRoute({
        signedIn: true,
        role: "graduate",
        graduate: grad(),
        hasCheckin: false,
      }),
    ).toEqual({
      kind: "redirect",
      to: "/checkin",
    });
  });

  it("체크인까지 마쳤으면 홈, 상담사는 대시보드", () => {
    expect(
      resolveSignupRoute({
        signedIn: true,
        role: "graduate",
        graduate: grad(),
        hasCheckin: true,
      }),
    ).toEqual({
      kind: "redirect",
      to: "/home",
    });
    expect(
      resolveSignupRoute({
        signedIn: true,
        role: "counselor",
        graduate: null,
        hasCheckin: false,
      }),
    ).toEqual({
      kind: "redirect",
      to: "/staff/dashboard",
    });
  });

  it("needsSignup: 졸업생 정보나 필수 동의가 없을 때만", () => {
    expect(
      needsSignup({
        signedIn: true,
        role: "graduate",
        graduate: null,
        hasCheckin: false,
      }),
    ).toBe(true);
    expect(
      needsSignup({
        signedIn: true,
        role: "graduate",
        graduate: grad({ consent_at: null }),
        hasCheckin: false,
      }),
    ).toBe(true);
    expect(
      needsSignup({
        signedIn: true,
        role: "graduate",
        graduate: grad(),
        hasCheckin: false,
      }),
    ).toBe(false);
    expect(
      needsSignup({
        signedIn: true,
        role: "admin",
        graduate: null,
        hasCheckin: false,
      }),
    ).toBe(false);
  });

  it("진행 막대는 4칸", () => {
    expect(signupProgress("identity")).toEqual({ current: 1, total: 4 });
    expect(signupProgress("contact")).toEqual({ current: 4, total: 4 });
  });

  it("연락 선호 저장은 다른 키를 지우지 않고, 연락 금지 시간을 끄면 null로 남긴다", () => {
    const merged = mergeContactPrefs(
      { channel: "email", frequency: "monthly", available_time: "evening" },
      { channel: "phone", frequency: "biweekly", quietHours: null },
    );
    expect(merged).toEqual({
      channel: "phone",
      frequency: "biweekly",
      available_time: "evening",
      quiet_hours: null,
    });
    expect(contactPrefsDone(merged)).toBe(true);
    expect(contactPrefsDone({ channel: "email", frequency: "monthly" })).toBe(
      false,
    );
    expect(
      mergeContactPrefs(null, {
        channel: "email",
        frequency: "monthly",
        quietHours: { start: "22:00", end: "08:00" },
      }).quiet_hours,
    ).toEqual({ start: "22:00", end: "08:00", tz: "Asia/Seoul" });
  });
});

const prev: PreviousCheckin = {
  status: "job_seeking",
  desired_jobs: ["marketing"],
  desired_region: "daegu_gyeongbuk",
  desired_employment_type: "full_time",
  stage: "documents",
  needs: ["document_review"],
  mood: 3,
};

function filled(over: Partial<CheckinAnswers> = {}): CheckinAnswers {
  const base = initialAnswers(
    {
      dept: "경영학과",
      degree: "bachelor",
      grad_date: "2026-02-20",
      phone: null,
      contact_prefs: null,
    },
    null,
  );
  return {
    ...base,
    status: "job_seeking",
    desired_jobs: ["it"],
    desired_region: "capital",
    desired_employment_type: "any",
    stage: "exploring",
    needs: ["counseling"],
    mood: 4,
    ...over,
  };
}

describe("체크인 화면 순서", () => {
  it("첫 회는 0~5번 한 화면에 하나씩", () => {
    expect(
      buildScreens({ first: true, changed: new Set(), status: null }),
    ).toEqual(["profile", "status", "jobs", "stage", "needs", "mood"]);
  });

  it("'취업했어요'면 2~4번을 건너뛴다", () => {
    expect(
      buildScreens({ first: true, changed: new Set(), status: "employed" }),
    ).toEqual(["profile", "status", "mood"]);
  });

  it("매월은 확인 화면 → 바뀐 문항만 → 마음 상태", () => {
    expect(
      buildScreens({ first: false, changed: new Set(), status: "job_seeking" }),
    ).toEqual(["review", "mood"]);
    expect(
      buildScreens({
        first: false,
        changed: new Set<Question>(["needs", "status"]),
        status: "job_seeking",
      }),
    ).toEqual(["review", "status", "needs", "mood"]);
  });
});

describe("체크인 답 검사", () => {
  it("빈 답은 화면마다 오류", () => {
    const empty = initialAnswers(null, null);
    expect(validateScreen("status", empty).status).toBe(
      "graduate.onboarding.checkin.errors.choose",
    );
    expect(validateScreen("needs", empty).needs).toBe(
      "graduate.onboarding.checkin.errors.chooseMany",
    );
    expect(validateScreen("mood", empty).mood).toBe(
      "graduate.onboarding.checkin.errors.moodRequired",
    );
    const p = validateScreen("profile", empty);
    expect(p.dept).toBe("graduate.onboarding.checkin.errors.deptRequired");
    expect(p.grad_date).toBe(
      "graduate.onboarding.checkin.errors.gradDateRequired",
    );
  });

  it("희망 직무는 비워도 되지만 3개를 넘으면 안 된다", () => {
    expect(validateScreen("jobs", filled({ desired_jobs: [] }))).toEqual({});
    expect(
      validateScreen(
        "jobs",
        filled({ desired_jobs: ["it", "design", "sales", "media"] }),
      ).desired_jobs,
    ).toBe("graduate.onboarding.checkin.jobs.jobsMax");
  });

  it("전화로 연락받으려면 연락처가 필요하고, 형식은 DB 규칙과 같다", () => {
    const a = filled();
    expect(
      validateScreen("profile", {
        ...a,
        profile: { ...a.profile, contact_channel: "phone" },
      }).phone,
    ).toBe("graduate.onboarding.checkin.errors.phoneRequired");
    expect(
      validateScreen("profile", {
        ...a,
        profile: { ...a.profile, phone: "abc" },
      }).phone,
    ).toBe("graduate.onboarding.checkin.errors.phoneInvalid");
    expect(
      validateScreen("profile", {
        ...a,
        profile: { ...a.profile, phone: "010-1234-5678" },
      }),
    ).toEqual({});
  });

  it("하고 싶은 말은 200자까지", () => {
    expect(
      validateScreen("mood", filled({ memo: "가".repeat(201) })).memo,
    ).toBe("graduate.onboarding.checkin.errors.memoTooLong");
  });

  it("RPC 오류 detail → 고칠 화면", () => {
    expect(screenForAnswerKey("profile.grad_date")).toBe("profile");
    expect(screenForAnswerKey("desired_region")).toBe("jobs");
    expect(screenForAnswerKey("mood")).toBe("mood");
    expect(screenForAnswerKey("answers")).toBeNull();
    expect(screenForAnswerKey(null)).toBeNull();
  });
});

describe("체크인 RPC 인자", () => {
  it("첫 회 제출: 모든 문항 + 프로필, 빈 메모는 null", () => {
    const out = submitPayload(filled(), {
      first: true,
      changed: new Set(),
      elapsedSeconds: 95.4,
    });
    expect(out).toMatchObject({
      status: "job_seeking",
      desired_jobs: ["it"],
      desired_region: "capital",
      desired_employment_type: "any",
      stage: "exploring",
      needs: ["counseling"],
      mood: 4,
      memo: null,
      elapsed_seconds: 95,
      profile: {
        dept: "경영학과",
        degree: "bachelor",
        grad_date: "2026-02-20",
        phone: null,
        contact_channel: "email",
      },
    });
  });

  it("매월 제출: 바뀐 문항과 마음 상태·메모만 (나머지는 서버가 직전 답을 이어 쓴다)", () => {
    const out = submitPayload(filled({ memo: "  잘 지내요 " }), {
      first: false,
      changed: new Set<Question>(["stage"]),
      elapsedSeconds: 30,
    });
    expect(out).toEqual({
      stage: "exploring",
      mood: 4,
      memo: "잘 지내요",
      elapsed_seconds: 30,
    });
  });

  it("'취업했어요'면 2~4번 답을 보내지 않는다", () => {
    expect(
      questionsToSend({ first: true, changed: new Set(), status: "employed" }),
    ).toEqual(["status"]);
    const out = submitPayload(filled({ status: "employed" }), {
      first: true,
      changed: new Set(),
      elapsedSeconds: 1,
    });
    expect(out).not.toHaveProperty("stage");
    expect(out).not.toHaveProperty("needs");
  });

  it("임시 저장: 덜 채운 값은 null로, 화면 번호를 step에 넣는다", () => {
    const a = initialAnswers(null, null);
    const out = draftPayload(
      { ...a, profile: { ...a.profile, phone: "12" } },
      { first: true, changed: new Set(), screen: "status", elapsedSeconds: -3 },
    );
    expect(out.step).toBe(1);
    expect(out.status).toBeNull();
    expect(out.elapsed_seconds).toBe(0);
    expect(out.profile).toMatchObject({
      dept: null,
      degree: null,
      grad_date: null,
      phone: null,
    });
    expect(out).not.toHaveProperty("mood");
  });

  it("임시 저장에서 이어 하기: 첫 회는 저장된 화면으로", () => {
    const base = initialAnswers(null, null);
    const draft = draftPayload(filled({ mood: null }), {
      first: true,
      changed: new Set(),
      screen: "stage",
      elapsedSeconds: 40,
    });
    const r = resumeFromDraft(base, draft, {
      first: true,
      previousStatus: null,
    });
    expect(r.resumed).toBe(true);
    expect(r.screenIndex).toBe(3); // profile, status, jobs, stage
    expect(r.answers.status).toBe("job_seeking");
    expect(r.answers.profile.dept).toBe("경영학과");
    expect(r.elapsedSeconds).toBe(40);
  });

  it("임시 저장에서 이어 하기: 매월은 바꾼 문항을 되살린다", () => {
    const base = initialAnswers(null, prev);
    const changed = new Set<Question>(["needs"]);
    const draft = draftPayload(
      { ...base, needs: ["job_info"] },
      { first: false, changed, screen: "needs", elapsedSeconds: 10 },
    );
    expect(draft).not.toHaveProperty("status");
    const r = resumeFromDraft(base, draft, {
      first: false,
      previousStatus: prev.status,
    });
    expect([...r.changed]).toEqual(["needs"]);
    expect(r.answers.needs).toEqual(["job_info"]);
    expect(r.screenIndex).toBe(1); // review, needs, mood
  });

  it("저장된 답이 없으면 처음부터", () => {
    const base = initialAnswers(null, null);
    expect(
      resumeFromDraft(base, null, { first: true, previousStatus: null }),
    ).toMatchObject({
      resumed: false,
      screenIndex: 0,
    });
  });

  it("매월 확인 화면의 직전 답 요약", () => {
    expect(previousSummary(prev)).toEqual({
      status: "구직 중",
      jobs: "마케팅 · 대구·경북 · 정규직",
      stage: "서류 준비",
      needs: "서류 첨삭",
    });
  });
});

describe("홈 계산", () => {
  const now = new Date("2026-12-13T00:00:00Z");

  it("추천은 home_rank 순으로 3개, 관심 없음은 뺀다", () => {
    const row = (
      id: string,
      home_rank: number | null,
      dismissed_at: string | null = null,
    ) => ({
      item_type: "program",
      item_id: id,
      home_rank,
      reason: null,
      reason_source: "template",
      dismissed_at,
    });
    expect(
      pickHomeRecommendations([
        row("c", 3),
        row("a", 1),
        row("x", null),
        row("d", 2, "2026-12-01"),
        row("b", 2),
        row("e", 4),
      ]).map((r) => r.item_id),
    ).toEqual(["a", "b", "c"]);
  });

  it("다가오는 오픈: 아직 안 열린 것만, 가까운 순, 운영 취소 제외", () => {
    const p = (id: string, opens: string, status = "active") => ({
      id,
      title: id,
      apply_opens_at: opens,
      apply_closes_at: "2027-01-31T00:00:00Z",
      status,
    });
    expect(
      upcomingOpenings(
        [
          p("late", "2026-12-20T01:00:00Z"),
          p("open", "2026-12-01T00:00:00Z"),
          p("soon", "2026-12-14T01:00:00Z"),
          p("x", "2026-12-15T00:00:00Z", "cancelled"),
        ],
        now,
      ).map((r) => r.id),
    ).toEqual(["soon", "late"]);
  });

  it("내 신청 요약: 확정이 필요한 선발은 마감 순, 끝난 신청은 세지 않는다", () => {
    const a = (
      id: string,
      status: string,
      confirm_due_at: string | null = null,
    ) => ({
      id,
      status,
      confirm_due_at,
      waitlist_no: null,
      program_title: id,
    });
    const s = summarizeApplications(
      [
        a("s2", "selected", "2026-12-15T00:00:00Z"),
        a("s1", "selected", "2026-12-14T00:00:00Z"),
        a("expired", "selected", "2026-12-12T00:00:00Z"),
        a("c", "confirmed"),
        a("w", "waitlisted"),
        a("sub", "submitted"),
        a("x", "cancelled"),
        a("r", "rejected"),
      ],
      now,
    );
    expect(s.needsConfirm.map((r) => r.id)).toEqual(["s1", "s2"]);
    expect(s).toMatchObject({
      confirmed: 1,
      waitlisted: 1,
      submitted: 1,
      active: 5,
    });
  });

  it("체크인할 때·면접 중 판단", () => {
    expect(isCheckinDue("2026-12-12T00:00:00Z", now)).toBe(true);
    expect(isCheckinDue("2026-12-14T00:00:00Z", now)).toBe(false);
    expect(isCheckinDue(null, now)).toBe(false);
    expect(prioritizeInterviewCounseling("interviewing", null)).toBe(true);
    expect(prioritizeInterviewCounseling("active", "awaiting_result")).toBe(
      true,
    );
    expect(prioritizeInterviewCounseling("active", "documents")).toBe(false);
  });

  it("홈 화면 추가 안내는 한 번만, 앱으로 열었으면 보이지 않는다", () => {
    expect(shouldShowPwaHint({ stored: null, standalone: false })).toBe(true);
    expect(shouldShowPwaHint({ stored: "dismissed", standalone: false })).toBe(
      false,
    );
    expect(shouldShowPwaHint({ stored: null, standalone: true })).toBe(false);
    expect(pwaPlatform({ hasPrompt: true, userAgent: "iPhone" })).toBe(
      "prompt",
    );
    expect(
      pwaPlatform({
        hasPrompt: false,
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)",
      }),
    ).toBe("ios");
    expect(pwaPlatform({ hasPrompt: false, userAgent: "Firefox" })).toBe(
      "other",
    );
  });
});
