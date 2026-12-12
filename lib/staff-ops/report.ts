/**
 * 보고서 CSV 만들기 (export_report 서버 액션). 설계서 보안 기능 "내보내기 통제":
 * 파일 맨 위에 내보낸 사람·시각·사유·기간을 적고, 5명 미만 칸은 "5명 미만"으로 쓴다.
 */
import {
  APPLICATION_STATUS,
  PROGRAM_STATUS,
  PROGRAM_TYPE,
  SELECTION_TYPE,
} from "@/lib/codes";
import { formatKstDateTime, kstDateKey } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/i18n";
import { toCsv } from "./csv";
import { MASKED } from "./stats";

export const REPORT_TYPES = ["departments", "programs", "employments"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export function isReportType(v: unknown): v is ReportType {
  return (
    typeof v === "string" && (REPORT_TYPES as readonly string[]).includes(v)
  );
}

export type ReportResult = {
  type: ReportType;
  from: string;
  to: string;
  exported_at: string;
  exported_by: string | null;
  exported_by_name: string | null;
  reason: string;
  columns: string[];
  rows: Record<string, unknown>[];
};

const TIMESTAMP_COLUMNS = new Set(["apply_opens_at", "verified_at"]);

function columnLabel(column: string): string {
  const key = `staff.ops.report.columns.${column}` as MessageKey;
  const label = t(key);
  return label === key ? column : label;
}

/** 칸 값 → CSV 글자 */
export function reportCellValue(column: string, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value === MASKED) return t("staff.ops.common.under5");
  if (typeof value === "boolean")
    return value ? t("staff.ops.common.yes") : t("staff.ops.common.no");
  if (typeof value === "string" && TIMESTAMP_COLUMNS.has(column)) {
    try {
      return formatKstDateTime(value);
    } catch {
      return value;
    }
  }
  if (typeof value === "string") {
    if (column === "type") return PROGRAM_TYPE.label(value) ?? value;
    if (column === "selection_type")
      return SELECTION_TYPE.label(value) ?? value;
    if (column === "status")
      return (
        PROGRAM_STATUS.label(value) ?? APPLICATION_STATUS.label(value) ?? value
      );
  }
  return String(value);
}

/** 파일 이름: itda-report-departments-20261213.csv */
export function reportFileName(type: ReportType, exportedAt: string): string {
  return `itda-report-${type}-${kstDateKey(exportedAt).replace(/-/g, "")}.csv`;
}

export function buildReportCsv(
  result: ReportResult,
  range: { fromDate: string; toDate: string },
): string {
  const meta: string[][] = [
    [
      t("staff.ops.report.meta.title"),
      t(`staff.ops.report.types.${result.type}` as MessageKey),
    ],
    [t("staff.ops.report.meta.range"), `${range.fromDate} ~ ${range.toDate}`],
    [
      t("staff.ops.report.meta.exportedBy"),
      result.exported_by_name ?? result.exported_by ?? "",
    ],
    [
      t("staff.ops.report.meta.exportedAt"),
      formatKstDateTime(result.exported_at),
    ],
    [t("staff.ops.report.meta.reason"), result.reason],
    [t("staff.ops.report.meta.notice")],
    [],
  ];
  const header = result.columns.map(columnLabel);
  const body = result.rows.map((row) =>
    result.columns.map((c) => reportCellValue(c, row[c])),
  );
  return toCsv([...meta, header, ...body]);
}
