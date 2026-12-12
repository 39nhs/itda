/**
 * RPC 오류 코드 → 화면 문구 (상담사 운영·관리자 화면).
 *
 * DB 함수는 `raise exception '<코드>'`로 오류 코드만 메시지에 넣고, 자세한 값은 DETAIL에 둔다.
 * supabase-js의 PostgrestError는 message = 코드, details = DETAIL이다.
 */
import { t, type MessageKey, type MessageValues } from "@/lib/i18n";

export type RpcErrorLike =
  | { message?: string | null; details?: string | null; code?: string | null }
  | null
  | undefined;

/** 오류 코드 → 문구 키. 표에 없는 코드는 "unknown" 문구를 쓴다. */
export const RPC_ERROR_MESSAGES = {
  not_authenticated: "staff.ops.errors.not_authenticated",
  forbidden: "staff.ops.errors.forbidden",
  not_found: "staff.ops.errors.not_found",
  invalid_input: "staff.ops.errors.invalid_input",
  invalid_state: "staff.ops.errors.invalid_state",
  reason_required: "staff.ops.errors.reason_required",
  // 선발 (20261215002000_selection.sql)
  invalid_selection_type: "staff.ops.errors.invalid_selection_type",
  program_cancelled: "staff.ops.errors.program_cancelled",
  not_closed: "staff.ops.errors.not_closed",
  already_published: "staff.ops.errors.already_published",
  invalid_status: "staff.ops.errors.invalid_status",
  not_drafted: "staff.ops.errors.not_drafted",
  draft_stale: "staff.ops.errors.draft_stale",
  over_capacity: "staff.ops.errors.over_capacity",
  no_selection: "staff.ops.errors.no_selection",
  invalid_transition: "staff.ops.errors.invalid_transition",
  not_started: "staff.ops.errors.not_started",
  invalid_decision: "staff.ops.errors.invalid_decision",
  already_answered: "staff.ops.errors.already_answered",
  not_supported: "staff.ops.errors.not_supported",
  // 프로그램 관리 (20261215001000_program_apply_engine.sql)
  register_too_late: "staff.ops.errors.register_too_late",
  open_time_conflict: "staff.ops.errors.open_time_conflict",
  invalid_change: "staff.ops.errors.invalid_change",
} as const satisfies Record<string, MessageKey>;

export type RpcErrorCode = keyof typeof RPC_ERROR_MESSAGES;

/** DETAIL에 따라 더 구체적인 문구를 쓰는 경우 ("코드:DETAIL" → 문구 키) */
const DETAIL_MESSAGES: Record<string, MessageKey> = {
  "invalid_change:after_open": "staff.ops.errors.invalid_change_after_open",
  "invalid_change:open_in_past": "staff.ops.errors.invalid_change_open_in_past",
  "invalid_input:self": "staff.ops.errors.invalid_input_self",
  "invalid_input:unknown_key": "staff.ops.errors.invalid_input_unknown_key",
  "invalid_input:type_mismatch": "staff.ops.errors.invalid_input_type_mismatch",
  "invalid_input:negative": "staff.ops.errors.invalid_input_negative",
  "invalid_input:keys_mismatch": "staff.ops.errors.invalid_input_type_mismatch",
  "invalid_input:counselor": "staff.ops.errors.invalid_input_counselor",
  "invalid_state:cancelled": "staff.ops.errors.program_cancelled",
};

function isKnownCode(code: string): code is RpcErrorCode {
  return Object.hasOwn(RPC_ERROR_MESSAGES, code);
}

/** 오류에서 코드만 뽑는다. 모르는 모양이면 "unknown". */
export function rpcErrorCode(error: RpcErrorLike | unknown): string {
  if (!error || typeof error !== "object") return "unknown";
  const message = (error as { message?: unknown }).message;
  if (typeof message !== "string") return "unknown";
  const code = message.trim();
  return /^[a-z_]+$/.test(code) ? code : "unknown";
}

/** 오류를 화면 문구로 바꾼다. register_too_late·over_capacity는 DETAIL 숫자를 문구에 넣는다. */
export function rpcErrorMessage(error: RpcErrorLike | unknown): string {
  const code = rpcErrorCode(error);
  const details =
    error && typeof error === "object"
      ? (error as { details?: unknown }).details
      : undefined;
  const detail = typeof details === "string" ? details.trim() : "";

  const specific = DETAIL_MESSAGES[`${code}:${detail}`];
  if (specific) return t(specific);

  if (!isKnownCode(code)) return t("staff.ops.errors.unknown");
  const values: MessageValues = {};
  if (code === "register_too_late") values.days = detail || "7";
  if (code === "over_capacity") values.detail = detail;
  return t(RPC_ERROR_MESSAGES[code], values);
}

/** 서버 액션이 화면에 돌려주는 결과 모양 */
export type ActionResult<T = undefined> =
  | { ok: true; message?: string; data?: T }
  | { ok: false; message: string; fieldErrors?: Record<string, string> };

export function failure(
  message: string,
  fieldErrors?: Record<string, string>,
): ActionResult<never> {
  return { ok: false, message, fieldErrors };
}
