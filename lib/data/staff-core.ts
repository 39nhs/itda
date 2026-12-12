import "server-only";

/**
 * 상담사 핵심 화면(대시보드·졸업생 상세·상담 기록·일괄 연락)의 DB 읽기.
 *
 * - 로그인한 상담사 세션으로 읽으므로 RLS(권한 매트릭스)가 그대로 적용된다. 담당이 아닌 졸업생은 보이지 않는다.
 * - cookies()를 읽으므로 이 함수를 부르는 컴포넌트는 <Suspense> 안에 둔다.
 * - 상태 변경은 하지 않는다(서버 액션 → RPC). 예외: 민감 정보(상담 메모) 열람은 감사 로그(log_audit)를 남긴다.
 */
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCurrentUser, STAFF_ROLES, type CurrentUser } from "@/lib/auth";
import { RISK_LEVEL } from "@/lib/codes";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  normalizeReasons,
  parseDisplaySettings,
  settingNumber,
  type DashboardGraduate,
  type DisplaySettings,
  type RiskReason,
} from "@/lib/staff-core/dashboard";
import { maskEmail, maskPhone } from "@/lib/staff-core/mask";
import type { TimelineInput } from "@/lib/staff-core/timeline";
import type { RiskLevelCode } from "@/lib/codes";

type Row = Record<string, unknown>;

/** PostgREST 임베드는 관계에 따라 객체 또는 배열로 온다. 첫 행만 꺼낸다. */
function one(v: unknown): Row | null {
  if (Array.isArray(v)) return (v[0] as Row | undefined) ?? null;
  return v && typeof v === "object" ? (v as Row) : null;
}
const str = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const level = (v: unknown): RiskLevelCode | null =>
  RISK_LEVEL.isCode(v) ? v : null;

export interface StaffSession {
  user: CurrentUser;
  supabase: SupabaseClient;
}

/** 상담사·관리자 세션. 로그인이 없거나 역할이 다르면 보낸다(레이아웃과 같은 규칙). */
export async function getStaffSession(next?: string): Promise<StaffSession> {
  const user = await getCurrentUser();
  if (!user || !user.isActive) {
    redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  }
  if (!STAFF_ROLES.includes(user.role)) redirect("/home");
  const supabase = await createServerSupabaseClient();
  return { user, supabase };
}

async function readSettings(
  supabase: SupabaseClient,
  keys: string[],
): Promise<Record<string, unknown>> {
  const { data } = await supabase
    .from("settings")
    .select("key, value")
    .in("key", keys);
  const out: Record<string, unknown> = {};
  for (const r of (data ?? []) as Row[]) out[String(r.key)] = r.value;
  return out;
}

async function contactCheckIds(supabase: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await supabase.rpc("contact_check_needed");
  if (error || !Array.isArray(data)) return new Set();
  return new Set(
    (data as Row[]).map((r) => str(r.user_id)).filter((x): x is string => !!x),
  );
}

// ═════════════ 대시보드 ═════════════

export interface CrisisItem {
  id: string;
  graduateId: string;
  graduateName: string | null;
  sources: string[];
  excerpt: string | null;
  afterHours: boolean;
  createdAt: string;
  dueAt: string | null;
  contactResult: string | null;
  contactedAt: string | null;
}

export interface TaskItem {
  id: string;
  kind: string;
  graduateId: string | null;
  graduateName: string | null;
  dueAt: string | null;
}

export interface DashboardData {
  user: CurrentUser;
  graduates: DashboardGraduate[];
  crisis: CrisisItem[];
  tasks: TaskItem[];
  contacts: { graduateId: string; createdAt: string }[];
  noResponseDays: number;
  display: DisplaySettings;
}

const GRADUATE_LIST_SELECT =
  "user_id, dept, grad_date, status, consent_at, user:users!graduates_user_id_fkey(name), risk:risk_scores(level, score, reasons), checkins(created_at)";

export async function loadDashboard(now: Date): Promise<DashboardData> {
  const { user, supabase } = await getStaffSession("/staff/dashboard");

  const settings = await readSettings(supabase, [
    "reminder.no_response_days",
    "dashboard.display",
  ]);
  const display = parseDisplaySettings(settings["dashboard.display"]);
  const noResponseDays = settingNumber(
    settings["reminder.no_response_days"],
    60,
  );
  const contactSince = new Date(
    now.getTime() - display.urgentResponseDays * 24 * 60 * 60 * 1000,
  ).toISOString();

  const [gradsRes, flagged, crisisRes, tasksRes, contactsRes] =
    await Promise.all([
      supabase
        .from("graduates")
        .select(GRADUATE_LIST_SELECT)
        .eq("counselor_id", user.id)
        .order("created_at", { referencedTable: "checkins", ascending: false })
        .limit(1, { referencedTable: "checkins" }),
      contactCheckIds(supabase),
      supabase
        .from("crisis_signals")
        .select(
          "id, graduate_id, sources, excerpt, after_hours, created_at, contact_result, contacted_at, counselor_tasks!inner(due_at, done_at)",
        )
        .is("counselor_tasks.done_at", null)
        .order("created_at", { ascending: true })
        .limit(50),
      supabase
        .from("counselor_tasks")
        .select("id, kind, graduate_id, due_at")
        .eq("counselor_id", user.id)
        .is("done_at", null)
        .order("due_at", { ascending: true, nullsFirst: false })
        .limit(50),
      supabase
        .from("contacts")
        .select("graduate_id, created_at")
        .gte("created_at", contactSince)
        .limit(5000),
    ]);

  if (gradsRes.error) throw new Error(gradsRes.error.message);

  const graduates: DashboardGraduate[] = ((gradsRes.data ?? []) as Row[]).map(
    (r) => {
      const risk = one(r.risk);
      const lastCheckin = one(r.checkins);
      const id = String(r.user_id);
      return {
        id,
        name: str(one(r.user)?.name),
        dept: str(r.dept),
        gradDate: str(r.grad_date),
        status: String(r.status ?? ""),
        level: level(risk?.level),
        score: num(risk?.score),
        reasons: normalizeReasons(risk?.reasons),
        lastCheckinAt: str(lastCheckin?.created_at),
        consentAt: str(r.consent_at),
        contactCheck: flagged.has(id),
      };
    },
  );
  const names = new Map(graduates.map((g) => [g.id, g.name]));

  const crisis: CrisisItem[] = ((crisisRes.data ?? []) as Row[]).map((r) => {
    const task = one(r.counselor_tasks);
    const graduateId = String(r.graduate_id);
    return {
      id: String(r.id),
      graduateId,
      graduateName: names.get(graduateId) ?? null,
      sources: strArr(r.sources),
      excerpt: str(r.excerpt),
      afterHours: r.after_hours === true,
      createdAt: String(r.created_at),
      dueAt: str(task?.due_at),
      contactResult: str(r.contact_result),
      contactedAt: str(r.contacted_at),
    };
  });

  const tasks: TaskItem[] = ((tasksRes.data ?? []) as Row[]).map((r) => {
    const graduateId = str(r.graduate_id);
    return {
      id: String(r.id),
      kind: String(r.kind),
      graduateId,
      graduateName: graduateId ? (names.get(graduateId) ?? null) : null,
      dueAt: str(r.due_at),
    };
  });

  const contacts = ((contactsRes.data ?? []) as Row[]).map((r) => ({
    graduateId: String(r.graduate_id),
    createdAt: String(r.created_at),
  }));

  return { user, graduates, crisis, tasks, contacts, noResponseDays, display };
}

// ═════════════ 졸업생 상세 ═════════════

export interface GraduateProfile {
  id: string;
  name: string | null;
  studentNo: string;
  dept: string | null;
  degree: string | null;
  gradDate: string | null;
  status: string;
  approvalStatus: string;
  maskedPhone: string | null;
  maskedEmail: string | null;
  contactPrefs: Row;
  isAssigned: boolean;
  contactCheck: boolean;
}

export interface GraduateCrisis {
  id: string;
  sources: string[];
  excerpt: string | null;
  createdAt: string;
  dueAt: string | null;
  open: boolean;
  contactResult: string | null;
  contactedAt: string | null;
}

export interface PendingEmployment {
  id: string;
  company: string;
  jobTitle: string | null;
  startDate: string | null;
  hasProof: boolean;
  createdAt: string;
}

export interface SessionSummary {
  id: string;
  scheduledAt: string | null;
  status: string;
  channel: string | null;
  kind: string | null;
  approvalPending: boolean;
  hasNote: boolean;
}

export interface GraduateDetail {
  user: CurrentUser;
  profile: GraduateProfile;
  risk: {
    level: RiskLevelCode | null;
    score: number | null;
    reasons: RiskReason[];
    computedAt: string | null;
  } | null;
  latestCheckin: {
    createdAt: string;
    status: string;
    stage: string | null;
    desiredJobs: string[];
  } | null;
  timeline: TimelineInput;
  crisis: GraduateCrisis[];
  pendingEmployments: PendingEmployment[];
  sessions: SessionSummary[];
}

/** 담당이 아니거나 없으면 null (RLS로 행이 보이지 않음) */
export async function loadGraduateDetail(
  id: string,
): Promise<GraduateDetail | null> {
  const { user, supabase } = await getStaffSession(`/staff/graduates/${id}`);

  const { data: g, error } = await supabase
    .from("graduates")
    .select(
      "user_id, student_no, dept, degree, grad_date, phone, status, approval_status, contact_prefs, counselor_id, user:users!graduates_user_id_fkey(name, email)",
    )
    .eq("user_id", id)
    .maybeSingle();
  if (error || !g) return null;
  const row = g as Row;

  const [
    riskRes,
    checkinsRes,
    contactsRes,
    sessionsRes,
    applicationsRes,
    eventsRes,
    employmentsRes,
    crisisRes,
    flagged,
  ] = await Promise.all([
    supabase
      .from("risk_scores")
      .select("level, score, reasons, computed_at")
      .eq("graduate_id", id)
      .maybeSingle(),
    supabase
      .from("checkins")
      .select("id, created_at, status, stage, desired_jobs")
      .eq("graduate_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("contacts")
      .select("id, created_at, channel, result")
      .eq("graduate_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("counseling_sessions")
      .select(
        "id, scheduled_at, created_at, status, channel, kind, note, approval_required, approved_at",
      )
      .eq("graduate_id", id)
      .order("scheduled_at", { ascending: false, nullsFirst: false })
      .limit(50),
    supabase
      .from("applications")
      .select("id, applied_at, status, program:programs(title)")
      .eq("graduate_id", id)
      .order("applied_at", { ascending: false })
      .limit(50),
    supabase
      .from("application_events")
      .select(
        "id, created_at, to_status, application:applications!inner(graduate_id, program:programs(title))",
      )
      .eq("application.graduate_id", id)
      .in("to_status", ["confirmed", "completed", "no_show"])
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("employments")
      .select(
        "id, created_at, company, job_title, start_date, proof_file_url, verified_at, rejected_at, end_date",
      )
      .eq("graduate_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("crisis_signals")
      .select(
        "id, sources, excerpt, created_at, contact_result, contacted_at, counselor_tasks(due_at, done_at)",
      )
      .eq("graduate_id", id)
      .order("created_at", { ascending: false })
      .limit(20),
    contactCheckIds(supabase),
  ]);

  const riskRow = (riskRes.data ?? null) as Row | null;
  const checkins = (checkinsRes.data ?? []) as Row[];
  const latest = checkins[0] ?? null;
  const sessions = (sessionsRes.data ?? []) as Row[];
  const employments = (employmentsRes.data ?? []) as Row[];
  const userRow = one(row.user);

  return {
    user,
    profile: {
      id,
      name: str(userRow?.name),
      studentNo: String(row.student_no ?? ""),
      dept: str(row.dept),
      degree: str(row.degree),
      gradDate: str(row.grad_date),
      status: String(row.status ?? ""),
      approvalStatus: String(row.approval_status ?? ""),
      maskedPhone: maskPhone(str(row.phone)),
      maskedEmail: maskEmail(str(userRow?.email)),
      contactPrefs: (one(row.contact_prefs) ?? {}) as Row,
      isAssigned: row.counselor_id === user.id && user.role === "counselor",
      contactCheck: flagged.has(id),
    },
    risk: riskRow
      ? {
          level: level(riskRow.level),
          score: num(riskRow.score),
          reasons: normalizeReasons(riskRow.reasons),
          computedAt: str(riskRow.computed_at),
        }
      : null,
    latestCheckin: latest
      ? {
          createdAt: String(latest.created_at),
          status: String(latest.status),
          stage: str(latest.stage),
          desiredJobs: strArr(latest.desired_jobs),
        }
      : null,
    timeline: {
      checkins: checkins.map((c) => ({
        id: String(c.id),
        created_at: String(c.created_at),
        status: String(c.status),
        stage: str(c.stage),
      })),
      contacts: ((contactsRes.data ?? []) as Row[]).map((c) => ({
        id: String(c.id),
        created_at: String(c.created_at),
        channel: String(c.channel),
        result: String(c.result),
      })),
      sessions: sessions.map((s) => ({
        id: String(s.id),
        scheduled_at: str(s.scheduled_at),
        created_at: String(s.created_at),
        status: String(s.status),
        channel: str(s.channel),
        kind: str(s.kind),
        has_note: !!str(s.note),
      })),
      applications: ((applicationsRes.data ?? []) as Row[]).map((a) => ({
        id: String(a.id),
        applied_at: String(a.applied_at),
        status: String(a.status),
        program_title: str(one(a.program)?.title) ?? "",
      })),
      applicationEvents: ((eventsRes.data ?? []) as Row[]).map((e) => ({
        id: String(e.id),
        created_at: String(e.created_at),
        to_status: String(e.to_status),
        program_title: str(one(one(e.application)?.program)?.title) ?? "",
      })),
      employments: employments.map((e) => ({
        id: String(e.id),
        created_at: String(e.created_at),
        company: String(e.company ?? ""),
        job_title: str(e.job_title),
        verified_at: str(e.verified_at),
        rejected_at: str(e.rejected_at),
        end_date: str(e.end_date),
      })),
      crisisSignals: ((crisisRes.data ?? []) as Row[]).map((s) => ({
        id: String(s.id),
        created_at: String(s.created_at),
        sources: strArr(s.sources),
      })),
    },
    crisis: ((crisisRes.data ?? []) as Row[]).map((s) => {
      const task = one(s.counselor_tasks);
      return {
        id: String(s.id),
        sources: strArr(s.sources),
        excerpt: str(s.excerpt),
        createdAt: String(s.created_at),
        dueAt: str(task?.due_at),
        open: !!task && !task.done_at,
        contactResult: str(s.contact_result),
        contactedAt: str(s.contacted_at),
      };
    }),
    pendingEmployments: employments
      .filter((e) => !e.verified_at && !e.rejected_at && !e.end_date)
      .map((e) => ({
        id: String(e.id),
        company: String(e.company ?? ""),
        jobTitle: str(e.job_title),
        startDate: str(e.start_date),
        hasProof: !!str(e.proof_file_url),
        createdAt: String(e.created_at),
      })),
    sessions: sessions.map(toSessionSummary),
  };
}

function toSessionSummary(s: Row): SessionSummary {
  return {
    id: String(s.id),
    scheduledAt: str(s.scheduled_at),
    status: String(s.status),
    channel: str(s.channel),
    kind: str(s.kind),
    approvalPending:
      s.status === "booked" && s.approval_required === true && !s.approved_at,
    hasNote: !!str(s.note),
  };
}

/** 마음 상태·메모 (서버 액션에서 감사 로그를 남긴 뒤 부른다) */
export async function readSensitiveCheckins(
  supabase: SupabaseClient,
  graduateId: string,
): Promise<
  { id: string; createdAt: string; mood: number | null; memo: string | null }[]
> {
  const { data } = await supabase
    .from("checkins")
    .select("id, created_at, mood, memo")
    .eq("graduate_id", graduateId)
    .order("created_at", { ascending: false })
    .limit(10);
  return ((data ?? []) as Row[]).map((c) => ({
    id: String(c.id),
    createdAt: String(c.created_at),
    mood: num(c.mood),
    memo: str(c.memo),
  }));
}

// ═════════════ 상담 기록 ═════════════

export interface CounselingSession extends SessionSummary {
  graduateId: string;
  graduateName: string | null;
  studentNo: string | null;
  question: string | null;
  note: string | null;
  aiSummary: {
    summary: string[];
    nextActions: string[];
    followUpDays: number | null;
    confirmedAt: string | null;
  } | null;
  nextAction: string | null;
  nextDue: string | null;
  isAssigned: boolean;
}

/**
 * 상담 한 건. 담당 상담사가 아니면 null(RLS). 메모를 여는 것은 민감 정보 열람이므로 감사 로그를 남긴다.
 */
export async function loadCounselingSession(
  sessionId: string,
): Promise<CounselingSession | null> {
  const { user, supabase } = await getStaffSession(
    `/staff/counseling/${sessionId}`,
  );
  const { data, error } = await supabase
    .from("counseling_sessions")
    .select(
      "id, graduate_id, scheduled_at, status, channel, kind, question, note, ai_summary, next_action, next_due, approval_required, approved_at, graduate:graduates!counseling_sessions_graduate_id_fkey(student_no, counselor_id, user:users!graduates_user_id_fkey(name))",
    )
    .eq("id", sessionId)
    .maybeSingle();
  if (error || !data) return null;
  const s = data as Row;
  const grad = one(s.graduate);
  const ai = one(s.ai_summary);

  await supabase.rpc("log_audit", {
    p_action: "counseling_note_viewed",
    p_target_id: String(s.graduate_id),
    p_detail: { session_id: sessionId },
  });

  return {
    ...toSessionSummary(s),
    graduateId: String(s.graduate_id),
    graduateName: str(one(grad?.user)?.name),
    studentNo: str(grad?.student_no),
    question: str(s.question),
    note: str(s.note),
    aiSummary: ai
      ? {
          summary: strArr(ai.summary),
          nextActions: strArr(ai.next_actions),
          followUpDays: num(ai.follow_up_days),
          confirmedAt: str(ai.confirmed_at),
        }
      : null,
    nextAction: str(s.next_action),
    nextDue: str(s.next_due),
    isAssigned: grad?.counselor_id === user.id && user.role === "counselor",
  };
}

export interface ScheduleSession extends SessionSummary {
  graduateId: string;
  graduateName: string | null;
  question: string | null;
}

export interface SlotRuleRow {
  id: string;
  weekdays: number[];
  start: string;
  end: string;
  channel: string | null;
  until: string | null;
}

export interface SlotRow {
  id: string;
  startsAt: string;
  endsAt: string;
  channel: string | null;
  booked: boolean;
}

export interface MySchedule {
  user: CurrentUser;
  rules: SlotRuleRow[];
  slots: SlotRow[];
  pendingApprovals: ScheduleSession[];
  upcoming: ScheduleSession[];
  recent: ScheduleSession[];
  openWeeks: number;
}

const SCHEDULE_SELECT =
  "id, graduate_id, scheduled_at, status, channel, kind, question, note, approval_required, approved_at, graduate:graduates!counseling_sessions_graduate_id_fkey(user:users!graduates_user_id_fkey(name))";

function toScheduleSession(s: Row): ScheduleSession {
  return {
    ...toSessionSummary(s),
    graduateId: String(s.graduate_id),
    graduateName: str(one(one(s.graduate)?.user)?.name),
    question: str(s.question),
  };
}

export async function loadMySchedule(now: Date): Promise<MySchedule> {
  const { user, supabase } = await getStaffSession(
    "/staff/counseling/schedule",
  );
  const nowIso = now.toISOString();
  const recentSince = new Date(
    now.getTime() - 14 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const [rulesRes, slotsRes, upcomingRes, recentRes, settings] =
    await Promise.all([
      supabase
        .from("counselor_slot_rules")
        .select("id, rule, created_at")
        .eq("active", true)
        .order("created_at"),
      supabase
        .from("counselor_slots")
        .select("id, starts_at, ends_at, channel, booked_session_id")
        .is("closed_at", null)
        .gte("starts_at", nowIso)
        .order("starts_at")
        .limit(300),
      supabase
        .from("counseling_sessions")
        .select(SCHEDULE_SELECT)
        .eq("counselor_id", user.id)
        .eq("status", "booked")
        .order("scheduled_at", { ascending: true })
        .limit(100),
      supabase
        .from("counseling_sessions")
        .select(SCHEDULE_SELECT)
        .eq("counselor_id", user.id)
        .in("status", ["completed", "no_show"])
        .gte("scheduled_at", recentSince)
        .order("scheduled_at", { ascending: false })
        .limit(30),
      readSettings(supabase, ["counseling.open_weeks"]),
    ]);

  const rules: SlotRuleRow[] = ((rulesRes.data ?? []) as Row[]).map((r) => {
    const rule = (one(r.rule) ?? {}) as Row;
    return {
      id: String(r.id),
      weekdays: Array.isArray(rule.weekdays)
        ? rule.weekdays.filter((d): d is number => typeof d === "number")
        : [],
      start: String(rule.start ?? ""),
      end: String(rule.end ?? ""),
      channel: str(rule.channel),
      until: str(rule.until),
    };
  });
  const booked = ((upcomingRes.data ?? []) as Row[]).map(toScheduleSession);

  return {
    user,
    rules,
    slots: ((slotsRes.data ?? []) as Row[]).map((s) => ({
      id: String(s.id),
      startsAt: String(s.starts_at),
      endsAt: String(s.ends_at),
      channel: str(s.channel),
      booked: !!str(s.booked_session_id),
    })),
    pendingApprovals: booked.filter((s) => s.approvalPending),
    // 시작한 지 하루가 안 된 예약도 남겨 노쇼·기록을 할 수 있게 한다
    upcoming: booked.filter(
      (s) =>
        !s.approvalPending &&
        (!s.scheduledAt ||
          Date.parse(s.scheduledAt) >= now.getTime() - 24 * 60 * 60 * 1000),
    ),
    recent: ((recentRes.data ?? []) as Row[]).map(toScheduleSession),
    openWeeks: settingNumber(settings["counseling.open_weeks"], 2),
  };
}

// ═════════════ 일괄 연락 ═════════════

export interface BulkMessageResult {
  batchId: string;
  template: string;
  subject: string;
  recipientCount: number;
  excluded: Record<string, number>;
  createdAt: string;
  statusCounts: {
    pending: number;
    sent: number;
    failed: number;
    skipped: number;
  };
}

export async function loadOutreach(): Promise<{
  user: CurrentUser;
  results: BulkMessageResult[];
}> {
  const { user, supabase } = await getStaffSession("/staff/outreach");
  if (user.role !== "counselor") return { user, results: [] };
  const { data } = await supabase.rpc("my_bulk_messages", { p_limit: 20 });
  const results = (Array.isArray(data) ? (data as Row[]) : []).map((r) => {
    const sc = (one(r.status_counts) ?? {}) as Row;
    const ex = (one(r.excluded) ?? {}) as Row;
    return {
      batchId: String(r.batch_id),
      template: String(r.template ?? ""),
      subject: String(r.subject ?? ""),
      recipientCount: num(r.recipient_count) ?? 0,
      excluded: Object.fromEntries(
        Object.entries(ex).map(([k, v]) => [k, num(v) ?? 0]),
      ),
      createdAt: String(r.created_at),
      statusCounts: {
        pending: num(sc.pending) ?? 0,
        sent: num(sc.sent) ?? 0,
        failed: num(sc.failed) ?? 0,
        skipped: num(sc.skipped) ?? 0,
      },
    };
  });
  return { user, results };
}

// ═════════════ AI 요약 한도 ═════════════

export interface AiQuota {
  enabled: boolean;
  usedToday: number;
  limit: number;
  remaining: number;
}

/** ai_summary_quota: 기능 스위치(ai_summary)와 오늘(KST) 남은 횟수. 읽지 못하면 null */
export async function loadAiQuota(): Promise<AiQuota | null> {
  const { supabase } = await getStaffSession();
  const { data, error } = await supabase.rpc("ai_summary_quota");
  if (error || !data || typeof data !== "object") return null;
  const q = data as Row;
  return {
    enabled: q.enabled !== false,
    usedToday: num(q.used_today) ?? 0,
    limit: num(q.limit) ?? 0,
    remaining: num(q.remaining) ?? 0,
  };
}
