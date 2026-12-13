"use server";

/**
 * AI 텍스트 모의면접 (확장 X6, 설계서 "모의면접") 서버 액션.
 *
 * - 면접 열기(start_mock_interview): 하루 3회, 화면이 만든 id로 보낸다(멱등).
 * - 답변 저장·제출(save_mock_interview_answers), 공유(share_mock_interview).
 * - 피드백: begin_interview_feedback(호출 기록·횟수) → 가명화 후 Claude → finish_ai_use(토큰, 못 보냈으면 되돌림)
 *   → save_mock_interview_feedback(같은 호출 id). 합격·불합격 판단 없이 질문별 구조·길이·반복 표현·고칠 점 최대 3개.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { interviewFeedbackWithAi } from "@/lib/ai/documents";
import type { AiCallRecord } from "@/lib/ai/client";
import { requireRole } from "@/lib/auth";
import { JOB_CATEGORY } from "@/lib/codes";
import { getMyInterview } from "@/lib/data/documents";
import { isCompanyType } from "@/lib/documents";
import { docFailure, type DocActionResult } from "@/lib/documents/errors";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/security/validation";
import { createServerSupabaseClient } from "@/lib/supabase/server";

function invalid(): { ok: false; message: string } {
  return { ok: false, message: t("graduate.documents.errors.invalid_input") };
}

const startInput = z.object({
  id: z.uuid(),
  jobTag: z.string().refine((v) => v === "" || JOB_CATEGORY.isCode(v)),
  companyType: z.string().refine(isCompanyType),
});

export async function startInterviewAction(
  input: z.input<typeof startInput>,
): Promise<DocActionResult<{ id: string }>> {
  await requireRole(["graduate"]);
  const parsed = startInput.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("start_mock_interview", {
    p_id: parsed.data.id,
    p_job_tag: parsed.data.jobTag || null,
    p_company_type: parsed.data.companyType,
  });
  if (error) return docFailure(error, "graduate");
  return { ok: true, data: { id: parsed.data.id } };
}

export async function saveAnswersAction(
  id: string,
  answers: string[],
  submit: boolean,
): Promise<DocActionResult> {
  await requireRole(["graduate"]);
  if (
    !isUuid(id) ||
    !Array.isArray(answers) ||
    answers.length > 20 ||
    answers.some((a) => typeof a !== "string" || a.length > 5000)
  )
    return invalid();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("save_mock_interview_answers", {
    p_id: id,
    p_answers: answers,
    p_submit: submit,
  });
  if (error) return docFailure(error, "graduate");
  refresh();
  return {
    ok: true,
    message: t(
      submit
        ? "graduate.documents.interview.submitted"
        : "graduate.documents.interview.draftSaved",
    ),
  };
}

export async function requestFeedbackAction(
  id: string,
): Promise<DocActionResult> {
  const user = await requireRole(["graduate"]);
  if (!isUuid(id)) return invalid();
  const interview = await getMyInterview(user.id, id);
  if (!interview) return docFailure({ message: "not_found" }, "graduate");
  if (interview.status === "feedback_ready") return { ok: true };

  const supabase = await createServerSupabaseClient();
  const begin = await supabase.rpc("begin_interview_feedback", { p_id: id });
  if (begin.error) return docFailure(begin.error, "graduate");
  const callId = (begin.data as { call_id: string }).call_id;

  const { data: g } = await supabase
    .from("graduates")
    .select("student_no")
    .eq("user_id", user.id)
    .maybeSingle();
  const studentNo = (g as { student_no?: string } | null)?.student_no;

  let record: AiCallRecord | null = null;
  const res = await interviewFeedbackWithAi(
    {
      jobTag: interview.job_tag,
      companyType: interview.company_type,
      questions: interview.questions.map((q) => q.text),
      answers: interview.answers,
      userId: user.id,
      graduateName: user.name ?? undefined,
      studentIds: studentNo ? [studentNo] : [],
    },
    {
      onCall: (r) => {
        record = r;
      },
    },
  );
  const sent = record as AiCallRecord | null;
  await supabase.rpc("finish_ai_use", {
    p_call_id: callId,
    p_tokens_in: sent?.tokensIn ?? 0,
    p_tokens_out: sent?.tokensOut ?? 0,
    p_sent: sent !== null,
  });
  if (!res.ok) {
    refresh();
    return {
      ok: false,
      message: t("graduate.documents.interview.feedbackFailed"),
    };
  }
  const saved = await supabase.rpc("save_mock_interview_feedback", {
    p_id: id,
    p_call_id: callId,
    p_feedback: res.feedback,
  });
  if (saved.error) return docFailure(saved.error, "graduate");
  refresh();
  return { ok: true, message: t("graduate.documents.interview.feedbackReady") };
}

export async function shareInterviewAction(
  id: string,
  shared: boolean,
): Promise<DocActionResult> {
  await requireRole(["graduate"]);
  if (!isUuid(id) || typeof shared !== "boolean") return invalid();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("share_mock_interview", {
    p_id: id,
    p_shared: shared,
  });
  if (error) return docFailure(error, "graduate");
  refresh();
  return {
    ok: true,
    message: t(
      shared
        ? "graduate.documents.interview.shareOn"
        : "graduate.documents.interview.shareOff",
    ),
  };
}
