/**
 * 규칙 설정값(settings) 편집: 현재 값의 모양에 맞는 입력칸을 고르고, 입력을 같은 모양의 JSON으로 되돌린다.
 * update_setting RPC가 같은 JSON 종류·같은 키 묶음·음수 금지를 다시 검사한다.
 */
import type { FormLike } from "./program-form";

export type SettingKind =
  "number" | "number_array" | "number_object" | "string" | "holidays" | "json";

/** 휴무일 목록 설정. 빈 목록도 있을 수 있어 값이 아니라 키로 알아본다 */
export const HOLIDAYS_KEY = "calendar.holidays";
export const HOLIDAYS_MAX = 200; // 임의 값: 몇 해 치를 넣어도 넉넉한 수
const HOLIDAY_NAME_MAX = 40; // 임의 값

export type Holiday = { date: string; name: string };

export function settingKind(value: unknown, key?: string): SettingKind {
  if (key === HOLIDAYS_KEY) return "holidays";
  if (typeof value === "number") return "number";
  if (typeof value === "string") return "string";
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((v) => typeof v === "number")
  )
    return "number_array";
  if (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every((v) => typeof v === "number")
  )
    return "number_object";
  return "json";
}

export type SettingParseError =
  | "required"
  | "not_number"
  | "negative"
  | "invalid_json"
  | "type_mismatch"
  | "invalid_date"
  | "too_many";

export type SettingParseResult =
  | { ok: true; value: unknown }
  | { ok: false; error: SettingParseError; field?: string };

/** "12" "1.5" "-3" → 숫자. 빈 칸·글자는 null */
export function parseNumber(raw: string): number | null {
  const s = raw.trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function str(form: FormLike, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}

function jsonType(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

/** 달력에 있는 날짜인가 (2027-02-30 같은 값은 아니다) */
function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === date;
}

/** 한 줄에 "2027-01-01 신정" → 날짜순 목록. 빈 줄은 건너뛰고 같은 날짜는 나중 것을 쓴다. field는 틀린 줄 */
function parseHolidays(raw: string): SettingParseResult {
  const byDate = new Map<string, string>();
  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim();
    if (text === "") continue;
    const [date, ...rest] = text.split(/\s+/);
    if (!isRealDate(date))
      return { ok: false, error: "invalid_date", field: text.slice(0, 40) };
    byDate.set(date, rest.join(" ").slice(0, HOLIDAY_NAME_MAX));
  }
  if (byDate.size > HOLIDAYS_MAX) return { ok: false, error: "too_many" };
  const value: Holiday[] = [...byDate]
    .map(([date, name]) => ({ date, name }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { ok: true, value };
}

/** 휴무일 목록 → 입력칸에 채울 글 */
export function formatHolidays(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .filter((h): h is Holiday => typeof h?.date === "string")
    .map((h) => `${h.date} ${h.name ?? ""}`.trim())
    .join("\n");
}

/** 폼 입력 → 새 설정값. 이름: number·string·number_array·json은 "value", number_object는 "v.<키>" */
export function parseSettingInput(
  current: unknown,
  form: FormLike,
  settingKey?: string,
): SettingParseResult {
  const kind = settingKind(current, settingKey);
  switch (kind) {
    case "holidays":
      return parseHolidays(str(form, "value"));
    case "number": {
      const raw = str(form, "value");
      if (raw.trim() === "") return { ok: false, error: "required" };
      const n = parseNumber(raw);
      if (n === null) return { ok: false, error: "not_number" };
      if (n < 0) return { ok: false, error: "negative" };
      return { ok: true, value: n };
    }
    case "number_array": {
      const parts = str(form, "value")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length === 0) return { ok: false, error: "required" };
      const nums = parts.map(parseNumber);
      if (nums.some((n) => n === null))
        return { ok: false, error: "not_number" };
      if ((nums as number[]).some((n) => n < 0))
        return { ok: false, error: "negative" };
      return { ok: true, value: nums };
    }
    case "number_object": {
      const out: Record<string, number> = {};
      for (const key of Object.keys(current as Record<string, number>)) {
        const raw = str(form, `v.${key}`);
        if (raw.trim() === "")
          return { ok: false, error: "required", field: key };
        const n = parseNumber(raw);
        if (n === null) return { ok: false, error: "not_number", field: key };
        // 위험도·선발 배점에는 감점(음수) 항목이 있어 객체 안의 음수는 허용한다 (예: recent_selective_penalty -10)
        out[key] = n;
      }
      return { ok: true, value: out };
    }
    case "string": {
      const raw = str(form, "value").trim();
      if (raw === "") return { ok: false, error: "required" };
      return { ok: true, value: raw };
    }
    case "json": {
      let parsed: unknown;
      try {
        parsed = JSON.parse(str(form, "value"));
      } catch {
        return { ok: false, error: "invalid_json" };
      }
      if (jsonType(parsed) !== jsonType(current))
        return { ok: false, error: "type_mismatch" };
      if (
        jsonType(parsed) === "object" &&
        Object.keys(parsed as object)
          .sort()
          .join() !==
          Object.keys(current as object)
            .sort()
            .join()
      )
        return { ok: false, error: "type_mismatch" };
      return { ok: true, value: parsed };
    }
  }
}

/** 화면에 보일 값 */
export function formatSettingValue(value: unknown): string {
  const kind = settingKind(value);
  if (kind === "number" || kind === "string") return String(value);
  if (kind === "number_array") return (value as number[]).join(", ");
  return JSON.stringify(value);
}
