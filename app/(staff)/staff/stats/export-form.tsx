"use client";

import { useCallback } from "react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { t, type MessageKey } from "@/lib/i18n";
import type { ActionResult } from "@/lib/staff-ops/errors";
import { REPORT_TYPES } from "@/lib/staff-ops/report";
import { exportReportAction, type ExportedReport } from "./actions";

/** 보고서 CSV 내려받기 (관리자). 서버 액션이 만든 CSV를 브라우저에서 파일로 저장한다. */
export function ExportForm({
  fromDate,
  toDate,
}: {
  fromDate: string;
  toDate: string;
}) {
  const onDone = useCallback(
    (result: ActionResult<ExportedReport> & { ok: true }) => {
      const report = result.data;
      if (!report) return;
      const blob = new Blob([report.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = report.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [],
  );

  return (
    <ActionForm
      action={exportReportAction}
      onDone={onDone}
      className="max-w-xl"
      resetOnSuccess
    >
      <input type="hidden" name="from" value={fromDate} />
      <input type="hidden" name="to" value={toDate} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="export-type">{t("staff.ops.stats.export.type")}</Label>
        <select
          id="export-type"
          name="type"
          className={nativeSelectClass}
          defaultValue="departments"
          required
        >
          {REPORT_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`staff.ops.report.types.${type}` as MessageKey)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="export-reason">
          {t("staff.ops.stats.export.reason")}
          <span className="text-destructive" aria-hidden>
            *
          </span>
        </Label>
        <Textarea
          id="export-reason"
          name="reason"
          required
          minLength={2}
          maxLength={200}
          placeholder={t("staff.ops.common.reasonPlaceholder")}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {t("staff.ops.stats.range")}: {fromDate} ~ {toDate}
      </p>
      <div>
        <SubmitButton pendingLabel={t("staff.ops.stats.export.exporting")}>
          {t("staff.ops.stats.export.submit")}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
