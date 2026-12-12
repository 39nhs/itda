"use client";

import { ActionForm } from "@/components/staff-core/action-form";
import { t } from "@/lib/i18n";
import { completeTaskAction } from "./actions";

export function TaskCompleteButton({
  taskId,
  label,
}: {
  taskId: string;
  label: string;
}) {
  return (
    <ActionForm
      action={completeTaskAction}
      submitLabel={t("staff.core.dashboard.tasks.complete")}
      pendingLabel={t("staff.core.common.saving")}
      variant="outline"
      size="sm"
      submitAriaLabel={label}
    >
      <input type="hidden" name="taskId" value={taskId} />
    </ActionForm>
  );
}
