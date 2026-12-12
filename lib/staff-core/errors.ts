/**
 * 상담사 핵심 화면: RPC 오류 코드 → 화면 문구 키.
 *
 * DB 함수는 `raise exception '<코드>'`로 오류 코드만 메시지에 넣는다(supabase/migrations 주석).
 * supabase-js의 PostgrestError에서 코드를 꺼내 `staff.core.errors.*` 문구 키로 바꾼다.
 */
import type { MessageKey } from "@/lib/i18n";

export const STAFF_ERROR_CODES = [
  "not_authenticated",
  "forbidden",
  "invalid_input",
  "not_found",
  "not_registered",
  "invalid_state",
  "slot_taken",
  "booking_closed",
  "cancel_closed",
  "no_recipients",
  "daily_limit",
  "ai_disabled",
  "not_configured",
  "unknown",
] as const;

export type StaffErrorCode = (typeof STAFF_ERROR_CODES)[number];

export interface StaffError {
  code: StaffErrorCode;
  /** raise exception ... using detail = '...' 값 (예: invalid_state의 not_started) */
  detail: string | null;
}

/** PostgrestError 모양 (supabase-js). 네트워크 오류면 message만 있다. */
export interface RpcErrorLike {
  message?: string | null;
  code?: string | null;
  details?: string | null;
}

const KNOWN = new Set<string>(STAFF_ERROR_CODES);

/** RPC 오류에서 코드를 꺼낸다. 모르는 오류는 unknown. */
export function rpcErrorCode(
  error: RpcErrorLike | null | undefined,
): StaffError {
  if (!error) return { code: "unknown", detail: null };
  const message = (error.message ?? "").trim();
  const detail = error.details?.trim() || null;
  if (KNOWN.has(message)) {
    return { code: message as StaffErrorCode, detail };
  }
  // 실행 권한이 없는 함수(42501), RLS 거부
  if (error.code === "42501" || /permission denied/i.test(message)) {
    return { code: "forbidden", detail: null };
  }
  // JWT 만료·로그인 없음
  if (error.code === "PGRST301" || /JWT/i.test(message)) {
    return { code: "not_authenticated", detail: null };
  }
  // 형식이 틀린 uuid·날짜 등
  if (
    error.code === "22P02" ||
    error.code === "22007" ||
    error.code === "22008"
  ) {
    return { code: "invalid_input", detail: null };
  }
  return { code: "unknown", detail: null };
}

const ERROR_KEYS: Record<StaffErrorCode, MessageKey> = {
  not_authenticated: "staff.core.errors.not_authenticated",
  forbidden: "staff.core.errors.forbidden",
  invalid_input: "staff.core.errors.invalid_input",
  not_found: "staff.core.errors.not_found",
  not_registered: "staff.core.errors.not_registered",
  invalid_state: "staff.core.errors.invalid_state",
  slot_taken: "staff.core.errors.slot_taken",
  booking_closed: "staff.core.errors.booking_closed",
  cancel_closed: "staff.core.errors.cancel_closed",
  no_recipients: "staff.core.errors.no_recipients",
  daily_limit: "staff.core.errors.daily_limit",
  ai_disabled: "staff.core.errors.ai_disabled",
  not_configured: "staff.core.errors.not_configured",
  unknown: "staff.core.errors.unknown",
};

/** 코드와 detail이 함께 있을 때 더 구체적인 문구 */
const DETAIL_KEYS: Partial<Record<string, MessageKey>> = {
  "invalid_state:not_started": "staff.core.errors.notStarted",
  "invalid_state:slot_started": "staff.core.errors.slotStarted",
  "invalid_input:template": "staff.core.errors.badTemplate",
  "invalid_input:filter": "staff.core.errors.badFilter",
  "invalid_input:rule": "staff.core.errors.badRule",
};

export function errorMessageKey(error: StaffError): MessageKey {
  if (error.detail) {
    const specific = DETAIL_KEYS[`${error.code}:${error.detail}`];
    if (specific) return specific;
  }
  return ERROR_KEYS[error.code];
}
