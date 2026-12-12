"use server";

/**
 * export_report (설계서 "API와 DB 함수"): 관리자만, 사유 필수.
 * DB 함수 export_report_rows가 행을 돌려주며 같은 트랜잭션에서 감사 로그(report_exported)를 남긴다.
 * 파일 맨 위에 내보낸 사람·시각·사유를 적는다 (설계서 보안 기능 "내보내기 통제"). 파일 형식과 사유 규칙은
 * lib/security/export.ts·validation.ts 하나를 쓴다. 감사 로그는 export_report_rows가 남기므로 record_export는 부르지 않는다.
 * 계정당 속도 제한: settings security.rate_limits.export (10회/시간).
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
import { rateLimitedFor } from "@/lib/security/rate-limit";
import { asRpcClient } from "@/lib/security/rpc";
import { exportReasonSchema, parseInput } from "@/lib/security/validation";

function reasonMessage(code: string): string {
  switch (code) {
    case "too_short":
      return t("staff.ops.fieldErrors.reason_too_short");
    case "too_long":
      return t("staff.ops.fieldErrors.reason_too_long");
    case "html_not_allowed":
      return t("staff.ops.fieldErrors.html_not_allowed");
    default:
      return t("staff.ops.errors.reason_required");
  }
}

export type ExportedReport = { fileName: string; csv: string; rows: number };

export async function exportReportAction(
  form: FormData,
): Promise<ActionResult<ExportedReport>> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const type = field(form, "type");
  if (!isReportType(type)) return invalidInput();
  // 사유 규칙은 lib/security/validation.ts exportReasonSchema 하나 (2~200자, HTML 불가)
  const parsed = parseInput(exportReasonSchema, field(form, "reason"));
  if (!parsed.ok) {
    const code = parsed.fields._ ?? "required";
    const message = reasonMessage(code);
    return { ok: false, message, fieldErrors: { reason: message } };
  }
  const reason = parsed.data;
  const wait = await rateLimitedFor(asRpcClient(g.supabase), "export");
  if (wait !== null)
    return {
      ok: false,
      message: t("staff.ops.errors.rate_limited", { seconds: wait }),
    };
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
