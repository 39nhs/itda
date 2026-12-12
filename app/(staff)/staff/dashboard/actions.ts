"use server";

import { refresh } from "next/cache";
import { t } from "@/lib/i18n";
import type { ActionState } from "@/lib/staff-core/action-state";
import { callRpc, errorState, formString, isUuid } from "@/lib/staff-core/rpc";

/** 상담사 할 일 완료 (complete_task). 두 번 눌러도 처음 완료 시각 그대로(RPC 멱등). */
export async function completeTaskAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const taskId = formString(form, "taskId");
  if (!isUuid(taskId))
    return errorState({ code: "invalid_input", detail: null });
  const r = await callRpc("complete_task", { p_task_id: taskId });
  if (!r.ok) return errorState(r.error);
  refresh();
  return { status: "ok", message: t("staff.core.dashboard.tasks.completed") };
}
