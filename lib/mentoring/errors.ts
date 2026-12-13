/**
 * 멘토링 RPC 오류 코드 → 졸업생 화면 문구 (graduate.mentoring.errors.*).
 * invalid_input은 detail(칸 이름)에 맞는 문구를 쓴다.
 */
import { t, type MessageKey } from "@/lib/i18n";
import { FIELD_NAMES, type FieldName } from "./form";

export const MENTORING_ERROR_CODES = [
  "not_authenticated",
  "forbidden",
  "not_registered",
  "feature_disabled",
  "not_eligible",
  "not_found",
  "invalid_state",
  "invalid_input",
  "request_limit",
  "mentor_full",
  "request_expired",
  "slot_past",
  "review_not_open",
] as const;
export type MentoringErrorCode = (typeof MENTORING_ERROR_CODES)[number];

export type RpcErrorLike =
  { message?: string | null; details?: string | null } | null | undefined;

export function mentoringErrorCode(
  error: RpcErrorLike,
): MentoringErrorCode | "unknown" {
  const m = error?.message?.trim() ?? "";
  return (MENTORING_ERROR_CODES as readonly string[]).includes(m)
    ? (m as MentoringErrorCode)
    : "unknown";
}

export function fieldMessage(field: FieldName): string {
  return t(`graduate.mentoring.errors.field.${field}` as MessageKey);
}

export function mentoringErrorMessage(error: RpcErrorLike): string {
  const code = mentoringErrorCode(error);
  const detail = error?.details?.trim() ?? "";
  if (
    code === "invalid_input" &&
    (FIELD_NAMES as readonly string[]).includes(detail)
  )
    return fieldMessage(detail as FieldName);
  return t(`graduate.mentoring.errors.${code}` as MessageKey);
}
