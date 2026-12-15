/**
 * 졸업생 지원 화면이 쓰는 규칙 숫자 (settings 키 → 값). 순수 함수.
 *
 * settings는 졸업생이 RLS로 읽을 수 없어(권한 매트릭스 "규칙 설정값: 본인 불가") 서버가 service role로
 * 아래 키만 골라 읽는다 (lib/data/support.ts). 화면에 보여도 되는 숫자만 여기에 둔다.
 */

export const RULE_SETTING_KEYS = {
  confirmHours: "application.confirm_hours",
  selectiveLimit: "application.selective_limit",
  cancelDays: "application.cancel_deadline_days",
  openWeeks: "counseling.open_weeks",
  freeCancelHours: "counseling.free_cancel_hours",
  bookUntilHours: "counseling.book_until_hours",
  fileMonths: "retention.file_months",
} as const;

export type RuleName = keyof typeof RULE_SETTING_KEYS;
export type RuleNumbers = Record<RuleName, number>;

/**
 * settings를 읽지 못할 때(빌드, Supabase 없는 미리보기, 일시 오류)만 쓰는 값.
 * 20261214000500_settings_defaults.sql의 기본 행과 같다. 실제 값은 항상 settings에서 읽는다.
 */
export const RULE_FALLBACKS: RuleNumbers = {
  confirmHours: 48,
  selectiveLimit: 3,
  cancelDays: 3,
  openWeeks: 2,
  freeCancelHours: 3,
  bookUntilHours: 2,
  fileMonths: 6,
};

/** settings 행 → 규칙 숫자. 없거나 0 이상의 정수가 아닌 값은 대체값을 쓴다. */
export function parseRuleSettings(
  rows: readonly { key: string; value: unknown }[] | null | undefined,
): RuleNumbers {
  const byKey = new Map((rows ?? []).map((r) => [r.key, r.value]));
  const out = { ...RULE_FALLBACKS };
  for (const name of Object.keys(RULE_SETTING_KEYS) as RuleName[]) {
    const raw = byKey.get(RULE_SETTING_KEYS[name]);
    const n = typeof raw === "string" ? Number(raw) : raw;
    if (typeof n === "number" && Number.isInteger(n) && n >= 0) out[name] = n;
  }
  return out;
}

/** 탈퇴 뒤 올린 파일 보관 개월 수. DB 함수 retention_file_months와 같이 3~6개월 안으로 맞춘다. */
export function fileKeepMonths(months: number): number {
  return Math.min(Math.max(months, 3), 6);
}
