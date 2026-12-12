import "server-only";

/**
 * X14 운영 고도화 화면의 DB 읽기. 요청한 사용자의 세션으로 읽는다(RPC 안에서 관리자 확인).
 * cookies()를 읽으므로 이 함수를 쓰는 컴포넌트는 <Suspense> 안에 둔다 (cacheComponents).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { StaffOpsDataError } from "@/lib/data/staff-ops";
import {
  SITE_STATUS_OFF,
  parseSiteStatus,
  type SiteStatus,
} from "@/lib/ext-ops/site-gate";
import { parseCalendar, type AnnualCalendar } from "@/lib/ext-ops/calendar";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

type PgResult<T> = { data: T | null; error: { message: string } | null };

function unwrap<T>(source: string, res: PgResult<T>): T {
  if (res.error) throw new StaffOpsDataError(res.error.message, source);
  return res.data as T;
}

async function db(): Promise<SupabaseClient> {
  return createServerSupabaseClient();
}

// ─────────────── 점검 모드 (누구나) ───────────────

/** 점검·대기열 상태. Supabase가 없거나 읽지 못하면 꺼짐. */
export async function readSiteStatus(): Promise<SiteStatus> {
  if (!isSupabaseConfigured()) return SITE_STATUS_OFF;
  try {
    const { data, error } = await (await db()).rpc("site_status");
    return error ? SITE_STATUS_OFF : parseSiteStatus(data);
  } catch {
    return SITE_STATUS_OFF;
  }
}

/** 신청 기능을 막았는가 (점검 범위 apply 또는 all) */
export async function isApplyBlocked(): Promise<boolean> {
  const s = await readSiteStatus();
  return s.maintenance.scope !== "off";
}

// ─────────────── 공지 배너 (로그인한 사용자) ───────────────

export type ActiveNotice = {
  id: string;
  body: string;
  tone: "info" | "warning";
  starts_at: string;
  ends_at: string;
};

export async function listActiveNotices(): Promise<ActiveNotice[]> {
  if (!isSupabaseConfigured()) return [];
  try {
    const { data, error } = await (await db()).rpc("active_notice_banners");
    return error ? [] : ((data ?? []) as ActiveNotice[]);
  } catch {
    return [];
  }
}

// ─────────────── 관리자 ───────────────

export type JobStatusRow = {
  job_name: string;
  last_run_at: string | null;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  errors_recent: number;
  running: boolean;
};

export type SystemStatus = {
  checked_at: string;
  window_hours: number;
  db: { ok: boolean; last_write_at: string | null };
  mail: {
    last_sent_at: string | null;
    sent_recent: number;
    failed_recent: number;
    bounced_recent: number;
    pending: number;
    overdue: number;
  };
  ai: {
    last_call_at: string | null;
    calls_recent: number;
    tokens_recent: number;
    summary_enabled: boolean;
    reason_enabled: boolean;
  };
  jobs: JobStatusRow[];
};

export async function getSystemStatus(): Promise<SystemStatus> {
  return unwrap(
    "admin_system_status",
    await (await db()).rpc("admin_system_status"),
  ) as SystemStatus;
}

export type MailQueueRow = {
  id: string;
  user_id: string;
  user_name: string | null;
  email_masked: string | null;
  role: string;
  type: string;
  channel: string;
  status: "pending" | "failed" | "sent" | "skipped";
  status_reason: string | null;
  retry_count: number;
  scheduled_at: string;
  sent_at: string | null;
  bounced_at: string | null;
  created_at: string;
};

export type MailFilter = "pending" | "failed" | "bounced" | null;

export async function listMailQueue(
  filter: MailFilter,
): Promise<MailQueueRow[]> {
  return (
    unwrap(
      "admin_mail_queue",
      await (
        await db()
      ).rpc("admin_mail_queue", {
        p_status: filter,
        p_limit: 200,
      }),
    ) ?? []
  );
}

export type BouncedAddressRow = {
  user_id: string;
  user_name: string | null;
  email_masked: string | null;
  role: string;
  bounce_count: number;
  last_bounced_at: string;
  last_reason: string | null;
  needs_check: boolean;
};

export async function listBouncedAddresses(): Promise<BouncedAddressRow[]> {
  return (
    unwrap(
      "admin_bounced_addresses",
      await (await db()).rpc("admin_bounced_addresses", { p_limit: 200 }),
    ) ?? []
  );
}

export type NoticeRow = {
  id: string;
  body: string;
  audience: "graduate" | "staff" | "all";
  tone: "info" | "warning";
  starts_at: string;
  ends_at: string;
  created_by_name: string | null;
  updated_at: string;
};

export async function listNotices(): Promise<NoticeRow[]> {
  return (
    unwrap(
      "admin_notice_banners",
      await (await db()).rpc("admin_notice_banners"),
    ) ?? []
  );
}

export type TemplateOverrideRow = {
  type: string;
  subject: string;
  body: string;
  updated_by_name: string | null;
  updated_at: string;
};

export async function listTemplateOverrides(): Promise<TemplateOverrideRow[]> {
  return (
    unwrap(
      "admin_notification_templates",
      await (await db()).rpc("admin_notification_templates"),
    ) ?? []
  );
}

export type ChangelogRow = {
  id: string;
  version: string;
  released_on: string;
  title: string;
  body: string;
  created_by_name: string | null;
  updated_at: string;
};

export async function listChangelog(): Promise<ChangelogRow[]> {
  return (
    unwrap(
      "admin_changelog",
      await (await db()).rpc("admin_changelog", { p_limit: 100 }),
    ) ?? []
  );
}

/** 운영 고도화 설정값 (settings는 직원이 읽을 수 있다) */
export async function getOpsSettings(): Promise<{
  maintenance: SiteStatus["maintenance"];
  queue: Record<string, unknown>;
  queueEnabled: boolean;
  calendar: AnnualCalendar;
}> {
  const supabase = await db();
  const [settings, flag] = await Promise.all([
    supabase
      .from("settings")
      .select("key, value")
      .in("key", ["ops.maintenance", "ops.queue", "ops.annual_calendar"]),
    supabase.rpc("admin_feature_flags"),
  ]);
  const rows = unwrap("settings", settings) as {
    key: string;
    value: unknown;
  }[];
  const flags = unwrap("admin_feature_flags", flag) as {
    name: string;
    enabled: boolean;
  }[];
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  const status = parseSiteStatus({ maintenance: get("ops.maintenance") });
  return {
    maintenance: status.maintenance,
    queue: (get("ops.queue") as Record<string, unknown>) ?? {},
    queueEnabled: flags.some((f) => f.name === "apply_queue" && f.enabled),
    calendar: parseCalendar(get("ops.annual_calendar")),
  };
}

export type CleanupRun = {
  id: string;
  job_name: string;
  started_at: string;
  finished_at: string | null;
  processed_count: number;
  error: string | null;
  detail: Record<string, unknown> | null;
};

/** 데이터 정리 작업 두 개의 최근 실행 (결과 보고) */
export async function listCleanupRuns(): Promise<CleanupRun[]> {
  const supabase = await db();
  const [a, b] = await Promise.all(
    ["purge_expired_invites", "purge_expired_data"].map(async (name) =>
      unwrap(
        "admin_job_runs",
        await supabase.rpc("admin_job_runs", {
          p_job_name: name,
          p_failed_only: false,
          p_limit: 6,
        }),
      ),
    ),
  );
  return [...((a ?? []) as CleanupRun[]), ...((b ?? []) as CleanupRun[])].sort(
    (x, y) => Date.parse(y.started_at) - Date.parse(x.started_at),
  );
}

// ─────────────── 졸업생 화면 보기 ───────────────

export type GraduateView = {
  started_at: string;
  reason: string | null;
  profile: {
    name: string | null;
    dept: string | null;
    status: string;
    approval_status: string;
    next_checkin_at: string | null;
    consent_at: string | null;
  } | null;
  latest_checkin: {
    status: string;
    stage: string | null;
    desired_jobs: string[];
    needs: string[];
    created_at: string;
  } | null;
  applications: {
    program_title: string;
    status: string;
    applied_at: string | null;
    waitlist_no: number | null;
    confirm_due_at: string | null;
  }[];
  wishlists: { program_title: string; apply_opens_at: string | null }[];
  recommendations: {
    item_type: string;
    title: string | null;
    reason: string | null;
  }[];
  counseling: {
    scheduled_at: string | null;
    channel: string | null;
    status: string;
  }[];
  employments: {
    company: string;
    job_title: string | null;
    start_date: string | null;
    verified: boolean;
    end_date: string | null;
  }[];
  notifications: {
    type: string;
    channel: string;
    status: string;
    created_at: string;
    read_at: string | null;
  }[];
};

export async function getGraduateView(
  graduateId: string,
  viewId: number,
): Promise<GraduateView> {
  return unwrap(
    "admin_graduate_view",
    await (
      await db()
    ).rpc("admin_graduate_view", {
      p_graduate_id: graduateId,
      p_view_id: viewId,
    }),
  ) as GraduateView;
}
