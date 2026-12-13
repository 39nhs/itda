/**
 * 성과 분석 보고서 문구 조각 (화면과 CSV가 같은 문구를 쓰게). 관리자 화면이라 한국어(t)만 쓴다.
 */
import { t, type MessageKey } from "@/lib/i18n";
import type { MetricRow } from "@/lib/outcome/report";

export const MASKED_LABEL = t("staff.outcome.masked");

export function metricName(row: MetricRow, retentionMonths: number): string {
  return t(`staff.outcome.metrics.names.${row.id}` as MessageKey, {
    months: retentionMonths,
  });
}

/** 근거 수: "시작 120명". 근거가 없으면 빈 문자열 */
export function baseText(row: MetricRow): string {
  if (row.base === null) return "";
  const n = row.base === "<5" ? MASKED_LABEL : row.base.toLocaleString("ko-KR");
  return t(`staff.outcome.metrics.bases.${row.id}` as MessageKey, { n });
}

/** 목표: "80% 이상". 목표가 없으면 빈 문자열 */
export function targetText(row: MetricRow): string {
  if (row.target === null) return "";
  return t(`staff.outcome.metrics.targets.${row.id}` as MessageKey);
}

/** CSV 비고 칸: 근거·목표·DB 밖 지표 안내 */
export function metricNote(row: MetricRow): string {
  if (row.notInDb) return t("staff.outcome.metrics.notInDb");
  return [baseText(row), targetText(row)].filter(Boolean).join(" · ");
}
