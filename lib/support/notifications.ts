/**
 * 앱 안 알림함: 알림 행 → 화면에 보일 제목·본문·링크 (순수 함수).
 *
 * - type 목록은 docs/notification-types.md. 졸업생이 받는 type만 문구가 있고, 모르는 type은 기본 문구("새 소식이 있어요").
 * - payload 값(프로그램 이름, 순번, 시각)만 문구에 넣는다. 시각은 한국 시간(KST)으로 바꿔 보여 준다.
 * - 링크는 앱 안 경로만 만든다. payload의 id는 uuid 형식일 때만 경로에 넣는다.
 */
import { formatKstShort } from "@/lib/datetime";
import {
  koT,
  type Locale,
  type MessageKey,
  type MessageValues,
  type T,
} from "@/lib/i18n";
import { isUuid } from "./files";

export type NotificationRow = {
  id: string;
  type: string;
  target_id: string | null;
  payload: Record<string, unknown> | null;
  scheduled_at: string;
  read_at: string | null;
};

export type NotificationView = {
  title: string;
  body: string;
  href: string | null;
};

const BASE = "graduate.support.notifications.types";

/** 문구가 있는 type (title + body 또는 상태별 본문) */
const KNOWN_TYPES = [
  "apply_open_soon",
  "application_result",
  "application_cancelled",
  "late_cancel_penalty",
  "waitlist_moved",
  "waitlist_promoted",
  "schedule_conflict_choice",
  "confirm_due_soon",
  "confirm_expired",
  "program_changed",
  "program_cancelled",
  "next_round_open",
  "program_starting",
  "selection_result",
  "program_completed",
  "no_show_penalty",
  "appeal_answered",
  "counseling_booked",
  "counseling_approved",
  "counseling_rejected",
  "counseling_reminder_day_before",
  "counseling_reminder_hour_before",
  "counseling_cancelled",
  "counseling_cancelled_by_counselor",
  "employment_rejected",
  "registration_approved",
  "registration_rejected",
  "counselor_changed",
  "interview_result_check",
  "checkin_reminder",
  "checkin_reminder_resend",
  "recommendation_digest",
  "welcome",
] as const;

export type KnownNotificationType = (typeof KNOWN_TYPES)[number];

export function isKnownNotificationType(v: string): v is KnownNotificationType {
  return (KNOWN_TYPES as readonly string[]).includes(v);
}

const APPLICATION_TYPES = new Set([
  "application_result",
  "application_cancelled",
  "late_cancel_penalty",
  "waitlist_moved",
  "waitlist_promoted",
  "schedule_conflict_choice",
  "confirm_due_soon",
  "confirm_expired",
  "selection_result",
  "program_completed",
  "no_show_penalty",
  "appeal_answered",
]);

const PROGRAM_TYPES = new Set([
  "apply_open_soon",
  "program_changed",
  "next_round_open",
  "program_starting",
]);

/** 알림을 누르면 갈 곳 */
export function notificationHref(
  type: string,
  payload: Record<string, unknown> | null,
): string | null {
  if (APPLICATION_TYPES.has(type)) return "/applications";
  if (PROGRAM_TYPES.has(type)) {
    const id = payload?.program_id;
    return isUuid(id) ? `/programs/${id}` : "/programs";
  }
  if (type === "program_cancelled") return "/programs";
  if (type.startsWith("counseling_") || type === "counselor_changed")
    return "/counsel";
  if (type === "employment_rejected") return "/employment";
  // X4 프로그램 설문·사후관리 (제목·본문은 기본 문구)
  if (type === "program_survey" && isUuid(payload?.application_id))
    return `/surveys/${payload.application_id}`;
  if (type === "followup_due") return "/followup";
  if (
    type === "interview_result_check" ||
    type === "checkin_reminder" ||
    type === "checkin_reminder_resend"
  )
    return "/checkin";
  if (
    type === "recommendation_digest" ||
    type === "welcome" ||
    type === "registration_approved" ||
    type === "registration_rejected"
  )
    return "/home";
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

function kst(v: unknown, locale: Locale): string | null {
  const s = str(v);
  if (!s) return null;
  try {
    return formatKstShort(s, locale);
  } catch {
    return null;
  }
}

function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** 상태별 본문을 고른다: 아는 값이면 `<type>.<값>`, 아니면 null */
function variantKey(
  type: string,
  value: unknown,
  allowed: readonly string[],
): MessageKey | null {
  return typeof value === "string" && allowed.includes(value)
    ? (`${BASE}.${type}.${value}` as MessageKey)
    : null;
}

/** 알림 한 건의 제목·본문·링크. `t`는 locale이 묶인 t (기본 한국어). */
export function notificationView(
  row: NotificationRow,
  t: T = koT,
): NotificationView {
  const payload = row.payload ?? {};
  const type = row.type;
  const href = notificationHref(type, payload);
  if (!isKnownNotificationType(type)) {
    return {
      title: t(`${BASE}.fallback.title`),
      body: t(`${BASE}.fallback.body`),
      href,
    };
  }

  const values: MessageValues = {
    program:
      str(payload.program_title) ??
      t("graduate.support.notifications.programFallback"),
  };
  const waitlistNo = num(payload.waitlist_no);
  if (waitlistNo !== null) values.waitlistNo = waitlistNo;
  const when =
    kst(payload.scheduled_at, t.locale) ??
    kst(payload.apply_opens_at, t.locale);
  if (when) values.when = when;
  const due = kst(payload.confirm_due_at, t.locale);
  if (due) values.due = due;
  const reason = str(payload.reason);
  if (reason) values.reason = reason;

  let bodyKey: MessageKey | null = null;
  switch (type) {
    case "application_result":
      bodyKey = variantKey(type, payload.status, [
        "confirmed",
        "waitlisted",
        "submitted",
      ]);
      if (bodyKey?.endsWith("waitlisted") && waitlistNo === null)
        bodyKey = null;
      break;
    case "selection_result":
      bodyKey = variantKey(type, payload.result, [
        "selected",
        "waitlisted",
        "rejected",
      ]);
      if (bodyKey?.endsWith("selected") && !due) bodyKey = null;
      if (bodyKey?.endsWith("waitlisted") && waitlistNo === null)
        bodyKey = null;
      break;
    case "appeal_answered":
      bodyKey = variantKey(type, payload.decision, ["accepted", "rejected"]);
      break;
    case "counseling_booked":
      bodyKey = when
        ? payload.approval_required === true
          ? `${BASE}.counseling_booked.approval`
          : `${BASE}.counseling_booked.body`
        : null;
      break;
    case "counseling_cancelled":
      bodyKey = when
        ? payload.late === true
          ? `${BASE}.counseling_cancelled.late`
          : `${BASE}.counseling_cancelled.body`
        : null;
      break;
    case "employment_rejected":
      bodyKey = reason
        ? `${BASE}.employment_rejected.body`
        : `${BASE}.employment_rejected.noReason`;
      break;
    case "waitlist_moved":
      bodyKey = waitlistNo !== null ? `${BASE}.waitlist_moved.body` : null;
      break;
    case "waitlist_promoted":
    case "confirm_due_soon":
      bodyKey = due ? (`${BASE}.${type}.body` as MessageKey) : null;
      break;
    case "apply_open_soon":
    case "counseling_approved":
    case "counseling_reminder_day_before":
    case "counseling_reminder_hour_before":
      bodyKey = when ? (`${BASE}.${type}.body` as MessageKey) : null;
      break;
    default:
      bodyKey = `${BASE}.${type}.body` as MessageKey;
  }

  return {
    title: t(`${BASE}.${type}.title` as MessageKey),
    body: bodyKey ? t(bodyKey, values) : t(`${BASE}.fallback.body`),
    href,
  };
}
