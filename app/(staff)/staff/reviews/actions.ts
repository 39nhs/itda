"use server";

/**
 * 첨삭 대기열·회신(확장 X6) 서버 액션: 맡기(claim_review), 관리자 배정(assign_review), 회신(reply_review),
 * 서류형 프로그램 표시(set_program_resume_required), 상담사 모의면접 평가표(save_mock_interview_eval).
 * 권한은 RPC 안에서 다시 확인한다. 여기서는 일찍 거절하고 문구를 맞춘다.
 */
import { refresh } from "next/cache";
import { buildReviewReply, REVIEW_LIMITS } from "@/lib/documents";
import { docErrorMessage } from "@/lib/documents/errors";
import { t } from "@/lib/i18n";
import type { ActionResult } from "@/lib/staff-ops/errors";
import { failure } from "@/lib/staff-ops/errors";
import {
  field,
  guardAction,
  invalidInput,
  uuidField,
} from "@/lib/staff-ops/guard";

function rpcFail(error: unknown): ActionResult<never> {
  return failure(docErrorMessage(error, "staff"));
}

export async function claimReviewAction(form: FormData): Promise<ActionResult> {
  const g = await guardAction(["counselor"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "id");
  if (!id) return invalidInput();
  const { error } = await g.supabase.rpc("claim_review", { p_id: id });
  if (error) return rpcFail(error);
  refresh();
  return { ok: true, message: t("staff.documents.queue.claimed") };
}

export async function assignReviewAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "id");
  const raw = field(form, "counselorId");
  const counselorId = raw === "" ? null : uuidField(form, "counselorId");
  if (!id || (raw !== "" && !counselorId)) return invalidInput();
  const { error } = await g.supabase.rpc("assign_review", {
    p_id: id,
    p_counselor_id: counselorId,
  });
  if (error) return rpcFail(error);
  refresh();
  return {
    ok: true,
    message: t(
      counselorId
        ? "staff.documents.detail.assigned"
        : "staff.documents.detail.unassigned",
    ),
  };
}

/**
 * 회신: 폼의 summary와 comment-<문단 번호> 칸을 모은다. paragraphCount는 화면이 그린 문단 수.
 * 이미 회신한 신청이면 RPC가 처음 회신을 그대로 돌려준다(멱등).
 */
export async function replyReviewAction(form: FormData): Promise<ActionResult> {
  const g = await guardAction(["counselor"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "id");
  const count = Number(field(form, "paragraphCount"));
  if (!id || !Number.isInteger(count) || count < 0 || count > 200)
    return invalidInput();
  const comments: { paragraph: number; comment: string }[] = [];
  for (let i = 0; i < count; i += 1) {
    const text = field(form, `comment-${i}`);
    if (text) comments.push({ paragraph: i, comment: text });
  }
  const built = buildReviewReply({
    summary: field(form, "summary"),
    comments,
    paragraphCount: count,
  });
  if (!built.ok) {
    const message = t(
      built.error === "summary"
        ? "staff.documents.errors.summary"
        : built.error === "html"
          ? "staff.documents.errors.html"
          : "staff.documents.errors.comments",
      { max: REVIEW_LIMITS.comment },
    );
    return failure(
      message,
      built.error === "summary" ? { summary: message } : undefined,
    );
  }
  const { error } = await g.supabase.rpc("reply_review", {
    p_id: id,
    p_reply: built.reply,
  });
  if (error) return rpcFail(error);
  refresh();
  return { ok: true, message: t("staff.documents.detail.replied") };
}

export async function setResumeRequiredAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "programId");
  const required = field(form, "required");
  if (!id || (required !== "true" && required !== "false"))
    return invalidInput();
  const { error } = await g.supabase.rpc("set_program_resume_required", {
    p_program_id: id,
    p_required: required === "true",
  });
  if (error) return rpcFail(error);
  refresh();
  return {
    ok: true,
    message: t(
      required === "true"
        ? "staff.documents.programs.on"
        : "staff.documents.programs.off",
    ),
  };
}

export async function saveInterviewEvalAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["counselor"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "sessionId");
  const score = (name: string) => {
    const n = Number(field(form, name));
    return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
  };
  const attitude = score("attitude");
  const content = score("content");
  const delivery = score("delivery");
  const comment = field(form, "comment");
  if (!id || attitude === null || content === null || delivery === null) {
    return failure(t("staff.documents.errors.score"));
  }
  if (comment.length > 1000)
    return failure(t("staff.documents.errors.evalComment"));
  const { error } = await g.supabase.rpc("save_mock_interview_eval", {
    p_session_id: id,
    p_attitude: attitude,
    p_content: content,
    p_delivery: delivery,
    p_comment: comment || null,
  });
  if (error) return rpcFail(error);
  refresh();
  return { ok: true, message: t("staff.documents.eval.saved") };
}
