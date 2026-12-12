/**
 * 3분 체크인 화면 흐름 (설계서 "3분 체크인 문항"). 화면 상태와 RPC 인자(answers)를 만드는 순수 함수.
 *
 * - 첫 회: 0 프로필 확인 → 1 상태 → 2 하고 싶은 일 → 3 단계 → 4 필요한 도움 → 5 마음 상태(+ 하고 싶은 말)
 * - 매월: "지난번과 달라진 게 있나요?"에서 바뀐 항목만 고르고, 고른 문항과 5 마음 상태만 다시 묻는다.
 *   submit_checkin은 빠진 문항을 직전 체크인 답으로 이어 쓴다(메모는 이어 쓰지 않음).
 * - "취업했어요"를 고르면 2~4번은 건너뛴다(제출 뒤 취업 소식 알리기 화면으로 가므로. 임의).
 * - 하고 싶은 말은 마음 상태와 같은 화면에 둔다. 임시 저장의 step 값이 0~5만 받기 때문이다(validate_checkin_answers).
 *
 * answers 모양은 supabase/migrations/20261215003000_graduate_backend.sql의 validate_checkin_answers 주석과 같다.
 */
import {
  CHECKIN_NEED,
  CHECKIN_STAGE,
  CHECKIN_STATUS,
  CONTACT_CHANNEL_PREF,
  CONTACT_TIME,
  DEGREE,
  DESIRED_EMPLOYMENT_TYPE,
  DESIRED_REGION,
  JOB_CATEGORY,
  MAX_DESIRED_JOBS,
  MEMO_MAX_LENGTH,
} from "@/lib/codes";
import type { MessageKey } from "@/lib/i18n";

export type Question = "status" | "jobs" | "stage" | "needs";
export type Screen = "profile" | "review" | Question | "mood";

export const QUESTIONS: readonly Question[] = [
  "status",
  "jobs",
  "stage",
  "needs",
];

/** 설계서 문항 번호 (임시 저장의 step 값). 매월 확인 화면은 1번 자리에 둔다. */
export const SCREEN_NUMBER: Record<Screen, number> = {
  profile: 0,
  review: 1,
  status: 1,
  jobs: 2,
  stage: 3,
  needs: 4,
  mood: 5,
};

export type ProfileAnswers = {
  dept: string;
  degree: string;
  grad_date: string;
  phone: string;
  contact_channel: string;
  contact_time: string;
};

export type CheckinAnswers = {
  status: string | null;
  desired_jobs: string[];
  desired_region: string | null;
  desired_employment_type: string | null;
  stage: string | null;
  needs: string[];
  mood: number | null;
  memo: string;
  profile: ProfileAnswers;
};

export type PreviousCheckin = {
  status: string;
  desired_jobs: string[] | null;
  desired_region: string | null;
  desired_employment_type: string | null;
  stage: string | null;
  needs: string[] | null;
  mood: number | null;
};

export type GraduateProfile = {
  dept: string | null;
  degree: string | null;
  grad_date: string | null;
  phone: string | null;
  contact_prefs: Record<string, unknown> | null;
};

/** 각 문항이 다루는 answers 키 */
export const QUESTION_KEYS: Record<
  Question,
  readonly (keyof CheckinAnswers)[]
> = {
  status: ["status"],
  jobs: ["desired_jobs", "desired_region", "desired_employment_type"],
  stage: ["stage"],
  needs: ["needs"],
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;
const strArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** 화면 시작 값: 매월이면 직전 답, 첫 회면 명단 정보로 프로필을 채운다 */
export function initialAnswers(
  graduate: GraduateProfile | null,
  previous: PreviousCheckin | null,
): CheckinAnswers {
  const prefs = graduate?.contact_prefs ?? {};
  const channel = str(prefs.channel);
  const time = str(prefs.available_time);
  return {
    status: previous?.status ?? null,
    desired_jobs: previous?.desired_jobs ?? [],
    desired_region: previous?.desired_region ?? null,
    desired_employment_type: previous?.desired_employment_type ?? null,
    stage: previous?.stage ?? null,
    needs: previous?.needs ?? [],
    mood: null,
    memo: "",
    profile: {
      dept: graduate?.dept ?? "",
      degree: graduate?.degree ?? "",
      grad_date: graduate?.grad_date ?? "",
      phone: graduate?.phone ?? "",
      contact_channel: CONTACT_CHANNEL_PREF.isCode(channel) ? channel : "email",
      contact_time: CONTACT_TIME.isCode(time) ? time : "any",
    },
  };
}

/** 화면 순서 */
export function buildScreens(opts: {
  first: boolean;
  changed: ReadonlySet<Question>;
  /** 지금 답(매월은 바꾸지 않았으면 직전 답)의 상태 코드 */
  status: string | null;
}): Screen[] {
  const employed = opts.status === "employed";
  if (opts.first) {
    return employed
      ? ["profile", "status", "mood"]
      : ["profile", "status", "jobs", "stage", "needs", "mood"];
  }
  const picked = QUESTIONS.filter(
    (q) => opts.changed.has(q) && !(employed && q !== "status"),
  );
  return ["review", ...picked, "mood"];
}

export type ScreenErrors = Partial<Record<string, MessageKey>>;

const PHONE_RE = /^\+?[0-9][0-9 -]{7,18}[0-9]$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 화면 하나의 답 검사. 빈 객체면 통과 */
export function validateScreen(
  screen: Screen,
  a: CheckinAnswers,
): ScreenErrors {
  const e: ScreenErrors = {};
  switch (screen) {
    case "profile": {
      const p = a.profile;
      if (p.dept.trim().length === 0 || p.dept.trim().length > 100)
        e.dept = "graduate.onboarding.checkin.errors.deptRequired";
      if (!DEGREE.isCode(p.degree))
        e.degree = "graduate.onboarding.checkin.errors.degreeRequired";
      if (!DATE_RE.test(p.grad_date) || Number.isNaN(Date.parse(p.grad_date)))
        e.grad_date = "graduate.onboarding.checkin.errors.gradDateRequired";
      const phone = p.phone.trim();
      if (phone !== "" && !PHONE_RE.test(phone))
        e.phone = "graduate.onboarding.checkin.errors.phoneInvalid";
      else if (phone === "" && p.contact_channel === "phone")
        e.phone = "graduate.onboarding.checkin.errors.phoneRequired";
      if (!CONTACT_CHANNEL_PREF.isCode(p.contact_channel))
        e.contact_channel = "graduate.onboarding.checkin.errors.choose";
      if (!CONTACT_TIME.isCode(p.contact_time))
        e.contact_time = "graduate.onboarding.checkin.errors.choose";
      break;
    }
    case "review":
      break;
    case "status":
      if (!CHECKIN_STATUS.isCode(a.status))
        e.status = "graduate.onboarding.checkin.errors.choose";
      break;
    case "jobs":
      if (
        a.desired_jobs.length > MAX_DESIRED_JOBS ||
        !a.desired_jobs.every((j) => JOB_CATEGORY.isCode(j))
      )
        e.desired_jobs = "graduate.onboarding.checkin.jobs.jobsMax";
      if (!DESIRED_REGION.isCode(a.desired_region))
        e.desired_region = "graduate.onboarding.checkin.errors.choose";
      if (!DESIRED_EMPLOYMENT_TYPE.isCode(a.desired_employment_type))
        e.desired_employment_type = "graduate.onboarding.checkin.errors.choose";
      break;
    case "stage":
      if (!CHECKIN_STAGE.isCode(a.stage))
        e.stage = "graduate.onboarding.checkin.errors.choose";
      break;
    case "needs":
      if (a.needs.length === 0 || !a.needs.every((n) => CHECKIN_NEED.isCode(n)))
        e.needs = "graduate.onboarding.checkin.errors.chooseMany";
      break;
    case "mood":
      if (
        a.mood === null ||
        !Number.isInteger(a.mood) ||
        a.mood < 1 ||
        a.mood > 5
      )
        e.mood = "graduate.onboarding.checkin.errors.moodRequired";
      if (a.memo.length > MEMO_MAX_LENGTH)
        e.memo = "graduate.onboarding.checkin.errors.memoTooLong";
      break;
  }
  return e;
}

/** RPC 오류의 detail(문항 키, profile.* 포함) → 고칠 화면 */
export function screenForAnswerKey(
  detail: string | null | undefined,
): Screen | null {
  if (!detail) return null;
  if (detail === "profile" || detail.startsWith("profile.")) return "profile";
  switch (detail) {
    case "status":
      return "status";
    case "desired_jobs":
    case "desired_region":
    case "desired_employment_type":
      return "jobs";
    case "stage":
      return "stage";
    case "needs":
      return "needs";
    case "mood":
    case "memo":
      return "mood";
    default:
      return null;
  }
}

function profilePayload(p: ProfileAnswers): Record<string, string | null> {
  const phone = p.phone.trim();
  return {
    dept: p.dept.trim() || null,
    degree: DEGREE.isCode(p.degree) ? p.degree : null,
    grad_date: DATE_RE.test(p.grad_date) ? p.grad_date : null,
    phone: phone !== "" && PHONE_RE.test(phone) ? phone : null,
    contact_channel: CONTACT_CHANNEL_PREF.isCode(p.contact_channel)
      ? p.contact_channel
      : null,
    contact_time: CONTACT_TIME.isCode(p.contact_time) ? p.contact_time : null,
  };
}

/** 이번 체크인에서 보낼 문항 (첫 회는 전부, 매월은 바뀐 것만. "취업했어요"면 2~4번 제외) */
export function questionsToSend(opts: {
  first: boolean;
  changed: ReadonlySet<Question>;
  status: string | null;
}): Question[] {
  const employed = opts.status === "employed";
  const base = opts.first
    ? QUESTIONS
    : QUESTIONS.filter((q) => opts.changed.has(q));
  return base.filter((q) => !(employed && q !== "status"));
}

function questionPayload(
  q: Question,
  a: CheckinAnswers,
): Record<string, unknown> {
  switch (q) {
    case "status":
      return { status: a.status };
    case "jobs":
      return {
        desired_jobs: a.desired_jobs,
        desired_region: a.desired_region,
        desired_employment_type: a.desired_employment_type,
      };
    case "stage":
      return { stage: a.stage };
    case "needs":
      return { needs: a.needs };
  }
}

/**
 * 임시 저장(save_checkin_draft) 인자. 지금 화면까지의 답만, 형식이 맞는 값만 넣는다
 * (부분 저장도 서버가 형식을 검사하므로 덜 채운 프로필 칸은 null로).
 */
export function draftPayload(
  a: CheckinAnswers,
  opts: {
    first: boolean;
    changed: ReadonlySet<Question>;
    screen: Screen;
    elapsedSeconds: number;
  },
): Record<string, unknown> {
  const out: Record<string, unknown> = { step: SCREEN_NUMBER[opts.screen] };
  const qs = opts.first
    ? QUESTIONS
    : QUESTIONS.filter((q) => opts.changed.has(q));
  for (const q of qs) {
    const payload = questionPayload(q, a);
    for (const [key, value] of Object.entries(payload)) {
      if (key === "desired_jobs" || key === "needs") out[key] = value;
      else if (key === "status")
        out[key] = CHECKIN_STATUS.isCode(value) ? value : null;
      else if (key === "desired_region")
        out[key] = DESIRED_REGION.isCode(value) ? value : null;
      else if (key === "desired_employment_type")
        out[key] = DESIRED_EMPLOYMENT_TYPE.isCode(value) ? value : null;
      else if (key === "stage")
        out[key] = CHECKIN_STAGE.isCode(value) ? value : null;
    }
  }
  if (Array.isArray(out.desired_jobs))
    out.desired_jobs = (out.desired_jobs as string[])
      .filter((j) => JOB_CATEGORY.isCode(j))
      .slice(0, MAX_DESIRED_JOBS);
  if (Array.isArray(out.needs))
    out.needs = (out.needs as string[]).filter((n) => CHECKIN_NEED.isCode(n));
  if (a.mood !== null && Number.isInteger(a.mood) && a.mood >= 1 && a.mood <= 5)
    out.mood = a.mood;
  if (a.memo.trim() !== "") out.memo = a.memo.slice(0, MEMO_MAX_LENGTH);
  if (opts.first) out.profile = profilePayload(a.profile);
  out.elapsed_seconds = clampElapsed(opts.elapsedSeconds);
  return out;
}

export function clampElapsed(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) return 0;
  return Math.min(Math.round(seconds), 86_399);
}

/** 제출(submit_checkin) 인자 */
export function submitPayload(
  a: CheckinAnswers,
  opts: {
    first: boolean;
    changed: ReadonlySet<Question>;
    elapsedSeconds: number;
  },
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const q of questionsToSend({ ...opts, status: a.status }))
    Object.assign(out, questionPayload(q, a));
  out.mood = a.mood;
  out.memo =
    a.memo.trim() === "" ? null : a.memo.trim().slice(0, MEMO_MAX_LENGTH);
  if (opts.first) out.profile = profilePayload(a.profile);
  out.elapsed_seconds = clampElapsed(opts.elapsedSeconds);
  return out;
}

/**
 * 임시 저장에서 이어 하기. 저장된 답을 시작 값 위에 얹고, 매월이면 저장된 문항을 "바뀐 문항"으로 되살린다.
 * 돌아갈 화면은 저장된 step 번호의 화면(없으면 처음).
 */
export function resumeFromDraft(
  base: CheckinAnswers,
  draft: Record<string, unknown> | null | undefined,
  opts: { first: boolean; previousStatus: string | null },
): {
  answers: CheckinAnswers;
  changed: Set<Question>;
  screenIndex: number;
  resumed: boolean;
  elapsedSeconds: number;
} {
  const changed = new Set<Question>();
  if (!draft || typeof draft !== "object" || Object.keys(draft).length === 0) {
    return {
      answers: base,
      changed,
      screenIndex: 0,
      resumed: false,
      elapsedSeconds: 0,
    };
  }
  const a: CheckinAnswers = { ...base, profile: { ...base.profile } };
  if ("status" in draft) {
    a.status = strOrNull(draft.status) ?? a.status;
    changed.add("status");
  }
  if (
    "desired_jobs" in draft ||
    "desired_region" in draft ||
    "desired_employment_type" in draft
  ) {
    if ("desired_jobs" in draft) a.desired_jobs = strArray(draft.desired_jobs);
    if ("desired_region" in draft)
      a.desired_region = strOrNull(draft.desired_region);
    if ("desired_employment_type" in draft)
      a.desired_employment_type = strOrNull(draft.desired_employment_type);
    changed.add("jobs");
  }
  if ("stage" in draft) {
    a.stage = strOrNull(draft.stage);
    changed.add("stage");
  }
  if ("needs" in draft) {
    a.needs = strArray(draft.needs);
    changed.add("needs");
  }
  if (typeof draft.mood === "number") a.mood = draft.mood;
  if (typeof draft.memo === "string") a.memo = draft.memo;
  if (draft.profile && typeof draft.profile === "object") {
    const p = draft.profile as Record<string, unknown>;
    for (const key of Object.keys(a.profile) as (keyof ProfileAnswers)[]) {
      const v = strOrNull(p[key]);
      if (v !== null) a.profile[key] = v;
    }
  }
  const status =
    opts.first || changed.has("status") ? a.status : opts.previousStatus;
  const screens = buildScreens({ first: opts.first, changed, status });
  const step = typeof draft.step === "number" ? draft.step : 0;
  let screenIndex = screens.findIndex(
    (s) => s !== "review" && SCREEN_NUMBER[s] === step,
  );
  if (screenIndex < 0) screenIndex = 0;
  const elapsed =
    typeof draft.elapsed_seconds === "number"
      ? clampElapsed(draft.elapsed_seconds)
      : 0;
  return {
    answers: a,
    changed: opts.first ? new Set() : changed,
    screenIndex,
    resumed: true,
    elapsedSeconds: elapsed,
  };
}

/** 매월 확인 화면에 보일 직전 답 (코드 → 설계서 라벨). 값이 없으면 null */
export function previousSummary(
  prev: PreviousCheckin | null,
): Record<Question, string | null> {
  if (!prev) return { status: null, jobs: null, stage: null, needs: null };
  const jobs = (prev.desired_jobs ?? []).map((j) => JOB_CATEGORY.label(j) ?? j);
  const region = prev.desired_region
    ? DESIRED_REGION.label(prev.desired_region)
    : undefined;
  const et = prev.desired_employment_type
    ? DESIRED_EMPLOYMENT_TYPE.label(prev.desired_employment_type)
    : undefined;
  const jobsText = [jobs.join(", "), region, et]
    .filter((v): v is string => !!v)
    .join(" · ");
  const needs = (prev.needs ?? []).map((n) => CHECKIN_NEED.label(n) ?? n);
  return {
    status: CHECKIN_STATUS.label(prev.status) ?? null,
    jobs: jobsText || null,
    stage: prev.stage ? (CHECKIN_STAGE.label(prev.stage) ?? null) : null,
    needs: needs.length > 0 ? needs.join(", ") : null,
  };
}
