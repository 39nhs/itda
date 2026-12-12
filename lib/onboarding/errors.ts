/**
 * RPC·Supabase Auth 오류 → 화면 문구 변환표 (가입·로그인·체크인·홈).
 *
 * - RPC는 `raise exception '<코드>' using detail = '<세부>'`로 오류를 낸다. PostgREST 오류의 message가 코드,
 *   details가 세부다 (supabase/migrations 각 함수 위 주석 참고).
 * - Supabase Auth 오류는 `code`(예: invalid_credentials)를 먼저 보고, 없으면 HTTP 상태와 메시지로 판단한다.
 * - 모르는 오류는 일반 문구로 바꾸고, 원래 메시지는 화면에 내보내지 않는다.
 */
import { koT, type MessageKey, type MessageValues, type T } from "@/lib/i18n";

/** 가입·체크인·추천 RPC가 내는 오류 코드 (supabase/migrations 주석) */
export const RPC_ERROR_CODES = [
  "not_authenticated",
  "forbidden",
  "invalid_input",
  "already_registered",
  "roster_not_found",
  "not_registered",
  "invalid_answer",
  "not_found",
] as const;
export type RpcErrorCode = (typeof RPC_ERROR_CODES)[number];

export type RpcErrorLike = {
  message?: string | null;
  details?: string | null;
  code?: string | null;
};

export type ParsedRpcError = {
  /** 알려진 코드, 아니면 "unknown" */
  code: RpcErrorCode | "unknown";
  /** detail (예: identity_mismatch, email_mismatch, 가린 이메일, 체크인 문항 키) */
  detail: string | null;
};

function isRpcErrorCode(v: string): v is RpcErrorCode {
  return (RPC_ERROR_CODES as readonly string[]).includes(v);
}

/** PostgREST 오류에서 코드와 세부를 꺼낸다. */
export function parseRpcError(
  error: RpcErrorLike | null | undefined,
): ParsedRpcError {
  const message = (error?.message ?? "").trim();
  const detail = (error?.details ?? "").trim() || null;
  if (isRpcErrorCode(message)) return { code: message, detail };
  return { code: "unknown", detail: null };
}

export type ErrorMessage = { key: MessageKey; values?: MessageValues };

/** 가린 이메일 모양인지 (예: a***@example.com). 아니면 화면에 넣지 않는다. */
export function isMaskedEmail(v: string | null): v is string {
  return v !== null && /^[^\s@*]\*{3}@[^\s@]+$/.test(v);
}

/** RPC 오류 코드 → 문구 키 */
export function rpcErrorMessage(parsed: ParsedRpcError): ErrorMessage {
  const { code, detail } = parsed;
  switch (code) {
    case "not_authenticated":
      return { key: "graduate.onboarding.errors.notAuthenticated" };
    case "forbidden":
      return { key: "graduate.onboarding.errors.forbidden" };
    case "invalid_input":
      return detail === "email_mismatch"
        ? { key: "graduate.onboarding.errors.emailMismatch" }
        : { key: "graduate.onboarding.errors.invalidInput" };
    case "already_registered":
      return isMaskedEmail(detail)
        ? {
            key: "graduate.onboarding.errors.alreadyRegisteredWithEmail",
            values: { email: detail },
          }
        : { key: "graduate.onboarding.errors.alreadyRegistered" };
    case "roster_not_found":
      // 오류로 오는 roster_not_found는 학번은 명단에 있는데 이름·생년월일이 다른 경우다(identity_mismatch).
      // 학번이 명단에 없으면 오류가 아니라 결과의 code로 온다(승인 대기 가입).
      return { key: "graduate.onboarding.errors.rosterMismatch" };
    case "not_registered":
      return { key: "graduate.onboarding.errors.notRegistered" };
    case "invalid_answer":
      return { key: "graduate.onboarding.errors.invalidAnswer" };
    case "not_found":
      return { key: "graduate.onboarding.errors.notFound" };
    default:
      return { key: "graduate.onboarding.errors.generic" };
  }
}

/** 본인 확인 실패로 세는 오류인지 (3회 실패 10분 잠금 안내용) */
export function isIdentityFailure(parsed: ParsedRpcError): boolean {
  return parsed.code === "roster_not_found" || parsed.code === "invalid_input";
}

export type AuthErrorLike = {
  code?: string | null;
  status?: number | null;
  message?: string | null;
  name?: string | null;
};

/** Supabase Auth 오류 → 문구 키 */
export function authErrorMessage(
  error: AuthErrorLike | null | undefined,
): ErrorMessage {
  const code = error?.code ?? "";
  const message = (error?.message ?? "").toLowerCase();
  switch (code) {
    case "invalid_credentials":
      return { key: "graduate.onboarding.errors.invalidCredentials" };
    case "email_not_confirmed":
      return { key: "graduate.onboarding.errors.emailNotConfirmed" };
    case "user_already_exists":
    case "email_exists":
      return { key: "graduate.onboarding.errors.userExists" };
    case "otp_expired":
    case "otp_disabled":
      return { key: "graduate.onboarding.errors.otpInvalid" };
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
    case "over_sms_send_rate_limit":
      return { key: "graduate.onboarding.errors.rateLimited" };
    case "weak_password":
      return { key: "graduate.onboarding.errors.weakPassword" };
    case "same_password":
      return { key: "graduate.onboarding.errors.samePassword" };
    case "session_not_found":
    case "session_expired":
    case "refresh_token_not_found":
      return { key: "graduate.onboarding.errors.sessionMissing" };
    case "email_address_invalid":
    case "validation_failed":
      return { key: "graduate.onboarding.errors.invalidInput" };
  }
  // code가 없는 예전 서버: 상태와 메시지로 판단
  if (error?.status === 429)
    return { key: "graduate.onboarding.errors.rateLimited" };
  if (message.includes("invalid login credentials"))
    return { key: "graduate.onboarding.errors.invalidCredentials" };
  if (message.includes("email not confirmed"))
    return { key: "graduate.onboarding.errors.emailNotConfirmed" };
  if (message.includes("already registered"))
    return { key: "graduate.onboarding.errors.userExists" };
  if (message.includes("token has expired") || message.includes("invalid"))
    return { key: "graduate.onboarding.errors.otpInvalid" };
  return { key: "graduate.onboarding.errors.generic" };
}

/** 문구 키를 실제 문장으로 */
export function messageText(m: ErrorMessage, t: T = koT): string {
  return t(m.key, m.values);
}
