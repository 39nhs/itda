/**
 * 예외 처리 확장(X15) RPC 오류 → 화면 문구.
 * 이 확장에서 새로 생긴 코드·DETAIL은 staff.exceptions.errors.*, 나머지는 상담사 운영 화면 표(rpcErrorMessage)를 쓴다.
 * 졸업생 화면의 선발 결과 이의 신청 오류는 graduate.exceptions.resultAppeal.errors.*.
 */
import { t, type MessageKey, koT, type T } from "@/lib/i18n";
import { rpcErrorCode, rpcErrorMessage } from "@/lib/staff-ops/errors";

const STAFF: Record<string, MessageKey> = {
  not_published: "staff.exceptions.errors.not_published",
  program_started: "staff.exceptions.errors.program_started",
  appeal_closed: "staff.exceptions.errors.appeal_closed",
  appeal_exists: "staff.exceptions.errors.appeal_exists",
  not_registered: "staff.exceptions.errors.not_registered",
  "invalid_input:thresholds": "staff.exceptions.errors.invalid_thresholds",
  "invalid_input:reason_code": "staff.exceptions.errors.invalid_reason_code",
  "invalid_input:reason_required": "staff.exceptions.errors.reason_too_short",
  "invalid_input:reason_too_long": "staff.exceptions.errors.reason_too_long",
};

function detailOf(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const d = (error as { details?: unknown }).details;
  return typeof d === "string" ? d.trim() : "";
}

/** 상담사·관리자 화면 문구 */
export function exceptionsErrorMessage(error: unknown): string {
  const code = rpcErrorCode(error);
  const key = STAFF[`${code}:${detailOf(error)}`] ?? STAFF[code];
  return key ? t(key) : rpcErrorMessage(error);
}

const GRADUATE: Record<string, MessageKey> = {
  appeal_exists: "graduate.exceptions.resultAppeal.errors.appealExists",
  appeal_closed: "graduate.exceptions.resultAppeal.errors.appealClosed",
  invalid_state: "graduate.exceptions.resultAppeal.errors.invalidState",
  not_published: "graduate.exceptions.resultAppeal.errors.notPublished",
  reason_required: "graduate.exceptions.resultAppeal.errors.reasonRequired",
  "invalid_input:reason_too_long":
    "graduate.exceptions.resultAppeal.errors.reasonTooLong",
  not_found: "graduate.exceptions.resultAppeal.errors.notFound",
  rate_limited: "graduate.exceptions.resultAppeal.errors.rateLimited",
};

/** 졸업생 화면: 선발 결과 이의 신청 오류 문구 */
export function resultAppealErrorMessage(error: unknown, tr: T = koT): string {
  const code = rpcErrorCode(error);
  const key = GRADUATE[`${code}:${detailOf(error)}`] ?? GRADUATE[code];
  return tr(key ?? "graduate.exceptions.resultAppeal.errors.unknown");
}
