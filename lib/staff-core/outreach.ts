/**
 * 일괄 연락 (순수 함수): 대상 필터 읽기, 메일 템플릿.
 *
 * 템플릿 3개(안부·체크인 요청, 프로그램 안내, 상담 제안)는 설계서에 없어 임의로 정했다.
 * 문구는 messages/ko/staff-core.json의 staff.core.outreach.templates.*에 있고, 졸업생에게 가는 메일이므로
 * 졸업생 금지어("위험도", "미취업" 등)를 쓰지 않는다(tests/unit/staff-core-outreach.test.ts가 검사).
 * 메일 인사말("○○님, 안녕하세요.")과 수신 설정 링크는 발송기(lib/notify/templates.ts bulk_message)가 붙인다.
 */
import { GRADUATE_STATUS, RISK_LEVEL } from "@/lib/codes";
import { t, type MessageKey } from "@/lib/i18n";

export const OUTREACH_TEMPLATE_KEYS = [
  "checkin_nudge",
  "program_info",
  "counseling_offer",
] as const;

export type OutreachTemplateKey = (typeof OUTREACH_TEMPLATE_KEYS)[number];

export interface OutreachTemplate {
  key: OutreachTemplateKey;
  label: string;
  subject: string;
  body: string;
}

const TEMPLATE_KEYS: Record<
  OutreachTemplateKey,
  { label: MessageKey; subject: MessageKey; body: MessageKey }
> = {
  checkin_nudge: {
    label: "staff.core.outreach.templates.checkin_nudge.label",
    subject: "staff.core.outreach.templates.checkin_nudge.subject",
    body: "staff.core.outreach.templates.checkin_nudge.body",
  },
  program_info: {
    label: "staff.core.outreach.templates.program_info.label",
    subject: "staff.core.outreach.templates.program_info.subject",
    body: "staff.core.outreach.templates.program_info.body",
  },
  counseling_offer: {
    label: "staff.core.outreach.templates.counseling_offer.label",
    subject: "staff.core.outreach.templates.counseling_offer.subject",
    body: "staff.core.outreach.templates.counseling_offer.body",
  },
};

export function isOutreachTemplateKey(v: unknown): v is OutreachTemplateKey {
  return (
    typeof v === "string" &&
    (OUTREACH_TEMPLATE_KEYS as readonly string[]).includes(v)
  );
}

export function getOutreachTemplate(
  key: OutreachTemplateKey,
): OutreachTemplate {
  const k = TEMPLATE_KEYS[key];
  return { key, label: t(k.label), subject: t(k.subject), body: t(k.body) };
}

export function listOutreachTemplates(): OutreachTemplate[] {
  return OUTREACH_TEMPLATE_KEYS.map(getOutreachTemplate);
}

/** send_bulk_message / preview_bulk_message의 filter 인자 */
export interface OutreachFilter {
  statuses: string[];
  levels: string[];
  no_response_days: number | null;
}

export const OUTREACH_NO_RESPONSE_OPTIONS = [30, 60, 90] as const;

/** 폼 값 → 필터. 모르는 코드는 버리고, 무응답 일수는 1~3650만 받는다. */
export function parseOutreachFilter(input: {
  statuses: readonly unknown[];
  levels: readonly unknown[];
  noResponseDays: unknown;
}): OutreachFilter {
  const statuses = [
    ...new Set(input.statuses.filter((s) => GRADUATE_STATUS.isCode(s))),
  ] as string[];
  const levels = [
    ...new Set(input.levels.filter((s) => RISK_LEVEL.isCode(s))),
  ] as string[];
  const raw =
    typeof input.noResponseDays === "string" ? input.noResponseDays.trim() : "";
  const n = /^\d+$/.test(raw) ? Number(raw) : null;
  return {
    statuses: statuses.sort(),
    levels: levels.sort(),
    no_response_days: n !== null && n >= 1 && n <= 3650 ? n : null,
  };
}

/** 같은 필터인지 (미리보기 뒤에 필터를 바꾸고 보내지 않게) */
export function sameFilter(a: OutreachFilter, b: OutreachFilter): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
