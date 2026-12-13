/**
 * 신청 엔진 RPC 오류 코드 → 졸업생 화면 문구.
 *
 * RPC는 `raise exception '<코드>' using detail = '<값>'`으로 오류를 낸다(마이그레이션 주석).
 * supabase-js는 이것을 `{ message: 코드, details: 값, code: 'P0001' }`로 돌려준다.
 */
import { formatKstShort } from "@/lib/datetime";
import { koT, type MessageKey, type MessageValues, type T } from "@/lib/i18n";
import type { Locale } from "@/lib/locale";

/** 신청 엔진·선발 RPC가 내는 오류 코드 (supabase/migrations 주석) */
export const RPC_ERROR_CODES = [
  "not_authenticated",
  "forbidden",
  "not_registered",
  "not_found",
  "paused",
  "not_open",
  "closed",
  "approval_pending",
  "not_eligible",
  "penalized",
  "limit_exceeded",
  "schedule_conflict",
  "waitlist_full",
  "wishlist_full",
  "cancel_closed",
  "confirm_expired",
  "invalid_state",
  "invalid_input",
  "reason_required",
  "invalid_file",
  "already_lifted",
  "appeal_exists",
  // 확장(X15): 신청 남용 자동 차단 (20261217005000_ext_exceptions.sql)
  "apply_blocked",
  // 확장(X6): 서류형 프로그램은 이력서 첨부 필수 (20261218001000_ext_documents_interview.sql)
  "resume_required",
] as const;
export type RpcErrorCode = (typeof RPC_ERROR_CODES)[number];

/** 화면 쪽 오류: RPC 코드 + 계정당 속도 제한(rate_limited, detail = 다시 시도까지 초) + 연결 끊김(network) + 모르는 오류(unknown) */
export type ActionErrorCode =
  RpcErrorCode | "rate_limited" | "network" | "unknown";

export interface ActionError {
  code: ActionErrorCode;
  /** RPC DETAIL (예: 제한 종료 시각, 한도 숫자, 자격 실패 코드 목록) */
  detail: string | null;
}

export type ActionResult<T> =
  { ok: true; data: T } | { ok: false; error: ActionError };

function isRpcErrorCode(v: unknown): v is RpcErrorCode {
  return (
    typeof v === "string" && (RPC_ERROR_CODES as readonly string[]).includes(v)
  );
}

/** supabase-js 오류 객체(PostgrestError 모양)를 코드와 DETAIL로 바꾼다. 모르는 코드는 unknown. */
export function parseRpcError(error: unknown): ActionError {
  if (!error || typeof error !== "object")
    return { code: "unknown", detail: null };
  const e = error as { message?: unknown; details?: unknown };
  const message = typeof e.message === "string" ? e.message.trim() : "";
  const details =
    typeof e.details === "string" && e.details.trim() !== ""
      ? e.details.trim()
      : null;
  if (isRpcErrorCode(message)) return { code: message, detail: details };
  // fetch 자체가 실패한 경우 (supabase-js는 message에 "TypeError: fetch failed" 같은 값을 넣는다)
  if (
    /fetch failed|network|Failed to fetch|ECONNRESET|ETIMEDOUT/i.test(message)
  ) {
    return { code: "network", detail: null };
  }
  return { code: "unknown", detail: null };
}

/** DETAIL에 들어온 시각 문자열을 KST 표시로. 읽을 수 없거나 infinity면 null */
export function detailTime(
  detail: string | null,
  locale: Locale = "ko",
): string | null {
  if (!detail || /infinity/i.test(detail)) return null;
  try {
    return formatKstShort(detail, locale);
  } catch {
    return null;
  }
}

/** DETAIL에 들어온 숫자 (한도). 없으면 null */
export function detailNumber(detail: string | null): number | null {
  if (!detail) return null;
  const n = Number(detail);
  return Number.isFinite(n) ? n : null;
}

export type ErrorContext = {
  /** 어떤 동작에서 난 오류인지. not_open이 담기에서 나면 "관심 담기 시작" 시각이다. */
  action?:
    "apply" | "wishlist" | "cancel" | "confirm" | "choose" | "appeal" | "alert";
  /** not_eligible일 때 붙일 이유 문구 (화면에서 미리 계산한 것) */
  eligibilityReasons?: string[];
};

/** 오류 → 문구 키와 값. 테스트에서 키를 확인하려고 t()와 나눠 둔다. */
export function errorMessageKey(
  error: ActionError,
  ctx: ErrorContext = {},
  t: T = koT,
): { key: MessageKey; values?: MessageValues } {
  const P = "graduate.programs.errors";
  const k = (name: string) => `${P}.${name}` as MessageKey;
  const { code, detail } = error;
  switch (code) {
    case "not_authenticated":
      return { key: k("notAuthenticated") };
    case "forbidden":
      return detail === "registration_rejected"
        ? { key: k("registrationRejected") }
        : { key: k("forbidden") };
    case "not_registered":
      return { key: k("notRegistered") };
    case "not_found":
      return { key: k("notFound") };
    case "paused":
      return { key: k("paused") };
    case "not_open": {
      const at = detailTime(detail, t.locale);
      if (ctx.action === "wishlist" && at)
        return { key: k("wishNotOpen"), values: { at } };
      return at
        ? { key: k("notOpen"), values: { at } }
        : { key: k("notOpenNoDate") };
    }
    case "closed":
      return detail === "program_cancelled"
        ? { key: k("programCancelled") }
        : { key: k("closed") };
    case "approval_pending":
      return { key: k("approvalPending") };
    case "not_eligible": {
      const reasons = ctx.eligibilityReasons ?? [];
      return reasons.length > 0
        ? {
            key: k("notEligibleWithReasons"),
            values: {
              reasons: reasons.join(
                t("graduate.programs.eligibility.separator"),
              ),
            },
          }
        : { key: k("notEligible") };
    }
    case "penalized": {
      const until = detailTime(detail, t.locale);
      return until
        ? { key: k("penalized"), values: { until } }
        : { key: k("penalizedNoDate") };
    }
    case "limit_exceeded": {
      const limit = detailNumber(detail);
      return limit != null
        ? { key: k("limitExceeded"), values: { limit } }
        : { key: k("limitExceededNoNumber") };
    }
    case "schedule_conflict":
      return { key: k("scheduleConflict") };
    case "waitlist_full":
      return { key: k("waitlistFull") };
    case "wishlist_full": {
      const limit = detailNumber(detail);
      return limit != null
        ? { key: k("wishlistFull"), values: { limit } }
        : { key: k("wishlistFullNoNumber") };
    }
    case "cancel_closed":
      return { key: k("cancelClosed") };
    case "confirm_expired":
      return { key: k("confirmExpired") };
    case "invalid_state":
      return { key: k("invalidState") };
    case "invalid_input":
      return detail === "reason_too_long"
        ? { key: k("reasonTooLong") }
        : { key: k("invalidInput") };
    case "reason_required":
      return { key: k("reasonRequired") };
    case "invalid_file":
      return { key: k("invalidFile") };
    case "already_lifted":
      return { key: k("alreadyLifted") };
    case "appeal_exists":
      return { key: k("appealExists") };
    case "rate_limited": {
      const seconds = detailNumber(detail);
      return seconds != null
        ? { key: k("rateLimited"), values: { seconds } }
        : { key: k("rateLimitedNoNumber") };
    }
    case "resume_required":
      return { key: "graduate.documents.apply.requiredError" };
    case "apply_blocked": {
      const until = detailTime(detail, t.locale);
      return until
        ? { key: "graduate.exceptions.errors.applyBlocked", values: { until } }
        : { key: "graduate.exceptions.errors.applyBlockedNoDate" };
    }
    case "network":
      return { key: k("network") };
    default:
      return { key: k("unknown") };
  }
}

/** 오류 → 화면 문구 */
export function errorMessage(
  error: ActionError,
  ctx: ErrorContext = {},
  t: T = koT,
): string {
  const { key, values } = errorMessageKey(error, ctx, t);
  return t(key, values);
}

/** "대기 마감"처럼 다음 회차 알림 버튼을 함께 보여 줄 오류인지 */
export function offersNextRoundAlert(error: ActionError): boolean {
  return error.code === "waitlist_full";
}
