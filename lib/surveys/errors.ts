/**
 * 프로그램 평가·사후관리 RPC 오류 코드 → 졸업생 화면 문구 키.
 * 코드: supabase/migrations/20261217002000_surveys_followups.sql 머리 주석.
 */
import type { MessageKey } from "@/lib/i18n";

export const SURVEY_ERROR_CODES = [
  "not_authenticated",
  "forbidden",
  "not_registered",
  "not_found",
  "invalid_input",
  "invalid_state",
  "survey_closed",
  "followup_closed",
] as const;

export type SurveyErrorCode = (typeof SURVEY_ERROR_CODES)[number];

export function surveyErrorCode(
  error: { message?: string | null } | null | undefined,
): SurveyErrorCode | null {
  const m = error?.message?.trim();
  return m && (SURVEY_ERROR_CODES as readonly string[]).includes(m)
    ? (m as SurveyErrorCode)
    : null;
}

export function surveyErrorMessageKey(
  error: { message?: string | null } | null | undefined,
): MessageKey {
  const code = surveyErrorCode(error);
  return code
    ? (`graduate.surveys.errors.${code}` as MessageKey)
    : "graduate.surveys.errors.unknown";
}
