/**
 * 알림 문구 템플릿(관리자 편집, notification_templates)의 변수와 검사 (X14).
 *
 * - 변수는 설계서 "관리자 기능"의 두 개만 쓴다: `{{이름}}`, `{{프로그램}}`.
 * - 저장 전 검사: 모르는 변수, 길이, 금지어(졸업생에게 가는 메일이면 졸업생 금지어 목록).
 * - 발송기(lib/notify)는 DB 템플릿이 있으면 이 파일의 fillTemplateVars로 채운다. 없으면 코드 템플릿.
 * 서버·클라이언트 어디서나 쓰는 순수 함수다.
 */
import { findBannedTerms, type Audience } from "@/lib/i18n";

export const TEMPLATE_VARS = ["이름", "프로그램"] as const;
export type TemplateVar = (typeof TEMPLATE_VARS)[number];

export const TEMPLATE_SUBJECT_MAX = 200;
export const TEMPLATE_BODY_MAX = 4000;

/** 이름이 없을 때 넣는 말 (임의 값) */
export const NAME_FALLBACK = "회원";
/** 프로그램 이름이 없을 때 넣는 말 (코드 템플릿과 같은 말) */
export const PROGRAM_FALLBACK = "신청한 프로그램";

const VAR_RE = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** 문구 안의 `{{...}}` 이름 목록 (중복 없이) */
export function templateVarsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(VAR_RE)) out.add(m[1]);
  return [...out];
}

export type TemplateIssue =
  | { code: "subject_required" }
  | { code: "body_required" }
  | { code: "subject_too_long"; max: number }
  | { code: "body_too_long"; max: number }
  | { code: "unknown_var"; name: string }
  | { code: "banned_term"; term: string };

/** 저장 전 검사. 문제가 없으면 빈 배열. */
export function validateTemplate(
  subject: string,
  body: string,
  audience: Audience,
): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  if (subject.trim() === "") issues.push({ code: "subject_required" });
  if (body.trim() === "") issues.push({ code: "body_required" });
  if (subject.length > TEMPLATE_SUBJECT_MAX)
    issues.push({ code: "subject_too_long", max: TEMPLATE_SUBJECT_MAX });
  if (body.length > TEMPLATE_BODY_MAX)
    issues.push({ code: "body_too_long", max: TEMPLATE_BODY_MAX });
  for (const name of templateVarsIn(`${subject}\n${body}`)) {
    if (!(TEMPLATE_VARS as readonly string[]).includes(name))
      issues.push({ code: "unknown_var", name });
  }
  for (const term of findBannedTerms(`${subject}\n${body}`, audience))
    issues.push({ code: "banned_term", term });
  return issues;
}

export type TemplateValues = { name?: string | null; program?: string | null };

/** `{{이름}}`, `{{프로그램}}`을 채운다. 값이 없으면 일반적인 말로. 모르는 변수는 지운다. */
export function fillTemplateVars(text: string, values: TemplateValues): string {
  return text.replace(VAR_RE, (_whole, raw: string) => {
    if (raw === "이름") return values.name?.trim() || NAME_FALLBACK;
    if (raw === "프로그램") return values.program?.trim() || PROGRAM_FALLBACK;
    return "";
  });
}

/** 줄들에서 첫 링크(https://...) */
export function firstUrl(lines: readonly string[]): string | null {
  for (const line of lines) {
    const m = /(https?:\/\/[^\s<]+)/.exec(line);
    if (m) return m[1];
  }
  return null;
}
