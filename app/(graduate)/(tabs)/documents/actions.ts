"use server";

/**
 * 서류 준비(확장 X6) 서버 액션: 이력서·자기소개서 저장, PDF 붙이기, AI 1차 점검, 상담사 첨삭 신청, 신청서 첨부.
 *
 * - 액션마다 requireRole(["graduate"])로 다시 확인한다. 권한·한도의 최종 판단은 RPC가 한다.
 * - 같은 요청을 두 번 보내도 결과가 같다: 새 이력서·자기소개서·첨삭 신청은 화면이 미리 만든 id로 보낸다.
 * - AI 1차 점검: begin_ai_use(하루 한도, ai_calls에 한 줄) → 가명화 후 Claude 호출 → finish_ai_use(토큰 수, 못 보냈으면 되돌림).
 *   보낸 본문과 결과는 저장하지 않는다. 결과는 "참고 의견"이다.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import {
  checkDocumentWithAi,
  type DocumentCheckItem,
} from "@/lib/ai/documents";
import type { AiCallRecord } from "@/lib/ai/client";
import { isExampleModel } from "@/lib/ai/example";
import { requireRole } from "@/lib/auth";
import {
  checkEssayRules,
  checkResumeRules,
  essayParagraphs,
  isEssayQuestionType,
  isOwnResumePath,
  normalizeResumeContent,
  parseResumeInput,
  resumeParagraphs,
  ESSAY_LIMITS,
  REVIEW_LIMITS,
  type Paragraph,
  type RuleFinding,
} from "@/lib/documents";
import { docFailure, type DocActionResult } from "@/lib/documents/errors";
import { t } from "@/lib/i18n";
import { createEvidenceSignedUrl } from "@/lib/security/evidence";
import { isUuid } from "@/lib/security/validation";
import { createServerSupabaseClient } from "@/lib/supabase/server";

function invalid(): { ok: false; message: string } {
  return { ok: false, message: t("graduate.documents.errors.invalid_input") };
}

// ═════════════ 이력서 ═════════════

export async function saveResumeAction(input: {
  id: string;
  title: string;
  jobTag: string;
  content: unknown;
  expectedVersion: number | null;
}): Promise<DocActionResult<{ version: number }>> {
  await requireRole(["graduate"]);
  if (!isUuid(input.id)) return invalid();
  const parsed = parseResumeInput(input);
  if (!parsed.ok)
    return {
      ok: false,
      message: t(
        parsed.error === "title"
          ? "graduate.documents.errors.title"
          : parsed.error === "html"
            ? "graduate.documents.errors.html"
            : "graduate.documents.errors.content",
      ),
    };
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("save_resume", {
    p_id: input.id,
    p_data: parsed.data,
    p_expected_version: input.expectedVersion,
  });
  if (error) return docFailure(error, "graduate");
  refresh();
  return {
    ok: true,
    message: t("graduate.documents.resume.saved"),
    data: { version: Number((data as { version: number }).version) },
  };
}

export async function deleteResumeAction(id: string): Promise<DocActionResult> {
  await requireRole(["graduate"]);
  if (!isUuid(id)) return invalid();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("delete_resume", { p_id: id });
  if (error) return docFailure(error, "graduate");
  refresh();
  return { ok: true, message: t("graduate.documents.resume.deleted") };
}

/** 브라우저가 proofs 버킷 <uid>/resumes/<id>.pdf에 올린 뒤 경로를 붙인다. null이면 뗀다 */
export async function setResumeFileAction(
  id: string,
  path: string | null,
): Promise<DocActionResult> {
  const user = await requireRole(["graduate"]);
  if (!isUuid(id)) return invalid();
  if (path !== null && !isOwnResumePath(user.id, path)) return invalid();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("set_resume_file", {
    p_id: id,
    p_path: path,
  });
  if (error) return docFailure(error, "graduate");
  refresh();
  return {
    ok: true,
    message: t(
      path
        ? "graduate.documents.resume.file.attached"
        : "graduate.documents.resume.file.removed",
    ),
  };
}

/** 올린 PDF 10분 링크 (본인 세션, Storage 정책이 권한을 판단) */
export async function resumeFileUrlAction(
  id: string,
): Promise<DocActionResult<{ url: string }>> {
  const user = await requireRole(["graduate"]);
  if (!isUuid(id)) return invalid();
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("resumes")
    .select("file_path")
    .eq("id", id)
    .eq("graduate_id", user.id)
    .maybeSingle();
  const url = await createEvidenceSignedUrl(
    (data as { file_path: string | null } | null)?.file_path,
  );
  if (!url)
    return {
      ok: false,
      message: t("graduate.documents.resume.file.openFailed"),
    };
  return { ok: true, data: { url } };
}

// ═════════════ 자기소개서 ═════════════

const essayInput = z.object({
  id: z.uuid(),
  company: z.string().trim().max(ESSAY_LIMITS.company),
  questionType: z.string().refine(isEssayQuestionType),
  question: z.string().trim().min(1).max(ESSAY_LIMITS.question),
  answer: z.string().max(10000),
});

export async function saveEssayAction(
  input: z.input<typeof essayInput>,
): Promise<DocActionResult<{ version: number }>> {
  await requireRole(["graduate"]);
  const parsed = essayInput.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("save_essay", {
    p_id: parsed.data.id,
    p_data: {
      company: parsed.data.company || null,
      question_type: parsed.data.questionType,
      question: parsed.data.question,
      answer: parsed.data.answer,
    },
  });
  if (error) return docFailure(error, "graduate");
  refresh();
  return {
    ok: true,
    message: t("graduate.documents.essays.saved"),
    data: { version: Number((data as { version: number }).version) },
  };
}

export async function deleteEssayAction(id: string): Promise<DocActionResult> {
  await requireRole(["graduate"]);
  if (!isUuid(id)) return invalid();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("delete_essay", { p_id: id });
  if (error) return docFailure(error, "graduate");
  refresh();
  return { ok: true, message: t("graduate.documents.essays.deleted") };
}

// ═════════════ AI 1차 점검 ═════════════

export interface CheckResult {
  rules: RuleFinding[];
  paragraphs: Paragraph[];
  /** AI 참고 의견. AI를 쓰지 못했으면 null */
  ai: DocumentCheckItem[] | null;
  /** 목업이 돌려준 예시 의견 */
  isExample?: boolean;
  /** AI를 쓰지 못한 이유 문구 (한도·꺼짐·오류) */
  aiMessage: string | null;
  remaining: number | null;
}

async function graduateIdentity(userId: string, name: string | null) {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("graduates")
    .select("student_no")
    .eq("user_id", userId)
    .maybeSingle();
  const studentNo = (data as { student_no?: string } | null)?.student_no;
  return {
    graduateName: name ?? undefined,
    studentIds: studentNo ? [studentNo] : [],
  };
}

/**
 * 저장된 문서를 점검한다. 규칙 점검(빠진 항목·분량·모호한 표현)은 늘, AI 참고 의견은 한도 안에서만.
 * 저장하지 않은 고침은 점검하지 않는다 (화면이 먼저 저장하게 한다).
 */
export async function checkDocumentAction(
  kind: "resume" | "essay",
  id: string,
): Promise<DocActionResult<CheckResult>> {
  const user = await requireRole(["graduate"]);
  if (!isUuid(id) || (kind !== "resume" && kind !== "essay")) return invalid();
  const supabase = await createServerSupabaseClient();

  let paragraphs: Paragraph[];
  let rules: RuleFinding[];
  let jobTag: string | null = null;
  let question: string | null = null;
  if (kind === "resume") {
    const { data } = await supabase
      .from("resumes")
      .select("content, job_tag")
      .eq("id", id)
      .eq("graduate_id", user.id)
      .maybeSingle();
    if (!data) return docFailure({ message: "not_found" }, "graduate");
    const row = data as { content: unknown; job_tag: string | null };
    const content = normalizeResumeContent(row.content);
    paragraphs = resumeParagraphs(content);
    rules = checkResumeRules(content);
    jobTag = row.job_tag;
  } else {
    const { data } = await supabase
      .from("essays")
      .select("question, answer")
      .eq("id", id)
      .eq("graduate_id", user.id)
      .maybeSingle();
    if (!data) return docFailure({ message: "not_found" }, "graduate");
    const row = data as { question: string; answer: string };
    const { data: ov } = await supabase.rpc("documents_overview");
    const max =
      Number((ov as { essay_answer_max?: number } | null)?.essay_answer_max) ||
      2000;
    paragraphs = essayParagraphs(row.answer);
    rules = checkEssayRules(row.answer, max);
    question = row.question;
    // 희망 직무: 최근 체크인 첫 번째 직무 (없으면 정하지 않음)
    const { data: ck } = await supabase
      .from("checkins")
      .select("desired_jobs")
      .eq("graduate_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    jobTag =
      (ck as { desired_jobs?: string[] } | null)?.desired_jobs?.[0] ?? null;
  }

  const base: CheckResult = {
    rules,
    paragraphs,
    ai: null,
    aiMessage: null,
    remaining: null,
  };
  if (paragraphs.length === 0) {
    return {
      ok: true,
      data: { ...base, aiMessage: t("graduate.documents.check.emptyDocument") },
    };
  }

  const begin = await supabase.rpc("begin_ai_use", {
    p_purpose: "document_check",
  });
  if (begin.error) {
    return {
      ok: true,
      data: {
        ...base,
        aiMessage: docFailure(begin.error, "graduate").message,
        remaining: 0,
      },
    };
  }
  const { call_id: callId, remaining } = begin.data as {
    call_id: string;
    remaining: number;
  };

  let record: AiCallRecord | null = null;
  const res = await checkDocumentWithAi(
    {
      kind,
      jobTag,
      question,
      paragraphs,
      userId: user.id,
      ...(await graduateIdentity(user.id, user.name)),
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
    return {
      ok: true,
      data: {
        ...base,
        aiMessage: t("graduate.documents.check.aiFailed"),
        remaining: sent ? remaining : remaining + 1,
      },
    };
  }
  return {
    ok: true,
    data: {
      ...base,
      ai: res.items,
      isExample: isExampleModel(res.model),
      remaining: sent ? remaining : remaining + 1,
    },
  };
}

// ═════════════ 상담사 첨삭 신청 ═════════════

const reviewInput = z.object({
  id: z.uuid(),
  doc: z.string().regex(/^(resume|essay):[0-9a-f-]{36}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(REVIEW_LIMITS.note),
});

export async function requestReviewAction(
  input: z.input<typeof reviewInput>,
): Promise<DocActionResult> {
  await requireRole(["graduate"]);
  const parsed = reviewInput.safeParse(input);
  if (!parsed.success) return invalid();
  const [docType, docId] = parsed.data.doc.split(":");
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("request_review", {
    p_id: parsed.data.id,
    p_doc_type: docType,
    p_doc_id: docId,
    p_due_date: parsed.data.dueDate,
    p_note: parsed.data.note || null,
  });
  if (error) return docFailure(error, "graduate");
  refresh();
  return { ok: true, message: t("graduate.documents.review.requested") };
}

export async function cancelReviewAction(id: string): Promise<DocActionResult> {
  await requireRole(["graduate"]);
  if (!isUuid(id)) return invalid();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("cancel_review", { p_id: id });
  if (error) return docFailure(error, "graduate");
  refresh();
  return { ok: true, message: t("graduate.documents.review.cancelled") };
}

// ═════════════ 신청서 첨부 ═════════════

export async function attachResumeAction(
  programId: string,
  resumeId: string | null,
): Promise<DocActionResult> {
  await requireRole(["graduate"]);
  if (!isUuid(programId) || (resumeId !== null && !isUuid(resumeId)))
    return invalid();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("attach_resume", {
    p_program_id: programId,
    p_resume_id: resumeId,
  });
  if (error) return docFailure(error, "graduate");
  refresh();
  return {
    ok: true,
    message: t(
      resumeId
        ? "graduate.documents.apply.attached"
        : "graduate.documents.apply.detached",
    ),
  };
}
