"use server";

/**
 * 성과 분석 보고서 CSV 내보내기 (관리자만, 사유 필수). 설계서 "내보내기 통제":
 *   1. 사유 검사 (lib/security/validation.ts exportReasonSchema)
 *   2. 화면과 같은 RPC로 숫자를 읽는다 (5명 미만 칸은 가린 그대로)
 *   3. record_export로 감사 로그를 남기고(kind = outcome_report), 파일 머리에 내보낸 사람·시각·사유·감사 로그 번호
 *      (lib/security/export.ts buildAuditedCsv)
 * 계정당 속도 제한: settings security.rate_limits.export.
 */
import { getInstitution } from "@/lib/data/institution";
import { StaffOpsDataError } from "@/lib/data/staff-ops";
import { getOutcomePeriodData } from "@/lib/data/outcome-report";
import { t } from "@/lib/i18n";
import {
  buildMetricRows,
  buildOutcomeCsvRows,
  periodLabel,
  previousPeriod,
  resolvePeriod,
  type OutcomeCsvRow,
} from "@/lib/outcome/report";
import {
  buildAuditedCsv,
  exportFileName,
  recordExport,
  type CsvColumn,
} from "@/lib/security/export";
import { rateLimitedFor } from "@/lib/security/rate-limit";
import { asRpcClient, SecurityRpcError } from "@/lib/security/rpc";
import { exportReasonSchema, parseInput } from "@/lib/security/validation";
import type { ActionResult } from "@/lib/staff-ops/errors";
import { field, guardAction, rpcFailure } from "@/lib/staff-ops/guard";
import { MASKED_LABEL, metricName, metricNote } from "./labels";

const OUTCOME_EXPORT_KIND = "outcome_report";

export type OutcomeExport = { fileName: string; csv: string; rows: number };

function csvColumns(): CsvColumn<OutcomeCsvRow>[] {
  const c = (k: keyof OutcomeCsvRow) => ({
    label: t(`staff.outcome.export.columns.${k}`),
    value: (r: OutcomeCsvRow) => r[k],
  });
  return [
    c("section"),
    c("item"),
    c("current"),
    c("previous"),
    c("delta"),
    c("note"),
  ];
}

export async function exportOutcomeReportAction(
  form: FormData,
): Promise<ActionResult<OutcomeExport>> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const reason = parseInput(exportReasonSchema, field(form, "reason"));
  if (!reason.ok) {
    const message = t("staff.ops.errors.reason_required");
    return { ok: false, message, fieldErrors: { reason: message } };
  }
  const wait = await rateLimitedFor(asRpcClient(g.supabase), "export");
  if (wait !== null)
    return {
      ok: false,
      message: t("staff.ops.errors.rate_limited", { seconds: wait }),
    };

  const institution = await getInstitution();
  const starts = institution.semesterStarts;
  const period = resolvePeriod(field(form, "period"), starts);
  const prev = previousPeriod(period, starts);

  try {
    const [current, previous] = await Promise.all([
      getOutcomePeriodData(period),
      getOutcomePeriodData(prev),
    ]);
    const metrics = buildMetricRows(current, previous);
    const months = current.retention?.months ?? 6;
    const rows = buildOutcomeCsvRows({
      metrics,
      metricName: (r) => metricName(r, months),
      metricNote,
      current,
      maskedLabel: MASKED_LABEL,
      sections: {
        metrics: t("staff.outcome.export.sections.metrics"),
        departments: t("staff.outcome.export.sections.departments"),
        programs: t("staff.outcome.export.sections.programs"),
      },
      deptLabels: {
        graduates: t("staff.outcome.departments.graduates"),
        notEmployed: t("staff.outcome.departments.notEmployed"),
        checkinRate: t("staff.outcome.departments.checkinRate"),
        counselingRate: t("staff.outcome.departments.counselingRate"),
        employment: t("staff.outcome.departments.employment"),
      },
      programLabels: {
        completion: t("staff.outcome.programs.completion"),
        satisfaction: t("staff.outcome.programs.satisfaction"),
        connect: t("staff.outcome.programs.connect"),
        others: t("staff.outcome.programs.others"),
      },
    });

    const recorded = await recordExport(asRpcClient(g.supabase), {
      kind: OUTCOME_EXPORT_KIND,
      reason: reason.data,
      rowCount: rows.length,
      params: { period: period.key, previous: prev.key },
    });
    if (!recorded.ok)
      return { ok: false, message: t("staff.ops.errors.reason_required") };

    const label = periodLabel(period);
    const csv = buildAuditedCsv({
      title: [
        institution.name,
        t("staff.outcome.export.fileTitle", { period: label }),
      ]
        .filter(Boolean)
        .join(" "),
      columns: csvColumns(),
      rows,
      meta: {
        ...recorded.record,
        reason: reason.data,
        range: `${period.fromDate} ~ ${period.toDate} (${t("staff.outcome.period.previous", { label: periodLabel(prev) })})`,
        notice: t("staff.outcome.export.notice"),
      },
    });
    return {
      ok: true,
      message: t("staff.outcome.export.done", { rows: rows.length }),
      data: {
        fileName: exportFileName(
          OUTCOME_EXPORT_KIND,
          recorded.record.exportedAt,
        ),
        csv,
        rows: rows.length,
      },
    };
  } catch (e) {
    if (e instanceof SecurityRpcError)
      return rpcFailure({ message: e.code, details: e.detail });
    if (e instanceof StaffOpsDataError) return rpcFailure({ message: e.code });
    throw e;
  }
}
