/**
 * 졸업생 지원 화면의 RPC 오류 코드 → 화면 문구.
 *
 * RPC는 `raise exception '<코드>'`로 오류를 낸다 (메시지에 코드만, 자세한 내용은 detail).
 * supabase-js는 이를 `{ message: '<코드>', details: '<detail>', code: 'P0001' }`로 돌려준다.
 * 코드 목록: supabase/migrations/20261215004000_staff_backend.sql, 20261215003000_graduate_backend.sql,
 * 20261216003000_graduate_support.sql 각 함수 위 주석.
 */
import { koT, type MessageKey, type T } from "@/lib/i18n";

export const SUPPORT_ERROR_CODES = [
  "not_authenticated",
  "forbidden",
  "not_registered",
  "invalid_input",
  "not_found",
  "invalid_state",
  "slot_taken",
  "booking_closed",
  "cancel_closed",
] as const;

export type SupportErrorCode = (typeof SUPPORT_ERROR_CODES)[number];

/** 오류 코드 → 문구 키. 표에 없는 코드는 unknown */
export const SUPPORT_ERROR_MESSAGES: Record<
  SupportErrorCode | "not_my_counselor" | "unknown",
  MessageKey
> = {
  not_authenticated: "graduate.support.errors.not_authenticated",
  forbidden: "graduate.support.errors.forbidden",
  not_my_counselor: "graduate.support.errors.not_my_counselor",
  not_registered: "graduate.support.errors.not_registered",
  invalid_input: "graduate.support.errors.invalid_input",
  not_found: "graduate.support.errors.not_found",
  invalid_state: "graduate.support.errors.invalid_state",
  slot_taken: "graduate.support.errors.slot_taken",
  booking_closed: "graduate.support.errors.booking_closed",
  cancel_closed: "graduate.support.errors.cancel_closed",
  unknown: "graduate.support.errors.unknown",
};

export type RpcErrorLike = {
  message?: string | null;
  details?: string | null;
  code?: string | null;
};

export function isSupportErrorCode(v: unknown): v is SupportErrorCode {
  return (
    typeof v === "string" &&
    (SUPPORT_ERROR_CODES as readonly string[]).includes(v)
  );
}

/** supabase 오류에서 코드만 꺼낸다. 모르는 오류(네트워크, 권한 거부 등)는 null */
export function rpcErrorCode(
  error: RpcErrorLike | null | undefined,
): SupportErrorCode | null {
  const message = error?.message?.trim();
  return isSupportErrorCode(message) ? message : null;
}

/**
 * 오류 → 문구 키. 담당이 아닌 상담사의 슬롯을 고른 경우(forbidden, detail not_my_counselor)는 따로 안내한다.
 * 오류가 없으면 null.
 */
export function supportErrorMessageKey(
  error: RpcErrorLike | null | undefined,
): MessageKey | null {
  if (!error) return null;
  const code = rpcErrorCode(error);
  if (code === "forbidden" && error.details?.trim() === "not_my_counselor") {
    return SUPPORT_ERROR_MESSAGES.not_my_counselor;
  }
  // X6: 상담사 모의면접은 한 달 2회 (20261218001000_ext_documents_interview.sql 트리거)
  if (
    code === "invalid_state" &&
    error.details?.trim() === "mock_interview_limit"
  ) {
    return "graduate.documents.interview.counselorLimitError";
  }
  return SUPPORT_ERROR_MESSAGES[code ?? "unknown"];
}

// ───────────── 서버 액션 결과 ─────────────

/** 서버 액션이 돌려주는 값. 실패하면 화면에 그대로 보일 문구를 담는다. */
export type ActionResult<T = null> =
  | { ok: true; data: T }
  | { ok: false; message: string; code: SupportErrorCode | null };

/** RPC 오류 → 실패 결과. `t`는 요청 locale이 묶인 t (서버 액션에서 `await getT()`). 기본 한국어. */
export function errorResult(
  error: RpcErrorLike | null | undefined,
  t: T = koT,
): {
  ok: false;
  message: string;
  code: SupportErrorCode | null;
} {
  const key = supportErrorMessageKey(error) ?? SUPPORT_ERROR_MESSAGES.unknown;
  return { ok: false, message: t(key), code: rpcErrorCode(error) };
}

/** 입력 검사 실패 (RPC를 부르기 전). `t`는 요청 locale이 묶인 t. 기본 한국어. */
export function invalidResult(
  key: MessageKey = SUPPORT_ERROR_MESSAGES.invalid_input,
  values?: Record<string, string | number>,
  t: T = koT,
): { ok: false; message: string; code: SupportErrorCode | null } {
  return { ok: false, message: t(key, values), code: "invalid_input" };
}
