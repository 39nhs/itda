/**
 * 시각 표시 도우미.
 *
 * DB에는 UTC로 저장하고, 화면에는 한국 시간(KST)으로 시간대를 함께 표시한다 (CLAUDE.md 규칙).
 * 한국은 1988년 이후 서머타임이 없으므로 UTC+9를 그대로 더한다. 서버·브라우저의
 * 시간대나 ICU 데이터와 상관없이 같은 결과가 나온다.
 */

export const KST_TIME_ZONE = "Asia/Seoul";
export const KST_LABEL = "KST";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

export type DateInput = Date | string | number;

/** 날짜와 시각이 있는데 시간대 표기(Z, +09:00, +00)가 없는 문자열. */
const NAIVE_DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
/** Postgres 텍스트 형식 "2026-12-13 06:05:00+00" 처럼 분 없는 오프셋. */
const SHORT_OFFSET = /(T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?[+-]\d{2})$/;

/**
 * 값을 Date로 바꾼다. 시간대가 없는 문자열은 서버 시간대가 아니라 UTC로 본다.
 * 읽을 수 없는 값이면 RangeError.
 */
export function toDate(value: DateInput): Date {
  let date: Date;
  if (value instanceof Date) {
    date = new Date(value.getTime());
  } else if (typeof value === "number") {
    date = new Date(value);
  } else {
    let s = value.trim();
    if (NAIVE_DATETIME.test(s)) {
      s = `${s.replace(" ", "T")}Z`;
    } else {
      s = s
        .replace(/^(\d{4}-\d{2}-\d{2}) /, "$1T")
        .replace(SHORT_OFFSET, "$1:00");
    }
    date = new Date(s);
  }
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`시각으로 읽을 수 없는 값: ${String(value)}`);
  }
  return date;
}

type KstParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: (typeof WEEKDAYS)[number];
};

/** 한국 시간 기준의 연·월·일·시·분·초·요일. */
export function toKstParts(value: DateInput): KstParts {
  const shifted = new Date(toDate(value).getTime() + KST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    weekday: WEEKDAYS[shifted.getUTCDay()],
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026년 12월 13일 (일)" — 날짜만 보일 때. 날짜는 한국 시간 기준이다. */
export function formatKstDate(value: DateInput): string {
  const p = toKstParts(value);
  return `${p.year}년 ${p.month}월 ${p.day}일 (${p.weekday})`;
}

/** "15:05 KST" */
export function formatKstTime(value: DateInput): string {
  const p = toKstParts(value);
  return `${pad(p.hour)}:${pad(p.minute)} ${KST_LABEL}`;
}

/** "2026년 12월 13일 (일) 15:05 KST" */
export function formatKstDateTime(value: DateInput): string {
  return `${formatKstDate(value)} ${formatKstTime(value)}`;
}

/** "12월 13일 (일) 15:05 KST" — 카드처럼 좁은 곳. 연도를 뺀다. */
export function formatKstShort(value: DateInput): string {
  const p = toKstParts(value);
  return `${p.month}월 ${p.day}일 (${p.weekday}) ${formatKstTime(value)}`;
}

/** "2026-12-13" — 한국 날짜 기준으로 묶거나 비교할 때. */
export function kstDateKey(value: DateInput): string {
  const p = toKstParts(value);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** "2026-12-14T00:30:00+09:00" — `<time dateTime>` 속성용. */
export function toKstIsoString(value: DateInput): string {
  const p = toKstParts(value);
  return `${kstDateKey(value)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}+09:00`;
}

/** `<input type="datetime-local">` 값: "2026-01-12T10:00" 또는 "2026-01-12T10:00:30" */
const KST_LOCAL_INPUT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * 한국 시간으로 입력한 값(시간대 없음)을 UTC Date로 바꾼다. 관리자가 오픈 시각 같은 값을
 * datetime-local 칸에 입력할 때 쓴다. 형식이 틀리거나 없는 날짜·시각(2월 30일, 24시)이면 RangeError.
 */
export function kstLocalToUtc(local: string): Date {
  const m = KST_LOCAL_INPUT.exec(local.trim());
  if (!m) throw new RangeError(`KST 입력 형식이 아님: ${local}`);
  const [year, month, day, hour, minute, second] = m
    .slice(1)
    .map((v) => Number(v ?? 0));
  const asUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    asUtc.getUTCFullYear() !== year ||
    asUtc.getUTCMonth() !== month - 1 ||
    asUtc.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    throw new RangeError(`없는 날짜·시각: ${local}`);
  }
  return new Date(asUtc.getTime() - KST_OFFSET_MS);
}
