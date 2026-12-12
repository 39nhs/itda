"use server";

/**
 * export_report (설계서 "API와 DB 함수"): 관리자만, 사유 필수.
 * DB 함수 export_report_rows가 행을 돌려주며 같은 트랜잭션에서 감사 로그(report_exported)를 남긴다.
 * 파일 맨 위에 내보낸 사람·시각·사유를 적는다 (설계서 보안 기능 "내보내기 통제").
 */
import { t } from "@/lib/i18n";
import type { ActionResult } from "@/lib/staff-ops/errors";
import {
  field,
  guardAction,
  invalidInput,
  rpcFailure,
} from "@/lib/staff-ops/guard";
import {
  buildReportCsv,
  isReportType,
  reportFileName,
  type ReportResult,
} from "@/lib/staff-ops/report";
import { resolveStatsRange } from "@/lib/staff-ops/stats";

export type ExportedReport = { fileName: string; csv: string; rows: number };

export async function exportReportAction(
  form: FormData,
): Promise<ActionResult<ExportedReport>> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const type = field(form, "type");
  const reason = field(form, "reason");
  if (!isReportType(type)) return invalidInput();
  if (!reason)
    return { ok: false, message: t("staff.ops.errors.reason_required") };
  if (reason.length > 500) return invalidInput();
  const range = resolveStatsRange(field(form, "from"), field(form, "to"));

  const { data, error } = await g.supabase.rpc("export_report_rows", {
    p_type: type,
    p_from: range.fromIso,
    p_to: range.toIso,
    p_reason: reason,
  });
  if (error) return rpcFailure(error);
  const result = data as ReportResult;
  return {
    ok: true,
    message: t("staff.ops.stats.export.done", { rows: result.rows.length }),
    data: {
      fileName: reportFileName(result.type, result.exported_at),
      csv: buildReportCsv(result, range),
      rows: result.rows.length,
    },
  };
}
