import "server-only";

/**
 * 상담사 운영·관리자 화면(선발 관리, 프로그램·공고 관리, 통계, 시스템)의 DB 읽기.
 *
 * - 요청한 사용자의 세션으로 읽는다(RLS와 RPC 안의 역할 확인이 권한을 정한다). service role은 쓰지 않는다.
 * - 오류는 StaffOpsDataError로 던지고, 화면은 <Suspense> 안에서 잡아 안내 문구를 보여 준다.
 * - cookies()를 읽으므로 이 함수를 쓰는 컴포넌트는 <Suspense> 안에 둔다 (cacheComponents).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CurrentUser } from "@/lib/auth";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  ApplicationRow,
  DraftRow,
  ProfileRow,
} from "@/lib/staff-ops/selection";
import type { StatsOverview } from "@/lib/staff-ops/stats";
import type { ProgramRowLike } from "@/lib/staff-ops/program-form";

export class StaffOpsDataError extends Error {
  constructor(
    readonly code: string,
    readonly source: string,
  ) {
    super(`${source}: ${code}`);
    this.name = "StaffOpsDataError";
  }
}

type PgResult<T> = { data: T | null; error: { message: string } | null };

function unwrap<T>(source: string, res: PgResult<T>): T {
  if (res.error) throw new StaffOpsDataError(res.error.message, source);
  return res.data as T;
}

/** .in() 인자가 URL을 넘치지 않게 나눠 읽는다 */
async function inChunks<T>(
  ids: readonly string[],
  read: (chunk: string[]) => PromiseLike<PgResult<T[]>>,
  source: string,
  size = 100,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) {
    out.push(...(unwrap(source, await read(ids.slice(i, i + size))) ?? []));
  }
  return out;
}

async function db(): Promise<SupabaseClient> {
  return createServerSupabaseClient();
}

// ═════════════ 공통 ═════════════

export type ProgramRow = ProgramRowLike & {
  status: "active" | "paused" | "cancelled";
  series_id: string | null;
  created_at: string;
};

const PROGRAM_COLUMNS =
  "id, type, title, org_name, description, location, region, employment_type, job_tags, selection_type, capacity, waitlist_limit, confirm_hours, wish_opens_at, apply_opens_at, apply_closes_at, cancel_deadline, starts_at, ends_at, eligibility, status, series_id, created_at";

export type StaffUser = {
  id: string;
  name: string | null;
  email: string | null;
  role: "counselor" | "admin";
  is_active: boolean;
};

/** 상담사·관리자 계정 (직원끼리는 서로 읽을 수 있다: users_select_staff_by_staff) */
export async function listStaffUsers(): Promise<StaffUser[]> {
  const supabase = await db();
  return (
    unwrap(
      "users",
      await supabase
        .from("users")
        .select("id, name, email, role, is_active")
        .in("role", ["counselor", "admin"])
        .order("role")
        .order("name"),
    ) ?? []
  );
}

// ═════════════ 선발 관리 ═════════════

export type SelectionRun = {
  seed: string;
  as_of: string | null;
  lottery_used: boolean;
  run_count: number;
  run_at: string | null;
  published_at: string | null;
};

export type AppealRow = {
  appeal_id: string;
  graduate_id: string;
  graduate_name: string | null;
  penalty_id: string;
  penalty_until: string | null;
  penalty_lifted_at: string | null;
  program_id: string | null;
  reason: string;
  file_url: string | null;
  status: "pending" | "accepted" | "rejected";
  answer_reason: string | null;
  answered_at: string | null;
  created_at: string;
};

export type SelectionPageData =
  | { kind: "not_found" }
  | { kind: "forbidden"; program: ProgramRow }
  | {
      kind: "ok";
      program: ProgramRow;
      run: SelectionRun | null;
      drafts: DraftRow[];
      applications: ApplicationRow[];
      profiles: ProfileRow[];
      appeals: AppealRow[];
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getSelectionPageData(
  programId: string,
  user: CurrentUser,
): Promise<SelectionPageData> {
  if (!UUID.test(programId)) return { kind: "not_found" };
  const supabase = await db();
  const program = unwrap(
    "programs",
    await supabase
      .from("programs")
      .select(PROGRAM_COLUMNS)
      .eq("id", programId)
      .maybeSingle<ProgramRow>(),
  );
  if (!program) return { kind: "not_found" };

  let allowed = user.role === "admin";
  if (!allowed && user.role === "counselor") {
    const ops = unwrap(
      "program_operators",
      await supabase
        .from("program_operators")
        .select("counselor_id")
        .eq("program_id", programId)
        .eq("counselor_id", user.id),
    );
    allowed = (ops ?? []).length > 0;
  }
  if (!allowed) return { kind: "forbidden", program };

  const [runRes, draftsRes, appsRes, appealsRes] = await Promise.all([
    supabase
      .from("selection_runs")
      .select("seed, as_of, lottery_used, run_count, run_at, published_at")
      .eq("program_id", programId)
      .maybeSingle<SelectionRun>(),
    supabase
      .from("selection_drafts")
      .select(
        "application_id, status, rank, waitlist_no, eligible, adjusted, adjust_reason",
      )
      .eq("program_id", programId),
    supabase
      .from("applications")
      .select(
        "id, graduate_id, status, applied_at, waitlist_no, score, score_detail, confirm_due_at, confirmed_at",
      )
      .eq("program_id", programId)
      .order("applied_at"),
    supabase.rpc("penalty_appeals", { p_status: null }),
  ]);
  const run = unwrap("selection_runs", runRes);
  const drafts = (unwrap("selection_drafts", draftsRes) ?? []) as DraftRow[];
  const applications = (unwrap("applications", appsRes) ??
    []) as ApplicationRow[];
  const appeals = (
    (unwrap("penalty_appeals", appealsRes) ?? []) as AppealRow[]
  ).filter((a) => a.program_id === programId);

  let profiles: ProfileRow[];
  if (user.role === "counselor") {
    // 운영 상담사: 이름·학과·희망 직무만 (권한 매트릭스)
    profiles = (unwrap(
      "program_applicant_profiles",
      await supabase.rpc("program_applicant_profiles", {
        p_program_id: programId,
      }),
    ) ?? []) as ProfileRow[];
  } else {
    // 관리자: 이름·학과 (체크인 답은 "집계만"이라 희망 직무는 읽지 않는다)
    const ids = [...new Set(applications.map((a) => a.graduate_id))];
    const [users, grads] = await Promise.all([
      inChunks<{ id: string; name: string | null }>(
        ids,
        (chunk) => supabase.from("users").select("id, name").in("id", chunk),
        "users",
      ),
      inChunks<{ user_id: string; dept: string | null }>(
        ids,
        (chunk) =>
          supabase
            .from("graduates")
            .select("user_id, dept")
            .in("user_id", chunk),
        "graduates",
      ),
    ]);
    const deptBy = new Map(grads.map((g) => [g.user_id, g.dept]));
    profiles = users.map((u) => ({
      graduate_id: u.id,
      name: u.name,
      dept: deptBy.get(u.id) ?? null,
      desired_jobs: null,
    }));
  }

  return { kind: "ok", program, run, drafts, applications, profiles, appeals };
}

// ═════════════ 프로그램·공고 관리 ═════════════

export type ProgramStatRow = {
  program_id: string;
  applied_count: number;
  confirmed_count: number;
  waitlist_count: number;
  ratio: number | string;
  wish_count: number;
};

export type ProgramsPageData = {
  programs: ProgramRow[];
  stats: Map<string, ProgramStatRow>;
  operators: Map<string, string[]>;
  counselors: StaffUser[];
};

export async function getProgramsPageData(): Promise<ProgramsPageData> {
  const supabase = await db();
  const [progRes, statsRes, opsRes, staff] = await Promise.all([
    supabase
      .from("programs")
      .select(PROGRAM_COLUMNS)
      .order("apply_opens_at", { ascending: false })
      .limit(500),
    supabase
      .from("program_stats")
      .select(
        "program_id, applied_count, confirmed_count, waitlist_count, ratio, wish_count",
      ),
    supabase.from("program_operators").select("program_id, counselor_id"),
    listStaffUsers(),
  ]);
  const programs = (unwrap("programs", progRes) ?? []) as ProgramRow[];
  const stats = new Map(
    ((unwrap("program_stats", statsRes) ?? []) as ProgramStatRow[]).map((s) => [
      s.program_id,
      s,
    ]),
  );
  const operators = new Map<string, string[]>();
  for (const o of (unwrap("program_operators", opsRes) ?? []) as {
    program_id: string;
    counselor_id: string;
  }[]) {
    operators.set(o.program_id, [
      ...(operators.get(o.program_id) ?? []),
      o.counselor_id,
    ]);
  }
  return {
    programs,
    stats,
    operators,
    counselors: staff.filter((s) => s.role === "counselor"),
  };
}

export type JobPostingRow = {
  id: string;
  company: string;
  title: string;
  tags: string[];
  region: string | null;
  deadline: string | null;
  source_url: string | null;
  created_at: string;
};

export async function listJobPostings(): Promise<JobPostingRow[]> {
  const supabase = await db();
  return (unwrap(
    "job_postings",
    await supabase
      .from("job_postings")
      .select(
        "id, company, title, tags, region, deadline, source_url, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(500),
  ) ?? []) as JobPostingRow[];
}

// ═════════════ 통계 ═════════════

export async function getStatsOverview(
  fromIso: string,
  toIso: string,
): Promise<StatsOverview> {
  const supabase = await db();
  return unwrap(
    "stats_overview",
    await supabase.rpc("stats_overview", { p_from: fromIso, p_to: toIso }),
  ) as StatsOverview;
}

// ═════════════ 시스템: 작업·스위치·감사 로그 ═════════════

export type JobRunRow = {
  id: string;
  job_name: string;
  started_at: string;
  finished_at: string | null;
  processed_count: number;
  error: string | null;
  triggered_by: string | null;
  triggered_by_name: string | null;
  detail: unknown;
};

export async function listJobRuns(
  jobName: string | null,
  failedOnly: boolean,
): Promise<JobRunRow[]> {
  const supabase = await db();
  return (unwrap(
    "admin_job_runs",
    await supabase.rpc("admin_job_runs", {
      p_job_name: jobName,
      p_failed_only: failedOnly,
      p_limit: 200,
    }),
  ) ?? []) as JobRunRow[];
}

export type FeatureFlagRow = {
  name: string;
  enabled: boolean;
  updated_by: string | null;
  updated_by_name: string | null;
  updated_at: string;
};

export async function listFeatureFlags(): Promise<FeatureFlagRow[]> {
  const supabase = await db();
  return (unwrap(
    "admin_feature_flags",
    await supabase.rpc("admin_feature_flags"),
  ) ?? []) as FeatureFlagRow[];
}

export type AuditFilters = {
  action?: string;
  target?: string;
  actorId?: string;
  fromIso?: string;
  toIso?: string;
};

export type AuditLogRow = {
  id: number;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  target_id: string | null;
  detail: unknown;
  created_at: string;
};

export const AUDIT_LIMIT = 200;

/** 감사 로그 검색 (관리자 RLS: audit_logs_select_admin) */
export async function searchAuditLogs(
  filters: AuditFilters,
): Promise<AuditLogRow[]> {
  const supabase = await db();
  let q = supabase
    .from("audit_logs")
    .select("id, actor_id, action, target_id, detail, created_at")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(AUDIT_LIMIT);
  if (filters.action)
    q = q.ilike("action", `%${filters.action.replace(/[%_\\]/g, "\\$&")}%`);
  if (filters.target) q = q.eq("target_id", filters.target);
  if (filters.actorId) q = q.eq("actor_id", filters.actorId);
  if (filters.fromIso) q = q.gte("created_at", filters.fromIso);
  if (filters.toIso) q = q.lt("created_at", filters.toIso);
  const rows = (unwrap("audit_logs", await q) ?? []) as Omit<
    AuditLogRow,
    "actor_name"
  >[];
  const actorIds = [
    ...new Set(rows.map((r) => r.actor_id).filter((v): v is string => !!v)),
  ];
  const users = await inChunks<{ id: string; name: string | null }>(
    actorIds,
    (chunk) => supabase.from("users").select("id, name").in("id", chunk),
    "users",
  );
  const nameBy = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    ...r,
    actor_name: r.actor_id ? (nameBy.get(r.actor_id) ?? null) : null,
  }));
}

// ═════════════ 시스템: 운영 탭 ═════════════

export type RosterStatusRow = {
  student_no: string;
  name: string;
  dept: string;
  email_masked: string | null;
  invite_count: number;
  last_invited_at: string | null;
  invite_expires_at: string | null;
  registered_at: string | null;
  invite_requested_at: string | null;
};

export async function listRosterStatus(
  query: string | null,
  status: "unregistered" | "registered" | null,
): Promise<RosterStatusRow[]> {
  const supabase = await db();
  return (unwrap(
    "roster_invite_status",
    await supabase.rpc("roster_invite_status", {
      p_query: query,
      p_status: status,
      p_limit: 200,
    }),
  ) ?? []) as RosterStatusRow[];
}

export type NoResponseRow = {
  student_no: string;
  name: string;
  dept: string;
  email_masked: string | null;
  invite_count: number;
  last_invited_at: string | null;
};

export async function listInviteNoResponse(): Promise<NoResponseRow[]> {
  const supabase = await db();
  return (unwrap(
    "invite_no_response",
    await supabase.rpc("invite_no_response"),
  ) ?? []) as NoResponseRow[];
}

export type PendingRegistration = {
  user_id: string;
  student_no: string;
  dept: string | null;
  degree: string | null;
  grad_date: string | null;
  created_at: string;
  name: string | null;
  email: string | null;
};

/** 가입 승인 대기 (관리자: graduates·users 읽기) */
export async function listPendingRegistrations(): Promise<
  PendingRegistration[]
> {
  const supabase = await db();
  const grads = (unwrap(
    "graduates",
    await supabase
      .from("graduates")
      .select("user_id, student_no, dept, degree, grad_date, created_at")
      .eq("approval_status", "pending")
      .order("created_at")
      .limit(500),
  ) ?? []) as Omit<PendingRegistration, "name" | "email">[];
  const users = await inChunks<{
    id: string;
    name: string | null;
    email: string | null;
  }>(
    grads.map((g) => g.user_id),
    (chunk) => supabase.from("users").select("id, name, email").in("id", chunk),
    "users",
  );
  const by = new Map(users.map((u) => [u.id, u]));
  return grads.map((g) => ({
    ...g,
    name: by.get(g.user_id)?.name ?? null,
    email: by.get(g.user_id)?.email ?? null,
  }));
}

export type DepartmentRow = {
  dept: string;
  default_counselor_id: string | null;
  counselor_name: string | null;
  graduates: number;
  unassigned: number;
};

export async function listDepartments(): Promise<DepartmentRow[]> {
  const supabase = await db();
  return (unwrap("list_departments", await supabase.rpc("list_departments")) ??
    []) as DepartmentRow[];
}

export type ReassignmentRow = {
  graduate_id: string;
  name: string | null;
  dept: string | null;
  counselor_id: string | null;
  counselor_name: string | null;
  reason: "unassigned" | "counselor_inactive";
};

export async function listReassignmentQueue(): Promise<ReassignmentRow[]> {
  const supabase = await db();
  return (unwrap(
    "reassignment_queue",
    await supabase.rpc("reassignment_queue"),
  ) ?? []) as ReassignmentRow[];
}

export type SettingRow = {
  key: string;
  value: unknown;
  description: string | null;
  updated_by: string | null;
  updated_at: string;
  updated_by_name: string | null;
};

export async function listSettings(): Promise<SettingRow[]> {
  const supabase = await db();
  const rows = (unwrap(
    "settings",
    await supabase
      .from("settings")
      .select("key, value, description, updated_by, updated_at")
      .order("key"),
  ) ?? []) as Omit<SettingRow, "updated_by_name">[];
  const ids = [
    ...new Set(rows.map((r) => r.updated_by).filter((v): v is string => !!v)),
  ];
  const users = await inChunks<{ id: string; name: string | null }>(
    ids,
    (chunk) => supabase.from("users").select("id, name").in("id", chunk),
    "users",
  );
  const by = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    ...r,
    updated_by_name: r.updated_by ? (by.get(r.updated_by) ?? null) : null,
  }));
}
