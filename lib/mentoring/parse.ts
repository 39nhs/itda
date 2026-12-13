/**
 * 멘토링 RPC 결과(JSON) → 화면용 값. 모양이 다르면 안전한 기본값으로 바꾼다.
 * RPC 정의: supabase/migrations/20261218004000_ext_mentoring.sql
 */
import {
  MENTOR_INDUSTRIES,
  MENTOR_REGIONS,
  MENTOR_STATUSES,
  MENTOR_TOPICS,
  REPORT_REASONS,
  REPORT_SOURCES,
  REQUEST_STATES,
  oneOf,
  type MentorIndustry,
  type MentorRegion,
  type MentorStatus,
  type MentorTopic,
  type ReportReason,
  type ReportSource,
  type RequestState,
} from "./codes";

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;
const num = (v: unknown, d = 0): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};
const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const bool = (v: unknown): boolean => v === true;
const strs = (v: unknown): string[] =>
  arr(v).filter((x): x is string => typeof x === "string");
const topics = (v: unknown): MentorTopic[] =>
  strs(v).filter((x): x is MentorTopic => oneOf(x, MENTOR_TOPICS) !== null);

export type MentorCard = {
  mentorId: string;
  displayName: string;
  job: string | null;
  industry: MentorIndustry | null;
  years: number | null;
  dept: string | null;
  region: MentorRegion | null;
  topics: MentorTopic[];
  company: string | null;
  intro: string | null;
  monthlyLimit: number;
  remaining: number;
  available: boolean;
};

export function parseMentorCard(v: unknown): MentorCard {
  const o = obj(v);
  return {
    mentorId: String(o.mentor_id ?? ""),
    displayName: str(o.display_name) ?? "",
    job: str(o.job),
    industry: oneOf(o.industry, MENTOR_INDUSTRIES),
    years: typeof o.years === "number" ? o.years : null,
    dept: str(o.dept),
    region: oneOf(o.region, MENTOR_REGIONS),
    topics: topics(o.topics),
    company: str(o.company),
    intro: str(o.intro),
    monthlyLimit: num(o.monthly_limit),
    remaining: num(o.remaining),
    available: bool(o.available),
  };
}

export type Recommendation = MentorCard & {
  score: number;
  matches: { job: boolean; dept: boolean; region: boolean };
  hasOpenRequest: boolean;
};

export function parseRecommendations(v: unknown): Recommendation[] {
  return arr(v).map((x) => {
    const o = obj(x);
    const m = obj(o.matches);
    return {
      ...parseMentorCard(o),
      score: num(o.score),
      matches: { job: bool(m.job), dept: bool(m.dept), region: bool(m.region) },
      hasOpenRequest: bool(o.has_open_request),
    };
  });
}

export type MentoringLimits = {
  maxActive: number;
  requestDays: number;
  monthlyLimitMax: number;
  slotCount: number;
  sessionMinutes: number;
  slotLeadHours: number;
  slotWindowDays: number;
};

export type MyMentorProfile = {
  status: MentorStatus;
  source: "employment" | "invited";
  job: string | null;
  industry: MentorIndustry | null;
  years: number | null;
  dept: string | null;
  region: MentorRegion | null;
  topics: MentorTopic[];
  monthlyLimit: number;
  companyName: string | null;
  companyPublic: boolean;
  intro: string | null;
  accepting: boolean;
  reviewNote: string | null;
  displayName: string | null;
};

export type MentoringStatus =
  | { enabled: false }
  | {
      enabled: true;
      eligibility: "employment" | "invited" | "registered" | null;
      employment: { company: string; jobTitle: string | null } | null;
      mentor: MyMentorProfile | null;
      monthUsed: number;
      activeRequests: number;
      dept: string | null;
      limits: MentoringLimits;
    };

export function parseMentoringStatus(v: unknown): MentoringStatus {
  const o = obj(v);
  if (o.enabled !== true) return { enabled: false };
  const l = obj(o.limits);
  const e = o.employment ? obj(o.employment) : null;
  const m = o.mentor ? obj(o.mentor) : null;
  return {
    enabled: true,
    eligibility: oneOf(o.eligibility, [
      "employment",
      "invited",
      "registered",
    ] as const),
    employment: e
      ? { company: str(e.company) ?? "", jobTitle: str(e.job_title) }
      : null,
    mentor: m
      ? {
          status: oneOf(m.status, MENTOR_STATUSES) ?? "pending",
          source:
            oneOf(m.source, ["employment", "invited"] as const) ?? "employment",
          job: str(m.job),
          industry: oneOf(m.industry, MENTOR_INDUSTRIES),
          years: typeof m.years === "number" ? m.years : null,
          dept: str(m.dept),
          region: oneOf(m.region, MENTOR_REGIONS),
          topics: topics(m.topics),
          monthlyLimit: num(m.monthly_limit, 2),
          companyName: str(m.company_name),
          companyPublic: bool(m.company_public),
          intro: str(m.intro),
          accepting: bool(m.accepting),
          reviewNote: str(m.review_note),
          displayName: str(m.display_name),
        }
      : null,
    monthUsed: num(o.month_used),
    activeRequests: num(o.active_requests),
    dept: str(o.dept),
    limits: {
      maxActive: num(l.max_active, 2),
      requestDays: num(l.request_days, 7),
      monthlyLimitMax: num(l.monthly_limit_max, 10),
      slotCount: num(l.slot_count, 3),
      sessionMinutes: num(l.session_minutes, 30),
      slotLeadHours: num(l.slot_lead_hours, 24),
      slotWindowDays: num(l.slot_window_days, 30),
    },
  };
}

export type BlockedReason =
  "self" | "already_requested" | "paused" | "mentor_full" | "request_limit";

export type MentorProfileView = {
  mentor: MentorCard;
  openRequestId: string | null;
  canRequest: boolean;
  blockedReason: BlockedReason | null;
  activeRequests: number;
  maxActive: number;
};

export function parseMentorProfile(v: unknown): MentorProfileView {
  const o = obj(v);
  const open = o.open_request ? obj(o.open_request) : null;
  return {
    mentor: parseMentorCard(o.mentor),
    openRequestId: open ? str(open.id) : null,
    canRequest: bool(o.can_request),
    blockedReason: oneOf(o.blocked_reason, [
      "self",
      "already_requested",
      "paused",
      "mentor_full",
      "request_limit",
    ] as const),
    activeRequests: num(o.active_requests),
    maxActive: num(o.max_active, 2),
  };
}

export type RequestView = {
  id: string;
  role: "mentor" | "mentee";
  state: RequestState;
  topic: MentorTopic | null;
  questions: string[];
  createdAt: string;
  expiresAt: string;
  slots: string[];
  scheduledAt: string | null;
  endsAt: string | null;
  videoUrl: string | null;
  myReviewed: boolean;
  canReview: boolean;
  reported: boolean;
  mentor: MentorCard | null;
  mentee: {
    displayName: string;
    dept: string | null;
    desiredJobs: string[];
  } | null;
};

export function parseRequestView(v: unknown): RequestView {
  const o = obj(v);
  const me = o.mentee ? obj(o.mentee) : null;
  return {
    id: String(o.id ?? ""),
    role: o.role === "mentor" ? "mentor" : "mentee",
    state: oneOf(o.state, REQUEST_STATES) ?? "pending",
    topic: oneOf(o.topic, MENTOR_TOPICS),
    questions: strs(o.questions),
    createdAt: String(o.created_at ?? ""),
    expiresAt: String(o.expires_at ?? ""),
    slots: strs(o.slots),
    scheduledAt: str(o.scheduled_at),
    endsAt: str(o.ends_at),
    videoUrl: str(o.video_url),
    myReviewed: bool(o.my_reviewed),
    canReview: bool(o.can_review),
    reported: bool(o.reported),
    mentor: o.mentor ? parseMentorCard(o.mentor) : null,
    mentee: me
      ? {
          displayName: str(me.display_name) ?? "",
          dept: str(me.dept),
          desiredJobs: strs(me.desired_jobs),
        }
      : null,
  };
}

export function parseMyRequests(v: unknown): {
  asMentee: RequestView[];
  asMentor: RequestView[];
} {
  const o = obj(v);
  return {
    asMentee: arr(o.as_mentee).map(parseRequestView),
    asMentor: arr(o.as_mentor).map(parseRequestView),
  };
}

export type Certificate = {
  mentor: {
    name: string | null;
    dept: string | null;
    job: string | null;
    industry: MentorIndustry | null;
    years: number | null;
    company: string | null;
  };
  year: number;
  quarter: number;
  periodStart: string;
  periodEnd: string;
  sessions: { date: string; topic: MentorTopic | null; minutes: number }[];
  count: number;
  totalMinutes: number;
  certificateNo: string;
  issuedAt: string;
};

export function parseCertificate(v: unknown): Certificate {
  const o = obj(v);
  const m = obj(o.mentor);
  return {
    mentor: {
      name: str(m.name),
      dept: str(m.dept),
      job: str(m.job),
      industry: oneOf(m.industry, MENTOR_INDUSTRIES),
      years: typeof m.years === "number" ? m.years : null,
      company: str(m.company),
    },
    year: num(o.year),
    quarter: num(o.quarter),
    periodStart: String(o.period_start ?? ""),
    periodEnd: String(o.period_end ?? ""),
    sessions: arr(o.sessions).map((x) => {
      const s = obj(x);
      return {
        date: String(s.date ?? ""),
        topic: oneOf(s.topic, MENTOR_TOPICS),
        minutes: num(s.minutes),
      };
    }),
    count: num(o.count),
    totalMinutes: num(o.total_minutes),
    certificateNo: String(o.certificate_no ?? ""),
    issuedAt: String(o.issued_at ?? ""),
  };
}

// ───────── 상담사·관리자 ─────────

export type StaffPendingMentor = {
  mentorId: string;
  name: string | null;
  studentNo: string | null;
  dept: string | null;
  source: "employment" | "invited";
  job: string | null;
  industry: MentorIndustry | null;
  years: number | null;
  companyName: string | null;
  submittedAt: string | null;
  employment: {
    company: string;
    jobTitle: string | null;
    verifiedAt: string;
  } | null;
};

export type StaffMentorRow = {
  mentorId: string;
  name: string | null;
  status: MentorStatus;
  source: "employment" | "invited";
  dept: string | null;
  job: string | null;
  accepting: boolean;
  monthlyLimit: number;
  monthUsed: number;
};

export type StaffReport = {
  id: string;
  source: ReportSource;
  reason: ReportReason;
  detail: string | null;
  status: "open" | "resolved";
  resolution: "dismissed" | "mentor_suspended" | null;
  resolutionNote: string | null;
  createdAt: string;
  reporterRole: "mentor" | "mentee";
  mentorId: string;
  mentorName: string | null;
  menteeName: string | null;
  requestState: RequestState | null;
  topic: MentorTopic | null;
  mentorStatus: MentorStatus | null;
};

export type ReviewAgg = { count: number; avg: (number | null)[] };

export type StaffOverview = {
  enabled: boolean;
  isAdmin: boolean;
  pending: StaffPendingMentor[];
  mentors: StaffMentorRow[];
  counts: Partial<Record<MentorStatus, number>>;
  reports: StaffReport[] | null;
  stats: {
    requests: Partial<Record<RequestState, number>>;
    requestsThisMonth: number;
    menteeReviews: ReviewAgg;
    mentorReviews: ReviewAgg;
    comments: { side: "mentee" | "mentor"; comment: string; at: string }[];
  } | null;
  videoLinkTemplate: string | null;
};

function reviewAgg(v: unknown): ReviewAgg {
  const o = obj(v);
  return {
    count: num(o.count),
    avg: arr(o.avg).map(numOrNull),
  };
}

export function parseStaffOverview(v: unknown): StaffOverview {
  const o = obj(v);
  const counts: Partial<Record<MentorStatus, number>> = {};
  for (const [k, n] of Object.entries(obj(o.counts))) {
    const s = oneOf(k, MENTOR_STATUSES);
    if (s) counts[s] = num(n);
  }
  const s = o.stats ? obj(o.stats) : null;
  const reqs: Partial<Record<RequestState, number>> = {};
  if (s)
    for (const [k, n] of Object.entries(obj(s.requests))) {
      const st = oneOf(k, REQUEST_STATES);
      if (st) reqs[st] = num(n);
    }
  return {
    enabled: bool(o.enabled),
    isAdmin: bool(o.is_admin),
    pending: arr(o.pending).map((x) => {
      const p = obj(x);
      const e = p.employment ? obj(p.employment) : null;
      return {
        mentorId: String(p.mentor_id ?? ""),
        name: str(p.name),
        studentNo: str(p.student_no),
        dept: str(p.dept),
        source: p.source === "invited" ? "invited" : "employment",
        job: str(p.job),
        industry: oneOf(p.industry, MENTOR_INDUSTRIES),
        years: typeof p.years === "number" ? p.years : null,
        companyName: str(p.company_name),
        submittedAt: str(p.submitted_at),
        employment: e
          ? {
              company: str(e.company) ?? "",
              jobTitle: str(e.job_title),
              verifiedAt: String(e.verified_at ?? ""),
            }
          : null,
      };
    }),
    mentors: arr(o.mentors).map((x) => {
      const m = obj(x);
      return {
        mentorId: String(m.mentor_id ?? ""),
        name: str(m.name),
        status: oneOf(m.status, MENTOR_STATUSES) ?? "pending",
        source: m.source === "invited" ? "invited" : "employment",
        dept: str(m.dept),
        job: str(m.job),
        accepting: bool(m.accepting),
        monthlyLimit: num(m.monthly_limit),
        monthUsed: num(m.month_used),
      };
    }),
    counts,
    reports: Array.isArray(o.reports)
      ? o.reports.map((x) => {
          const p = obj(x);
          return {
            id: String(p.id ?? ""),
            source: oneOf(p.source, REPORT_SOURCES) ?? "conversation",
            reason: oneOf(p.reason, REPORT_REASONS) ?? "other",
            detail: str(p.detail),
            status: p.status === "resolved" ? "resolved" : "open",
            resolution: oneOf(p.resolution, [
              "dismissed",
              "mentor_suspended",
            ] as const),
            resolutionNote: str(p.resolution_note),
            createdAt: String(p.created_at ?? ""),
            reporterRole: p.reporter_role === "mentor" ? "mentor" : "mentee",
            mentorId: String(p.mentor_id ?? ""),
            mentorName: str(p.mentor_name),
            menteeName: str(p.mentee_name),
            requestState: oneOf(p.request_state, REQUEST_STATES),
            topic: oneOf(p.topic, MENTOR_TOPICS),
            mentorStatus: oneOf(p.mentor_status, MENTOR_STATUSES),
          } satisfies StaffReport;
        })
      : null,
    stats: s
      ? {
          requests: reqs,
          requestsThisMonth: num(s.requests_this_month),
          menteeReviews: reviewAgg(s.mentee_reviews),
          mentorReviews: reviewAgg(s.mentor_reviews),
          comments: arr(s.comments).map((x) => {
            const c = obj(x);
            return {
              side: c.side === "mentor" ? "mentor" : "mentee",
              comment: String(c.comment ?? ""),
              at: String(c.at ?? ""),
            };
          }),
        }
      : null,
    videoLinkTemplate:
      typeof o.video_link_template === "string" ? o.video_link_template : null,
  };
}
