"use server";

/**
 * 선발 관리 서버 액션. 운영 상담사·관리자 (RPC가 is_program_operator / is_admin으로 다시 확인).
 * 모두 멱등이다: 같은 요청을 다시 보내도 DB 함수가 같은 결과를 돌려준다.
 */
import { refresh } from "next/cache";
import { STAFF_ROLES } from "@/lib/auth";
import { formatKstDateTime } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import type { ActionResult } from "@/lib/staff-ops/errors";
import {
  field,
  guardAction,
  invalidInput,
  rpcFailure,
  uuidField,
} from "@/lib/staff-ops/guard";

type Counts = {
  selected: number;
  waitlisted: number;
  rejected: number;
  pending: number;
};

export async function runSelectionAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(STAFF_ROLES);
  if (!g.ok) return g.result;
  const programId = uuidField(form, "program_id");
  if (!programId) return invalidInput();
  const { data, error } = await g.supabase.rpc("run_selection", {
    p_program_id: programId,
  });
  if (error) return rpcFailure(error);
  const counts = ((data as { counts?: Counts } | null)?.counts ?? {
    selected: 0,
    waitlisted: 0,
    rejected: 0,
    pending: 0,
  }) as Counts;
  refresh();
  return { ok: true, message: t("staff.ops.selection.runDone", counts) };
}

const ADJUST_STATUSES = new Set(["selected", "waitlisted", "rejected"]);

export async function adjustSelectionAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(STAFF_ROLES);
  if (!g.ok) return g.result;
  const applicationId = uuidField(form, "application_id");
  const status = field(form, "status");
  const reason = field(form, "reason");
  if (!applicationId || !ADJUST_STATUSES.has(status)) return invalidInput();
  if (!reason)
    return { ok: false, message: t("staff.ops.errors.reason_required") };
  if (reason.length > 500) return invalidInput();
  const { error } = await g.supabase.rpc("adjust_selection", {
    p_application_id: applicationId,
    p_status: status,
    p_reason: reason,
  });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.ops.selection.adjustDone") };
}

export async function publishResultsAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(STAFF_ROLES);
  if (!g.ok) return g.result;
  const programId = uuidField(form, "program_id");
  if (!programId) return invalidInput();
  const { data, error } = await g.supabase.rpc("publish_results", {
    p_program_id: programId,
  });
  if (error) return rpcFailure(error);
  const due = (data as { confirm_due_at?: string | null } | null)
    ?.confirm_due_at;
  refresh();
  return {
    ok: true,
    message: t("staff.ops.selection.publishDone", {
      due: due ? formatKstDateTime(due) : t("staff.ops.common.dash"),
    }),
  };
}

export async function recordAttendanceAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(STAFF_ROLES);
  if (!g.ok) return g.result;
  const applicationId = uuidField(form, "application_id");
  const status = field(form, "status");
  if (!applicationId || (status !== "completed" && status !== "no_show"))
    return invalidInput();
  const { data, error } = await g.supabase.rpc("record_attendance", {
    p_application_id: applicationId,
    p_status: status,
  });
  if (error) return rpcFailure(error);
  const penalty = (
    data as { penalty?: { until?: string | null } | null } | null
  )?.penalty;
  refresh();
  return {
    ok: true,
    message:
      penalty?.until && status === "no_show"
        ? `${t("staff.ops.selection.attendanceDone")} ${t(
            "staff.ops.selection.penaltyCreated",
            {
              until: formatKstDateTime(penalty.until),
            },
          )}`
        : t("staff.ops.selection.attendanceDone"),
  };
}

export async function answerAppealAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(STAFF_ROLES);
  if (!g.ok) return g.result;
  const appealId = uuidField(form, "appeal_id");
  const decision = field(form, "decision");
  const reason = field(form, "reason");
  if (!appealId || (decision !== "accepted" && decision !== "rejected"))
    return invalidInput();
  if (!reason)
    return { ok: false, message: t("staff.ops.errors.reason_required") };
  if (reason.length > 500) return invalidInput();
  const { error } = await g.supabase.rpc("answer_appeal", {
    p_appeal_id: appealId,
    p_decision: decision,
    p_reason: reason,
  });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.ops.selection.answerDone") };
}
