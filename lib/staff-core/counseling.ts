/**
 * 상담 기록 화면 (순수 함수): 반복 일정 폼, AI 요약 편집 폼, 다음 연락일.
 * 검사 기준은 DB 함수(normalize_slot_rule, save_counseling_summary)와 같다. 서버가 다시 검사한다.
 */
import { kstDateKey } from "@/lib/datetime";
import { hasHtml } from "@/lib/security/validation";

// ───────── 상담 슬롯 반복 일정 (open_slots) ─────────

export interface SlotRule {
  /** ISO 요일 1=월 … 7=일 */
  weekdays: number[];
  /** 한국 시간 HH:MM */
  start: string;
  end: string;
  channel: "in_person" | "phone" | "video" | null;
  /** YYYY-MM-DD | null */
  until: string | null;
}

export type SlotRuleError = "weekdays" | "time" | "channel" | "until";

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export function parseSlotRule(input: {
  weekdays: readonly unknown[];
  start: unknown;
  end: unknown;
  channel: unknown;
  until: unknown;
}): { ok: true; rule: SlotRule } | { ok: false; error: SlotRuleError } {
  const days = [
    ...new Set(
      input.weekdays
        .map((d) =>
          typeof d === "string" && /^[1-7]$/.test(d) ? Number(d) : NaN,
        )
        .filter((d) => Number.isInteger(d)),
    ),
  ].sort((a, b) => a - b);
  if (days.length === 0 || days.length !== input.weekdays.length) {
    return { ok: false, error: "weekdays" };
  }
  const start = typeof input.start === "string" ? input.start.trim() : "";
  const end = typeof input.end === "string" ? input.end.trim() : "";
  if (!HHMM.test(start) || !HHMM.test(end) || start >= end) {
    return { ok: false, error: "time" };
  }
  const ch = typeof input.channel === "string" ? input.channel.trim() : "";
  if (ch !== "" && ch !== "in_person" && ch !== "phone" && ch !== "video") {
    return { ok: false, error: "channel" };
  }
  const until = typeof input.until === "string" ? input.until.trim() : "";
  if (until !== "" && (!YMD.test(until) || Number.isNaN(Date.parse(until)))) {
    return { ok: false, error: "until" };
  }
  return {
    ok: true,
    rule: {
      weekdays: days,
      start,
      end,
      channel: ch === "" ? null : (ch as SlotRule["channel"]),
      until: until === "" ? null : until,
    },
  };
}

// ───────── AI 요약 편집 (save_counseling_summary) ─────────

/** DB 검사와 같은 한도 */
export const SUMMARY_LINE_LIMIT = 300;
export const SUMMARY_MAX_LINES = 3;
export const NEXT_ACTION_MAX_LINES = 3;
export const FOLLOW_UP_MAX_DAYS = 365;

export interface EditedSummary {
  summary: string[];
  next_actions: string[];
  follow_up_days: number | null;
}

export type SummaryFormError = "summary" | "nextActions" | "followUp" | "html";

function lines(text: unknown): string[] {
  if (typeof text !== "string") return [];
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-•·*]\s*/, "").trim())
    .filter((l) => l !== "");
}

/** 상담사가 고친 요약(줄마다 한 문장) → save_counseling_summary의 summary 인자 */
export function parseSummaryForm(input: {
  summary: unknown;
  nextActions: unknown;
  followUpDays: unknown;
}):
  { ok: true; value: EditedSummary } | { ok: false; error: SummaryFormError } {
  const summary = lines(input.summary);
  const nextActions = lines(input.nextActions);
  if ([...summary, ...nextActions].some((l) => hasHtml(l))) {
    return { ok: false, error: "html" };
  }
  if (
    summary.length < 1 ||
    summary.length > SUMMARY_MAX_LINES ||
    summary.some((l) => l.length > SUMMARY_LINE_LIMIT)
  ) {
    return { ok: false, error: "summary" };
  }
  if (
    nextActions.length > NEXT_ACTION_MAX_LINES ||
    nextActions.some((l) => l.length > SUMMARY_LINE_LIMIT)
  ) {
    return { ok: false, error: "nextActions" };
  }
  const raw =
    typeof input.followUpDays === "string" ? input.followUpDays.trim() : "";
  let followUp: number | null = null;
  if (raw !== "") {
    if (!/^\d+$/.test(raw)) return { ok: false, error: "followUp" };
    followUp = Number(raw);
    if (followUp < 1 || followUp > FOLLOW_UP_MAX_DAYS) {
      return { ok: false, error: "followUp" };
    }
  }
  return {
    ok: true,
    value: { summary, next_actions: nextActions, follow_up_days: followUp },
  };
}

/** 오늘(한국 날짜)부터 n일 뒤 날짜 YYYY-MM-DD. 다음 연락일 기본값에 쓴다 */
export function kstDatePlusDays(now: Date, days: number): string {
  return kstDateKey(new Date(now.getTime() + days * 24 * 60 * 60 * 1000));
}

/** 다음 연락일 입력값 검사: 빈 값이면 null, 형식이 틀리거나 오늘(KST)보다 이전이면 오류 */
export function parseNextDue(
  value: unknown,
  now: Date,
): { ok: true; value: string | null } | { ok: false } {
  const s = typeof value === "string" ? value.trim() : "";
  if (s === "") return { ok: true, value: null };
  if (!YMD.test(s) || Number.isNaN(Date.parse(s))) return { ok: false };
  if (s < kstDateKey(now)) return { ok: false };
  return { ok: true, value: s };
}

/** 메모 입력 한도 (save_counseling_note와 같음) */
export const NOTE_MAX_LENGTH = 5000;
