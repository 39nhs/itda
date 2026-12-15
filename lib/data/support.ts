import "server-only";

/**
 * 졸업생 지원 화면(상담 예약·취업 소식·알림함·설정·도움말)의 DB 읽기.
 *
 * - 사용자 데이터는 로그인한 사용자의 세션(RLS)으로 읽는다. 상태 변경은 각 화면의 서버 액션이 RPC로 한다.
 * - 규칙 숫자(settings)만 졸업생이 RLS로 읽을 수 없어 service role로 정해 둔 키만 읽는다.
 * - `cookies()`를 읽으므로 부르는 컴포넌트는 `<Suspense>` 안에 둔다 (cacheComponents).
 */
import { INBOX_VISIBLE_FILTER } from "@/lib/support/inbox";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { MessageKey } from "@/lib/i18n";
import type { BookingOptions, MySession } from "@/lib/support/counsel";
import type { EmploymentRow } from "@/lib/support/employment";
import { supportErrorMessageKey } from "@/lib/support/errors";
import type { NotificationRow } from "@/lib/support/notifications";
import {
  normalizeConsent,
  toPrefsMap,
  type ConsentMap,
  type PrefsMap,
} from "@/lib/support/prefs";
import {
  RULE_FALLBACKS,
  RULE_SETTING_KEYS,
  parseRuleSettings,
  type RuleNumbers,
} from "@/lib/support/rules";

export type Loaded<T> =
  ({ ok: true } & T) | { ok: false; messageKey: MessageKey };

function failed(error: unknown): { ok: false; messageKey: MessageKey } {
  console.error("[support] DB 읽기 실패", error);
  return {
    ok: false,
    messageKey:
      supportErrorMessageKey(error as { message?: string; details?: string }) ??
      "graduate.support.errors.unknown",
  };
}

// ───────────── 규칙 숫자 (settings) ─────────────

/**
 * 화면에 넣을 규칙 숫자 (참여 확정 시간, 선발형 동시 신청 수, 자유 취소 일수, 상담 공개 주 수 등).
 * 로그인 없이 보는 도움말에서도 쓰므로 세션이 아니라 service role로 정해 둔 키만 읽는다.
 * 읽지 못하면 settings 기본 행과 같은 대체값을 쓴다.
 */
export async function getRuleNumbers(): Promise<RuleNumbers> {
  if (!isSupabaseConfigured() || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { ...RULE_FALLBACKS };
  }
  try {
    const { data, error } = await createServiceRoleClient()
      .from("settings")
      .select("key, value")
      .in("key", Object.values(RULE_SETTING_KEYS));
    if (error) throw error;
    return parseRuleSettings(data);
  } catch (error) {
    console.error("[support] 규칙 설정값을 읽지 못해 기본값을 씁니다", error);
    return { ...RULE_FALLBACKS };
  }
}

// ───────────── 상담 예약 ─────────────

/** 예약 화면: 빈 시간(또는 "오늘 연락드릴게요")과 내 예약 */
export async function getCounselPageData(): Promise<
  Loaded<{ options: BookingOptions; sessions: MySession[] }>
> {
  const supabase = await createServerSupabaseClient();
  const [options, sessions] = await Promise.all([
    supabase.rpc("counseling_booking_options"),
    supabase.rpc("my_counseling_sessions"),
  ]);
  if (options.error) return failed(options.error);
  if (sessions.error) return failed(sessions.error);
  const opts = options.data as BookingOptions;
  return {
    ok: true,
    options: { ...opts, slots: opts.slots ?? [] },
    sessions: (sessions.data ?? []) as MySession[],
  };
}

// ───────────── 취업 소식 ─────────────

export async function getMyEmployments(
  userId: string,
): Promise<Loaded<{ rows: EmploymentRow[] }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("employments")
    .select(
      "id, company, job_title, start_date, verified_at, rejected_at, reject_reason, end_date, created_at",
    )
    .eq("graduate_id", userId)
    .order("created_at", { ascending: false });
  if (error) return failed(error);
  return { ok: true, rows: (data ?? []) as EmploymentRow[] };
}

// ───────────── 알림함 ─────────────

/** 알림함에 보일 개수 (최신순) */
export const NOTIFICATION_PAGE_SIZE = 50;

/**
 * 알림함: 예약 시각이 지난 본인 알림, 최신순.
 * 본인이 끈 종류·연락 중단·취소된 상담의 리마인드처럼 건너뛴 것은 보이지 않는다.
 * 메일을 보낼 수단이 없어 건너뛴 것은 보인다 (lib/support/inbox.ts).
 * (mark_notifications_read의 안 읽은 수와 같은 기준)
 */
export async function getMyNotifications(
  userId: string,
  now: Date,
): Promise<Loaded<{ rows: NotificationRow[] }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("notifications")
    .select("id, type, target_id, payload, scheduled_at, read_at")
    .eq("user_id", userId)
    .or(INBOX_VISIBLE_FILTER)
    .lte("scheduled_at", now.toISOString())
    .order("scheduled_at", { ascending: false })
    .limit(NOTIFICATION_PAGE_SIZE);
  if (error) return failed(error);
  return { ok: true, rows: (data ?? []) as NotificationRow[] };
}

// ───────────── 설정 ─────────────

export type MySettings = {
  prefs: PrefsMap;
  consentAt: string | null;
  consent: ConsentMap;
  status: string | null;
};

export async function getMySettings(
  userId: string,
): Promise<Loaded<{ settings: MySettings }>> {
  const supabase = await createServerSupabaseClient();
  const [grad, prefs] = await Promise.all([
    supabase
      .from("graduates")
      .select("consent_at, consent_optional, status")
      .eq("user_id", userId)
      .maybeSingle(),
    supabase
      .from("notification_prefs")
      .select("type, enabled")
      .eq("user_id", userId),
  ]);
  if (grad.error) return failed(grad.error);
  if (prefs.error) return failed(prefs.error);
  if (!grad.data) {
    return { ok: false, messageKey: "graduate.support.errors.not_registered" };
  }
  return {
    ok: true,
    settings: {
      prefs: toPrefsMap(prefs.data ?? []),
      consentAt: (grad.data.consent_at as string | null) ?? null,
      consent: normalizeConsent(grad.data.consent_optional),
      status: (grad.data.status as string | null) ?? null,
    },
  };
}
