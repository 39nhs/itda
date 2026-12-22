import "server-only";

/**
 * 확장 X6 서류 첨삭 · 모의면접의 DB 읽기.
 *
 * - 요청한 사용자의 세션으로 읽는다 (RLS와 RPC 안의 확인이 권한을 정한다). service role은 쓰지 않는다.
 * - cookies()를 읽으므로 이 함수를 쓰는 컴포넌트는 <Suspense> 안에 둔다 (cacheComponents).
 */
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  normalizeAnswers,
  normalizeResumeContent,
  parseInterviewEval,
  parseInterviewFeedback,
  parseQuestions,
  parseReviewReply,
  parseSnapshot,
  type InterviewEval,
  type InterviewFeedback,
  type InterviewQuestion,
  type InterviewStatus,
  type ResumeContent,
  type ReviewDocType,
  type ReviewReply,
  type ReviewSnapshot,
  type ReviewStatus,
} from "@/lib/documents";

export class DocumentsDataError extends Error {
  constructor(
    readonly code: string,
    readonly source: string,
  ) {
    super(`${source}: ${code}`);
    this.name = "DocumentsDataError";
  }
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(fn, args ?? {});
  if (error) throw new DocumentsDataError(error.message, fn);
  return data as T;
}

// ═════════════ 졸업생 ═════════════

export interface DocumentsOverview {
  resume_count: number;
  resume_max: number;
  essay_answer_max: number;
  ai_enabled: boolean;
  ai_check_limit: number;
  ai_check_used: number;
  review_monthly_limit: number;
  review_month_count: number;
  review_concurrent_limit: number;
  review_open_count: number;
  review_due_max_days: number;
  review_reply_business_days: number;
}

export function getDocumentsOverview(): Promise<DocumentsOverview> {
  return rpc<DocumentsOverview>("documents_overview");
}

export interface ResumeRow {
  id: string;
  title: string;
  job_tag: string | null;
  version: number;
  content: ResumeContent;
  file_path: string | null;
  updated_at: string;
}

const RESUME_COLUMNS =
  "id, title, job_tag, version, content, file_path, updated_at";

function toResume(row: Record<string, unknown>): ResumeRow {
  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    job_tag: (row.job_tag as string | null) ?? null,
    version: Number(row.version) || 1,
    content: normalizeResumeContent(row.content),
    file_path: (row.file_path as string | null) ?? null,
    updated_at: String(row.updated_at),
  };
}

/** 본인 이력서 (RLS: 본인) */
export async function listMyResumes(userId: string): Promise<ResumeRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("resumes")
    .select(RESUME_COLUMNS)
    .eq("graduate_id", userId)
    .order("updated_at", { ascending: false });
  if (error) throw new DocumentsDataError(error.message, "resumes");
  return (data ?? []).map((r) => toResume(r as Record<string, unknown>));
}

export async function getMyResume(
  userId: string,
  id: string,
): Promise<ResumeRow | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("resumes")
    .select(RESUME_COLUMNS)
    .eq("graduate_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new DocumentsDataError(error.message, "resumes");
  return data ? toResume(data as Record<string, unknown>) : null;
}

export interface EssayRow {
  id: string;
  company: string | null;
  question_type: string;
  question: string;
  answer: string;
  version: number;
  updated_at: string;
}

export async function listMyEssays(userId: string): Promise<EssayRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("essays")
    .select("id, company, question_type, question, answer, version, updated_at")
    .eq("graduate_id", userId)
    .order("updated_at", { ascending: false });
  if (error) throw new DocumentsDataError(error.message, "essays");
  return (data ?? []) as EssayRow[];
}

export interface ReviewRow {
  id: string;
  doc_type: ReviewDocType;
  status: ReviewStatus;
  due_date: string;
  note: string | null;
  snapshot: ReviewSnapshot | null;
  reply: ReviewReply | null;
  created_at: string;
  replied_at: string | null;
  counselor_id: string | null;
}

function toReview(row: Record<string, unknown>): ReviewRow {
  return {
    id: String(row.id),
    doc_type: row.doc_type as ReviewDocType,
    status: row.status as ReviewStatus,
    due_date: String(row.due_date),
    note: (row.note as string | null) ?? null,
    snapshot: parseSnapshot(row.snapshot),
    reply: parseReviewReply(row.reply),
    created_at: String(row.created_at),
    replied_at: (row.replied_at as string | null) ?? null,
    counselor_id: (row.counselor_id as string | null) ?? null,
  };
}

/** 본인 첨삭 신청 (최근 20건) */
export async function listMyReviews(userId: string): Promise<ReviewRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("review_requests")
    .select(
      "id, doc_type, status, due_date, note, snapshot, reply, created_at, replied_at, counselor_id",
    )
    .eq("graduate_id", userId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new DocumentsDataError(error.message, "review_requests");
  return (data ?? []).map((r) => toReview(r as Record<string, unknown>));
}

export interface InterviewOverview {
  today_count: number;
  daily_limit: number;
  answer_max_chars: number;
  feedback_attempts: number;
  ai_enabled: boolean;
  counselor_month_count: number;
  counselor_monthly_limit: number;
  status: string | null;
  counselor_sessions: {
    id: string;
    scheduled_at: string | null;
    status: string;
    eval: InterviewEval | null;
  }[];
}

export async function getInterviewOverview(): Promise<InterviewOverview> {
  const raw = await rpc<InterviewOverview & { counselor_sessions: unknown[] }>(
    "interview_overview",
  );
  return {
    ...raw,
    counselor_sessions: (raw.counselor_sessions ?? []).map((s) => {
      const o = s as Record<string, unknown>;
      return {
        id: String(o.id),
        scheduled_at: (o.scheduled_at as string | null) ?? null,
        status: String(o.status),
        eval: parseInterviewEval(o.eval),
      };
    }),
  };
}

export interface InterviewRow {
  id: string;
  job_tag: string | null;
  company_type: string;
  questions: InterviewQuestion[];
  answers: string[];
  status: InterviewStatus;
  feedback: InterviewFeedback | null;
  feedback_attempts: number;
  shared_with_counselor: boolean;
  created_at: string;
}

const INTERVIEW_COLUMNS =
  "id, job_tag, company_type, questions, answers, status, feedback, feedback_attempts, shared_with_counselor, created_at";

function toInterview(row: Record<string, unknown>): InterviewRow {
  const questions = parseQuestions(row.questions);
  return {
    id: String(row.id),
    job_tag: (row.job_tag as string | null) ?? null,
    company_type: String(row.company_type ?? "any"),
    questions,
    answers: normalizeAnswers(row.answers, questions.length),
    status: row.status as InterviewStatus,
    feedback: parseInterviewFeedback(row.feedback),
    feedback_attempts: Number(row.feedback_attempts) || 0,
    shared_with_counselor: Boolean(row.shared_with_counselor),
    created_at: String(row.created_at),
  };
}

export async function listMyInterviews(
  userId: string,
): Promise<InterviewRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("mock_interviews")
    .select(INTERVIEW_COLUMNS)
    .eq("graduate_id", userId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new DocumentsDataError(error.message, "mock_interviews");
  return (data ?? []).map((r) => toInterview(r as Record<string, unknown>));
}

export async function getMyInterview(
  userId: string,
  id: string,
): Promise<InterviewRow | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("mock_interviews")
    .select(INTERVIEW_COLUMNS)
    .eq("graduate_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new DocumentsDataError(error.message, "mock_interviews");
  return data ? toInterview(data as Record<string, unknown>) : null;
}

/** 신청 화면: 담은 프로그램(과 바로 신청하려는 프로그램) 중 신청 마감 전인 것, 내가 붙인 이력서, 내 이력서 */
export interface ApplyResumeOptions {
  programs: {
    id: string;
    title: string;
    apply_closes_at: string;
    resume_required: boolean;
  }[];
  attachments: Record<string, string | null>;
  resumes: { id: string; title: string }[];
}

export async function getApplyResumeOptions(
  userId: string,
  preselectId: string | null,
): Promise<ApplyResumeOptions> {
  const supabase = await createServerSupabaseClient();
  const { data: wished, error: wErr } = await supabase
    .from("wishlists")
    .select("program_id")
    .eq("graduate_id", userId);
  if (wErr) throw new DocumentsDataError(wErr.message, "wishlists");
  const ids = [
    ...new Set([
      ...((wished ?? []) as { program_id: string }[]).map((w) => w.program_id),
      ...(preselectId ? [preselectId] : []),
    ]),
  ];
  if (ids.length === 0) return { programs: [], attachments: {}, resumes: [] };
  const [programs, attachments, resumes] = await Promise.all([
    supabase
      .from("programs")
      .select("id, title, apply_closes_at, resume_required")
      .in("id", ids)
      .neq("status", "cancelled")
      .gt("apply_closes_at", new Date().toISOString())
      .order("apply_closes_at"),
    supabase
      .from("application_resumes")
      .select("program_id, resume_id")
      .eq("graduate_id", userId),
    supabase
      .from("resumes")
      .select("id, title")
      .eq("graduate_id", userId)
      .order("updated_at", { ascending: false }),
  ]);
  for (const r of [programs, attachments, resumes]) {
    if (r.error) throw new DocumentsDataError(r.error.message, "apply_resumes");
  }
  return {
    programs: (programs.data ?? []) as ApplyResumeOptions["programs"],
    attachments: Object.fromEntries(
      (
        (attachments.data ?? []) as {
          program_id: string;
          resume_id: string | null;
        }[]
      ).map((a) => [a.program_id, a.resume_id]),
    ),
    resumes: (resumes.data ?? []) as ApplyResumeOptions["resumes"],
  };
}

// ═════════════ 상담사·관리자 ═════════════

export interface QueueItem {
  id: string;
  graduate_id: string;
  graduate_name: string | null;
  dept: string | null;
  doc_type: ReviewDocType;
  title: string | null;
  status: ReviewStatus;
  counselor_id: string | null;
  counselor_name: string | null;
  due_date: string;
  created_at: string;
  replied_at: string | null;
  is_mine: boolean;
  can_claim: boolean;
}

export function getReviewQueue(
  scope: "open" | "replied",
): Promise<QueueItem[]> {
  return rpc<QueueItem[]>("review_queue", { p_scope: scope });
}

export interface ReviewDetail extends ReviewRow {
  graduate_id: string;
  graduate_name: string | null;
  counselor_name: string | null;
  dept: string | null;
  can_reply: boolean;
  can_claim: boolean;
  is_admin: boolean;
}

/** 첨삭 화면. 볼 수 없으면 null */
export async function getReviewDetail(
  id: string,
): Promise<ReviewDetail | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("review_detail", { p_id: id });
  if (error) {
    if (error.message === "not_found") return null;
    throw new DocumentsDataError(error.message, "review_detail");
  }
  const row = data as Record<string, unknown>;
  return {
    ...toReview(row),
    graduate_id: String(row.graduate_id),
    graduate_name: (row.graduate_name as string | null) ?? null,
    counselor_name: (row.counselor_name as string | null) ?? null,
    dept: (row.dept as string | null) ?? null,
    can_reply: Boolean(row.can_reply),
    can_claim: Boolean(row.can_claim),
    is_admin: Boolean(row.is_admin),
  };
}

/** 관리자 배정용 상담사 목록 (RLS: 스태프는 스태프를 읽는다) */
export async function listActiveCounselors(): Promise<
  { id: string; name: string }[]
> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("users")
    .select("id, name, email")
    .eq("role", "counselor")
    .eq("is_active", true)
    .order("name");
  if (error) throw new DocumentsDataError(error.message, "users");
  return (
    (data ?? []) as { id: string; name: string | null; email: string | null }[]
  ).map((u) => ({ id: u.id, name: u.name ?? u.email ?? u.id }));
}

export interface SharedInterview {
  id: string;
  graduate_id: string;
  graduate_name: string | null;
  job_tag: string | null;
  company_type: string;
  questions: InterviewQuestion[];
  answers: string[];
  status: InterviewStatus;
  feedback: InterviewFeedback | null;
  shared_at: string | null;
  created_at: string;
}

export async function getSharedInterviews(): Promise<SharedInterview[]> {
  const rows = await rpc<Record<string, unknown>[]>("shared_mock_interviews");
  return (rows ?? []).map((row) => {
    const questions = parseQuestions(row.questions);
    return {
      id: String(row.id),
      graduate_id: String(row.graduate_id),
      graduate_name: (row.graduate_name as string | null) ?? null,
      job_tag: (row.job_tag as string | null) ?? null,
      company_type: String(row.company_type ?? "any"),
      questions,
      answers: normalizeAnswers(row.answers, questions.length),
      status: row.status as InterviewStatus,
      feedback: parseInterviewFeedback(row.feedback),
      shared_at: (row.shared_at as string | null) ?? null,
      created_at: String(row.created_at),
    };
  });
}

export interface BankQuestion {
  id: string;
  category: string;
  text: string;
  active: boolean;
  sort: number;
}

export async function listQuestionBank(): Promise<BankQuestion[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("interview_questions")
    .select("id, category, text, active, sort")
    .order("category")
    .order("sort")
    .order("created_at");
  if (error) throw new DocumentsDataError(error.message, "interview_questions");
  return (data ?? []) as BankQuestion[];
}

/** 관리자: 서류형 표시를 고를 프로그램 (신청 마감이 지나지 않은 것) */
export async function listProgramsForResumeFlag(): Promise<
  {
    id: string;
    title: string;
    apply_closes_at: string;
    resume_required: boolean;
    selection_type: string;
  }[]
> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("programs")
    .select("id, title, apply_closes_at, resume_required, selection_type")
    .neq("status", "cancelled")
    .gt("apply_closes_at", new Date().toISOString())
    .order("apply_opens_at")
    .limit(100);
  if (error) throw new DocumentsDataError(error.message, "programs");
  return (data ?? []) as {
    id: string;
    title: string;
    apply_closes_at: string;
    resume_required: boolean;
    selection_type: string;
  }[];
}

/** 상담 기록 화면: 모의면접 평가표 (RLS: 담당 상담사) */
export async function getInterviewEval(
  sessionId: string,
): Promise<{ kind: string | null; eval: InterviewEval | null } | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("counseling_sessions")
    .select("kind, interview_eval")
    .eq("id", sessionId)
    .maybeSingle();
  if (error) throw new DocumentsDataError(error.message, "counseling_sessions");
  if (!data) return null;
  const row = data as { kind: string | null; interview_eval: unknown };
  return { kind: row.kind, eval: parseInterviewEval(row.interview_eval) };
}

/** 휴무일 날짜 목록 (settings calendar.holidays). 읽지 못하면 빈 목록: 목표일이 평일 기준으로 보일 뿐이다 */
export async function getHolidayDates(): Promise<string[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("holiday_dates");
  if (error || !Array.isArray(data)) return [];
  return data.filter((d): d is string => typeof d === "string");
}

/** 상담사·관리자 화면 표시용 규칙 값 (settings, 상담사·관리자만 읽음). 읽지 못하면 설계서 값 */
export async function getDocumentsStaffSettings(): Promise<{
  replyBusinessDays: number;
  unassignedAlertDays: number;
}> {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("settings")
    .select("key, value")
    .in("key", [
      "documents.review_reply_business_days",
      "documents.review_unassigned_alert_days",
    ]);
  const by = new Map(
    ((data ?? []) as { key: string; value: unknown }[]).map((r) => [
      r.key,
      Number(r.value),
    ]),
  );
  const pick = (key: string, fallback: number) => {
    const n = by.get(key);
    return n !== undefined && Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    replyBusinessDays: pick("documents.review_reply_business_days", 3),
    unassignedAlertDays: pick("documents.review_unassigned_alert_days", 2),
  };
}
