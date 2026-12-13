/** 체류 자격 조건 문구 ("D-10(구직)·F-2(거주) 체류 자격만 가능"). 확장 X15 */
import { koT, type T } from "@/lib/i18n";
import { residenceLabel } from "@/lib/scoring/residence";

export function residenceRuleText(
  statuses: readonly string[],
  t: T = koT,
): string {
  return t("graduate.exceptions.residence.rule", {
    statuses: statuses.map(residenceLabel).join("·"),
  });
}
