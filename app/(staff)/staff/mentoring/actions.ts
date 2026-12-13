"use server";

/**
 * 동문 멘토링 관리 서버 액션 (상담사·관리자): 재직 확인 승인·반려, 동문 초대, 신고 검토(관리자), 화상 링크 형식(관리자).
 * 권한은 RPC 안에서 다시 확인한다 (review_mentor: 담당 상담사·관리자, resolve_mentor_report: 관리자).
 */
import { refresh } from "next/cache";
import { t } from "@/lib/i18n";
import { isValidVideoLinkTemplate } from "@/lib/mentoring/video-link";
import { failure, type ActionResult } from "@/lib/staff-ops/errors";
import {
  field,
  guardAction,
  invalidInput,
  rpcFailure,
  uuidField,
} from "@/lib/staff-ops/guard";

const NOTE_MAX = 500;

function rpcFail(error: { message?: string }): ActionResult<never> {
  if (error.message === "feature_disabled")
    return failure(t("staff.mentoring.errors.feature_disabled"));
  return rpcFailure(error);
}

export async function reviewMentorAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["counselor", "admin"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "mentor_id");
  const decision = field(form, "decision");
  const note = field(form, "note");
  if (!id || (decision !== "approve" && decision !== "reject"))
    return invalidInput();
  if (note.length > NOTE_MAX) return failure(t("staff.mentoring.errors.note"));
  const { error } = await g.supabase.rpc("review_mentor", {
    p_mentor_id: id,
    p_approve: decision === "approve",
    p_note: note || null,
  });
  if (error) return rpcFail(error);
  refresh();
  return {
    ok: true,
    message:
      decision === "approve"
        ? t("staff.mentoring.pending.approved")
        : t("staff.mentoring.pending.rejected"),
  };
}

export async function inviteMentorAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["counselor", "admin"]);
  if (!g.ok) return g.result;
  const studentNo = field(form, "student_no");
  if (studentNo === "" || studentNo.length > 20)
    return failure(t("staff.mentoring.errors.studentNo"), {
      student_no: t("staff.mentoring.errors.studentNo"),
    });
  const { data, error } = await g.supabase.rpc("invite_mentor", {
    p_student_no: studentNo,
  });
  if (error) return rpcFail(error);
  const r = data as { created: boolean; status: string };
  refresh();
  return {
    ok: true,
    message: r.created
      ? t("staff.mentoring.invite.done")
      : t("staff.mentoring.invite.already", {
          status: t(
            `staff.mentoring.status.${r.status as "invited" | "pending" | "approved" | "rejected" | "suspended"}`,
          ),
        }),
  };
}

export async function resolveReportAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "report_id");
  const action = field(form, "action");
  const note = field(form, "note");
  if (!id || (action !== "dismiss" && action !== "suspend_mentor"))
    return invalidInput();
  if (note.length > NOTE_MAX) return failure(t("staff.mentoring.errors.note"));
  const { error } = await g.supabase.rpc("resolve_mentor_report", {
    p_report_id: id,
    p_action: action,
    p_note: note,
  });
  if (error) return rpcFail(error);
  refresh();
  return { ok: true, message: t("staff.mentoring.reports.done") };
}

export async function saveVideoTemplateAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const template = field(form, "template");
  if (template !== "" && !isValidVideoLinkTemplate(template))
    return failure(t("staff.mentoring.video.invalid"), {
      template: t("staff.mentoring.video.invalid"),
    });
  const { error } = await g.supabase.rpc("update_setting", {
    p_key: "mentoring.video_link_template",
    p_value: template,
  });
  if (error) return rpcFail(error);
  refresh();
  return { ok: true, message: t("staff.mentoring.video.saved") };
}
