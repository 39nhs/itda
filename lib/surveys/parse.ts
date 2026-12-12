/**
 * 프로그램 평가·사후관리 RPC 반환값 → 화면용 타입 (순수 함수). 모르는 값은 안전한 기본값으로 바꾼다.
 * RPC 설명은 supabase/migrations/20261217002000_surveys_followups.sql 각 함수 위 주석.
 */
import type { StatCell } from "@/lib/staff-ops/stats";
import {
  FOLLOWUP_HELP,
  FOLLOWUP_INTENTS,
  isSurveyChoice,
  type FollowupHelp,
  type FollowupIntent,
  type FollowupState,
  type SurveyChoice,
} from "./codes";

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
const str = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** 사람 수·비율 칸: 숫자, "<5", null */
export function toCell(v: unknown): StatCell {
  if (v === "<5") return "<5";
  return num(v);
}

// ───────────── 종료 설문 ─────────────

export type SurveyForm = {
  applicationId: string;
  programId: string;
  programTitle: string;
  endsAt: string | null;
  opensAt: string | null;
  closesAt: string | null;
  open: boolean;
  submittedAt: string | null;
  score: number | null;
  choices: SurveyChoice[];
  comment: string;
  publicConsent: boolean;
};

export function parseSurveyForm(raw: unknown): SurveyForm {
  const d = obj(raw);
  return {
    applicationId: str(d.application_id) ?? "",
    programId: str(d.program_id) ?? "",
    programTitle: str(d.program_title) ?? "",
    endsAt: str(d.ends_at),
    opensAt: str(d.opens_at),
    closesAt: str(d.closes_at),
    open: d.open === true,
    submittedAt: str(d.submitted_at),
    score: num(d.score),
    choices: arr(d.choices).filter(isSurveyChoice),
    comment: str(d.comment) ?? "",
    publicConsent: d.public_consent === true,
  };
}

/** 설문 상태: 아직 열리지 않음 / 응답 가능 / 응답함(기간 안이면 고칠 수 있음) / 마감 */
export function surveyPhase(form: SurveyForm): "notOpen" | "open" | "closed" {
  if (form.open) return "open";
  if (form.opensAt && form.closesAt && Date.now() < Date.parse(form.opensAt))
    return "notOpen";
  return "closed";
}

// ───────────── 체크인에 붙인 문항 ─────────────

export type CheckinExtraQuestion = {
  kind: "program_outcome";
  targetId: string;
  programTitle: string;
  endedAt: string | null;
};

export function parseCheckinExtras(raw: unknown): CheckinExtraQuestion[] {
  return arr(raw)
    .map(obj)
    .filter((q) => q.kind === "program_outcome" && str(q.target_id))
    .map((q) => ({
      kind: "program_outcome" as const,
      targetId: str(q.target_id) as string,
      programTitle: str(q.program_title) ?? "",
      endedAt: str(q.ended_at),
    }));
}

// ───────────── 공개 후기 ─────────────

export type PublicReviews = {
  respondents: number;
  avgScore: number | null;
  hidden: boolean;
  reviews: { comment: string; roundTitle: string; endedAt: string | null }[];
};

export function parsePublicReviews(raw: unknown): PublicReviews {
  const d = obj(raw);
  return {
    respondents: num(d.respondents) ?? 0,
    avgScore: num(d.avg_score),
    hidden: d.hidden === true,
    reviews: arr(d.reviews)
      .map(obj)
      .filter((r) => str(r.comment))
      .map((r) => ({
        comment: str(r.comment) as string,
        roundTitle: str(r.round_title) ?? "",
        endedAt: str(r.ended_at),
      })),
  };
}

// ───────────── 사후관리 ─────────────

export type FollowupItem = {
  id: string;
  milestone: number;
  dueAt: string;
  closesAt: string;
  state: FollowupState;
  /** 2문항 뒤 붙는 문항: 3개월 필요한 도움, 6개월 멘토 의향 */
  extra: "help" | "mentor" | null;
  satisfaction: number | null;
  intent: FollowupIntent | null;
  helpNeeded: FollowupHelp | null;
  mentorInterest: boolean | null;
  answeredAt: string | null;
};

export type MyFollowups = {
  enabled: boolean;
  employment: {
    id: string;
    company: string;
    jobTitle: string | null;
    startDate: string | null;
  } | null;
  items: FollowupItem[];
};

const STATES: readonly FollowupState[] = [
  "upcoming",
  "open",
  "answered",
  "missed",
  "stopped",
];

function oneOf<T extends string>(v: unknown, list: readonly T[]): T | null {
  return typeof v === "string" && (list as readonly string[]).includes(v)
    ? (v as T)
    : null;
}

export function parseMyFollowups(raw: unknown): MyFollowups {
  const d = obj(raw);
  const e = d.employment ? obj(d.employment) : null;
  return {
    enabled: d.enabled !== false,
    employment:
      e && str(e.id)
        ? {
            id: str(e.id) as string,
            company: str(e.company) ?? "",
            jobTitle: str(e.job_title),
            startDate: str(e.start_date),
          }
        : null,
    items: arr(d.items)
      .map(obj)
      .filter((i) => str(i.id) && num(i.milestone) !== null)
      .map((i) => ({
        id: str(i.id) as string,
        milestone: num(i.milestone) as number,
        dueAt: str(i.due_at) ?? "",
        closesAt: str(i.closes_at) ?? "",
        state: oneOf(i.state, STATES) ?? "missed",
        extra: oneOf(i.extra, ["help", "mentor"] as const),
        satisfaction: num(i.satisfaction),
        intent: oneOf(i.intent, FOLLOWUP_INTENTS),
        helpNeeded: oneOf(i.help_needed, FOLLOWUP_HELP),
        mentorInterest:
          typeof i.mentor_interest === "boolean" ? i.mentor_interest : null,
        answeredAt: str(i.answered_at),
      })),
  };
}

export type FollowupSubmitResult = {
  counselorWillContact: boolean;
  next: "job_change_counsel" | "mentor_guide" | null;
  closed: boolean;
};

export function parseFollowupSubmit(raw: unknown): FollowupSubmitResult {
  const d = obj(raw);
  return {
    counselorWillContact: d.counselor_will_contact === true,
    next: oneOf(d.next, ["job_change_counsel", "mentor_guide"] as const),
    closed: d.closed === true,
  };
}

// ───────────── 상담사: 회차 리포트 ─────────────

export type SurveyReportRow = {
  programId: string;
  title: string;
  type: string;
  selectionType: string;
  endsAt: string | null;
  applied: number;
  completed: StatCell;
  respondents: StatCell;
  avgScore: number | null;
  satisfactionHidden: boolean;
  connectComplete: boolean;
};

export function parseSurveyReportList(raw: unknown): SurveyReportRow[] {
  return arr(raw)
    .map(obj)
    .filter((r) => str(r.program_id))
    .map((r) => ({
      programId: str(r.program_id) as string,
      title: str(r.title) ?? "",
      type: str(r.type) ?? "",
      selectionType: str(r.selection_type) ?? "",
      endsAt: str(r.ends_at),
      applied: num(r.applied) ?? 0,
      completed: toCell(r.completed),
      respondents: toCell(r.respondents),
      avgScore: num(r.avg_score),
      satisfactionHidden: r.satisfaction_hidden === true,
      connectComplete: r.connect_complete === true,
    }));
}

export type SurveyReport = {
  program: {
    id: string;
    title: string;
    type: string;
    selectionType: string;
    capacity: number;
    startsAt: string | null;
    endsAt: string | null;
  };
  applied: number;
  ratio: number;
  seats: StatCell;
  completed: StatCell;
  noShow: StatCell;
  attendanceRate: StatCell;
  completionRate: StatCell;
  respondents: StatCell;
  responseRate: StatCell;
  satisfactionHidden: boolean;
  avgScore: number | null;
  choices: { code: SurveyChoice; count: StatCell }[];
  comments: { comment: string; score: number | null }[];
  connect: {
    months: number;
    windowStart: string | null;
    windowEnd: string | null;
    complete: boolean;
    participants: StatCell;
    participantsEmployed: StatCell;
    participantRate: StatCell;
    others: StatCell;
    othersEmployed: StatCell;
    otherRate: StatCell;
  };
  outcome: {
    answered: StatCell;
    documentsRate: StatCell;
    interviewRate: StatCell;
    employedRate: StatCell;
  };
  generatedAt: string | null;
};

export function parseSurveyReport(raw: unknown): SurveyReport {
  const d = obj(raw);
  const p = obj(d.program);
  const c = obj(d.connect);
  const o = obj(d.outcome);
  return {
    program: {
      id: str(p.id) ?? "",
      title: str(p.title) ?? "",
      type: str(p.type) ?? "",
      selectionType: str(p.selection_type) ?? "",
      capacity: num(p.capacity) ?? 0,
      startsAt: str(p.starts_at),
      endsAt: str(p.ends_at),
    },
    applied: num(d.applied) ?? 0,
    ratio: num(d.ratio) ?? 0,
    seats: toCell(d.seats),
    completed: toCell(d.completed),
    noShow: toCell(d.no_show),
    attendanceRate: toCell(d.attendance_rate),
    completionRate: toCell(d.completion_rate),
    respondents: toCell(d.respondents),
    responseRate: toCell(d.response_rate),
    satisfactionHidden: d.satisfaction_hidden === true,
    avgScore: num(d.avg_score),
    choices: arr(d.choices)
      .map(obj)
      .filter((x) => isSurveyChoice(x.code))
      .map((x) => ({ code: x.code as SurveyChoice, count: toCell(x.count) })),
    comments: arr(d.comments)
      .map(obj)
      .filter((x) => str(x.comment))
      .map((x) => ({ comment: str(x.comment) as string, score: num(x.score) })),
    connect: {
      months: num(c.months) ?? 3,
      windowStart: str(c.window_start),
      windowEnd: str(c.window_end),
      complete: c.complete === true,
      participants: toCell(c.participants),
      participantsEmployed: toCell(c.participants_employed),
      participantRate: toCell(c.participant_rate),
      others: toCell(c.others),
      othersEmployed: toCell(c.others_employed),
      otherRate: toCell(c.other_rate),
    },
    outcome: {
      answered: toCell(o.answered),
      documentsRate: toCell(o.documents_rate),
      interviewRate: toCell(o.interview_rate),
      employedRate: toCell(o.employed_rate),
    },
    generatedAt: str(d.generated_at),
  };
}

// ───────────── 상담사: 사후관리 응답·유지율 ─────────────

export type StaffFollowupRow = {
  followupId: string;
  graduateId: string;
  graduateName: string | null;
  company: string;
  milestone: number;
  answeredAt: string | null;
  satisfaction: number | null;
  intent: FollowupIntent | null;
  helpNeeded: FollowupHelp | null;
  mentorInterest: boolean | null;
  risk: boolean;
  taskDone: boolean;
};

export function parseStaffFollowups(raw: unknown): StaffFollowupRow[] {
  return arr(raw)
    .map(obj)
    .filter((r) => str(r.followup_id) && str(r.graduate_id))
    .map((r) => ({
      followupId: str(r.followup_id) as string,
      graduateId: str(r.graduate_id) as string,
      graduateName: str(r.graduate_name),
      company: str(r.company) ?? "",
      milestone: num(r.milestone) ?? 0,
      answeredAt: str(r.answered_at),
      satisfaction: num(r.satisfaction),
      intent: oneOf(r.intent, FOLLOWUP_INTENTS),
      helpNeeded: oneOf(r.help_needed, FOLLOWUP_HELP),
      mentorInterest:
        typeof r.mentor_interest === "boolean" ? r.mentor_interest : null,
      risk: r.risk === true,
      taskDone: r.task_done === true,
    }));
}

export type Retention = {
  months: number;
  cohort: StatCell;
  retained: StatCell;
  rate: StatCell;
  confirmedByFollowup: StatCell;
  milestones: {
    milestone: number;
    due: StatCell;
    answered: StatCell;
    responseRate: StatCell;
    risk: StatCell;
  }[];
};

export function parseRetention(raw: unknown): Retention {
  const d = obj(raw);
  return {
    months: num(d.months) ?? 6,
    cohort: toCell(d.cohort),
    retained: toCell(d.retained),
    rate: toCell(d.rate),
    confirmedByFollowup: toCell(d.confirmed_by_followup),
    milestones: arr(d.milestones)
      .map(obj)
      .filter((m) => num(m.milestone) !== null)
      .map((m) => ({
        milestone: num(m.milestone) as number,
        due: toCell(m.due),
        answered: toCell(m.answered),
        responseRate: toCell(m.response_rate),
        risk: toCell(m.risk),
      })),
  };
}

/** 만족도 평균 표시 "4.2 / 5" */
export function formatScore(v: number | null): string | null {
  return v === null
    ? null
    : `${v.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} / 5`;
}
