/**
 * 연간 운영 캘린더 (설계서 "연간 운영 캘린더" 8가지 일정, settings 'ops.annual_calendar').
 * 날짜는 "MM-DD"(한국 날짜)로 두고 해마다 반복한다. 기간이 해를 넘을 수 있다(12-24 ~ 01-03).
 * DB 함수 checkin_reminders_paused가 같은 규칙으로 year_end_pause를 읽는다.
 */
import { kstDateKey } from "@/lib/datetime";

export const CALENDAR_KEYS = [
  "degree_conferral",
  "hiring_season",
  "apply_peak",
  "half_report",
  "followup_close",
  "year_end_pause",
  "quarterly",
  "monthly",
] as const;
export type CalendarKey = (typeof CALENDAR_KEYS)[number];

export type CalendarPeriod = { start: string; end: string };
export type CalendarItem = {
  key: CalendarKey;
  periods: CalendarPeriod[];
  day_of_month?: number;
  note: string;
};
export type AnnualCalendar = { items: CalendarItem[] };

const MD = /^(\d{2})-(\d{2})$/;
const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** 달력에 있는 MM-DD인가 (2월 29일 허용) */
export function isMonthDay(v: string): boolean {
  const m = MD.exec(v);
  if (!m) return false;
  const month = Number(m[1]);
  const day = Number(m[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= DAYS[month - 1];
}

function isKey(v: unknown): v is CalendarKey {
  return (
    typeof v === "string" && (CALENDAR_KEYS as readonly string[]).includes(v)
  );
}

/** settings 값 → 8가지가 모두 있는 캘린더 (없는 항목은 빈 기간) */
export function parseCalendar(raw: unknown): AnnualCalendar {
  const list =
    raw &&
    typeof raw === "object" &&
    Array.isArray((raw as { items?: unknown }).items)
      ? ((raw as { items: unknown[] }).items as Record<string, unknown>[])
      : [];
  return {
    items: CALENDAR_KEYS.map((key) => {
      const found = list.find((i) => i && isKey(i.key) && i.key === key);
      const periods = Array.isArray(found?.periods)
        ? (found.periods as Record<string, unknown>[])
            .filter(
              (p) =>
                typeof p?.start === "string" &&
                typeof p?.end === "string" &&
                isMonthDay(p.start) &&
                isMonthDay(p.end),
            )
            .map((p) => ({ start: p.start as string, end: p.end as string }))
        : [];
      const item: CalendarItem = {
        key,
        periods,
        note: typeof found?.note === "string" ? found.note : "",
      };
      if (typeof found?.day_of_month === "number")
        item.day_of_month = found.day_of_month;
      return item;
    }),
  };
}

/** "02-15~02-28, 08-15~08-31" ↔ 기간 목록. 하루면 "04-01"만 적어도 된다. */
export function formatPeriods(periods: CalendarPeriod[]): string {
  return periods
    .map((p) => (p.start === p.end ? p.start : `${p.start}~${p.end}`))
    .join(", ");
}

export function parsePeriods(
  text: string,
): { ok: true; periods: CalendarPeriod[] } | { ok: false; bad: string } {
  const periods: CalendarPeriod[] = [];
  for (const raw of text.split(/[,\n]/)) {
    const part = raw.trim();
    if (!part) continue;
    const [a, b, extra] = part.split("~").map((s) => s.trim());
    const start = a;
    const end = b ?? a;
    if (extra !== undefined || !isMonthDay(start) || !isMonthDay(end))
      return { ok: false, bad: part };
    periods.push({ start, end });
  }
  return { ok: true, periods };
}

/** 한국 날짜 MM-DD가 기간 안인가 (해를 넘는 기간 포함) */
export function inPeriod(monthDay: string, p: CalendarPeriod): boolean {
  return p.start <= p.end
    ? monthDay >= p.start && monthDay <= p.end
    : monthDay >= p.start || monthDay <= p.end;
}

/** 오늘(한국 날짜) 해당하는 항목 */
export function activeCalendarKeys(
  cal: AnnualCalendar,
  now: Date,
): CalendarKey[] {
  const key = kstDateKey(now); // YYYY-MM-DD
  const md = key.slice(5);
  const day = Number(key.slice(8));
  return cal.items
    .filter(
      (i) =>
        i.periods.some((p) => inPeriod(md, p)) ||
        (i.day_of_month !== undefined && i.day_of_month === day),
    )
    .map((i) => i.key);
}

/** 연말연시 체크인 요청 중단 기간인가 (DB checkin_reminders_paused와 같은 규칙) */
export function isCheckinPaused(cal: AnnualCalendar, now: Date): boolean {
  return activeCalendarKeys(cal, now).includes("year_end_pause");
}
