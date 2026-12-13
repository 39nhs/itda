/**
 * X6 서류 첨삭·모의면접 RPC 오류 코드 → 화면 문구.
 *
 * RPC는 `raise exception '<코드>' using detail = '<값>'`으로 오류를 낸다
 * (supabase/migrations/20261218001000_ext_documents_interview.sql 맨 위 주석).
 * supabase-js는 `{ message: 코드, details: 값 }`으로 돌려준다.
 */
import { t, type MessageKey } from "@/lib/i18n";

export type DocActionResult<T = undefined> =
  { ok: true; message?: string; data?: T } | { ok: false; message: string };

type Audience = "graduate" | "staff";

const GRADUATE: Record<string, MessageKey> = {
  not_authenticated: "graduate.documents.errors.not_authenticated",
  forbidden: "graduate.documents.errors.forbidden",
  not_registered: "graduate.documents.errors.forbidden",
  not_found: "graduate.documents.errors.not_found",
  invalid_input: "graduate.documents.errors.invalid_input",
  invalid_state: "graduate.documents.errors.invalid_state",
  resume_limit: "graduate.documents.errors.resume_limit",
  essay_limit: "graduate.documents.errors.essay_limit",
  version_conflict: "graduate.documents.errors.version_conflict",
  daily_limit: "graduate.documents.errors.daily_limit",
  feature_disabled: "graduate.documents.errors.feature_disabled",
  review_open_exists: "graduate.documents.errors.review_open_exists",
  review_monthly_limit: "graduate.documents.errors.review_monthly_limit",
  closed: "graduate.documents.errors.closed",
  no_questions: "graduate.documents.errors.no_questions",
  not_submitted: "graduate.documents.errors.not_submitted",
  feedback_attempts: "graduate.documents.errors.feedback_attempts",
  rate_limited: "graduate.documents.errors.rate_limited",
};

const GRADUATE_DETAIL: Record<string, MessageKey> = {
  "invalid_input:answer_too_long": "graduate.documents.errors.answer_too_long",
  "invalid_input:due_date": "graduate.documents.errors.due_date",
  "invalid_input:empty_answer": "graduate.documents.errors.empty_answer",
  "invalid_input:empty_answers": "graduate.documents.errors.empty_answers",
  "invalid_input:file_missing": "graduate.documents.errors.file_missing",
  "invalid_input:title": "graduate.documents.errors.title",
  "invalid_input:content": "graduate.documents.errors.content",
};

const STAFF: Record<string, MessageKey> = {
  not_authenticated: "staff.documents.errors.not_authenticated",
  forbidden: "staff.documents.errors.forbidden",
  not_found: "staff.documents.errors.not_found",
  invalid_input: "staff.documents.errors.invalid_input",
  invalid_state: "staff.documents.errors.invalid_state",
};

const STAFF_DETAIL: Record<string, MessageKey> = {
  "invalid_input:summary": "staff.documents.errors.summary",
  "invalid_input:comments": "staff.documents.errors.comments",
  "invalid_input:counselor": "staff.documents.errors.counselor",
  "invalid_input:score": "staff.documents.errors.score",
  "invalid_input:category": "staff.documents.errors.category",
  "invalid_input:text": "staff.documents.errors.text",
};

export function docErrorCode(error: unknown): { code: string; detail: string } {
  if (!error || typeof error !== "object")
    return { code: "unknown", detail: "" };
  const e = error as { message?: unknown; details?: unknown };
  const message = typeof e.message === "string" ? e.message.trim() : "";
  const detail = typeof e.details === "string" ? e.details.trim() : "";
  return { code: /^[a-z_]+$/.test(message) ? message : "unknown", detail };
}

/** 오류 → 문구. 한도 오류는 DETAIL의 숫자를 넣는다 */
export function docErrorMessage(error: unknown, audience: Audience): string {
  const { code, detail } = docErrorCode(error);
  const detailMap = audience === "staff" ? STAFF_DETAIL : GRADUATE_DETAIL;
  const codeMap = audience === "staff" ? STAFF : GRADUATE;
  const specific = detailMap[`${code}:${detail}`];
  if (specific) return t(specific);
  const key = codeMap[code];
  if (!key)
    return t(
      audience === "staff"
        ? "staff.documents.errors.unknown"
        : "graduate.documents.errors.unknown",
    );
  return t(key, { limit: detail || "-" });
}

export function docFailure(
  error: unknown,
  audience: Audience,
): { ok: false; message: string } {
  return { ok: false, message: docErrorMessage(error, audience) };
}
