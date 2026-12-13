"use client";

import { useCallback } from "react";
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/lib/i18n";
import type { ActionResult } from "@/lib/staff-ops/errors";
import { exportOutcomeReportAction, type OutcomeExport } from "./actions";

/** 성과 분석 보고서 CSV 내려받기 (관리자, 사유 필수). 서버 액션이 만든 CSV를 브라우저에서 파일로 저장한다. */
export function OutcomeExportForm({ period }: { period: string }) {
  const onDone = useCallback(
    (result: ActionResult<OutcomeExport> & { ok: true }) => {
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
      action={exportOutcomeReportAction}
      onDone={onDone}
      className="max-w-xl"
      resetOnSuccess
    >
      <input type="hidden" name="period" value={period} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="outcome-export-reason">
          {t("staff.outcome.export.reason")}
          <span className="text-destructive" aria-hidden>
            *
          </span>
        </Label>
        <Textarea
          id="outcome-export-reason"
          name="reason"
          required
          minLength={2}
          maxLength={200}
          placeholder={t("staff.ops.common.reasonPlaceholder")}
        />
      </div>
      <div>
        <SubmitButton pendingLabel={t("staff.outcome.export.exporting")}>
          {t("staff.outcome.export.submit")}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
