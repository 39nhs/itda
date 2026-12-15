/**
 * 스위치 하나로 메뉴와 화면을 함께 여닫는 기능. 이름은 feature_flags.name과 같다.
 * DB 함수 open_menu_features(20261219002000)의 목록과 같아야 한다.
 */
export const MENU_FEATURES = [
  "integrations_page",
  "mentoring",
  "outcome_report",
  "partners",
  "study_groups",
] as const;

export type MenuFeature = (typeof MENU_FEATURES)[number];

/** 스위치가 없는 항목은 늘 보이고, 있는 항목은 켜졌을 때만 보인다. */
export function visibleItems<T extends { feature?: MenuFeature }>(
  items: readonly T[],
  open: readonly MenuFeature[],
): T[] {
  return items.filter((i) => !i.feature || open.includes(i.feature));
}

export function toMenuFeatures(value: unknown): MenuFeature[] {
  if (!Array.isArray(value)) return [];
  return MENU_FEATURES.filter((f) => value.includes(f));
}
