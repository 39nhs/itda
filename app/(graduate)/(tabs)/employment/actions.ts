"use server";

/**
 * 취업 소식 서버 액션: report_employment(취업 등록 → 상담사 확인 요청), report_resignation(퇴사 → 활동 중).
 * 증빙 파일은 브라우저가 Storage(proofs 버킷, 본인 uid 폴더)에 먼저 올리고, 여기에는 경로만 넘긴다.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isDateOnly } from "@/lib/support/employment";
import {
  errorResult,
  invalidResult,
  type ActionResult,
} from "@/lib/support/errors";
import { isOwnProofPath } from "@/lib/support/files";

const TEXT_MAX = 100;
const REASON_MAX = 200;

const dateOnly = z.string().refine(isDateOnly);

const reportInput = z.object({
  company: z.string().trim().min(1).max(TEXT_MAX),
  jobTitle: z.string().trim().max(TEXT_MAX),
  startDate: dateOnly,
  filePath: z.string().nullable(),
});

export type ReportEmploymentInput = z.input<typeof reportInput>;

export async function reportEmploymentAction(
  input: ReportEmploymentInput,
): Promise<ActionResult<{ employmentId: string }>> {
  const user = await requireRole(["graduate"], "/employment");
  const parsed = reportInput.safeParse(input);
  if (!parsed.success) return invalidResult();
  const { company, jobTitle, startDate, filePath } = parsed.data;
  if (filePath !== null && !isOwnProofPath(filePath, user.id)) {
    return invalidResult();
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("report_employment", {
    p_company: company,
    p_job_title: jobTitle || null,
    p_start_date: startDate,
    p_file_path: filePath,
  });
  if (error) return errorResult(error);
  refresh();
  return {
    ok: true,
    data: { employmentId: (data as { employment_id: string }).employment_id },
  };
}

const resignInput = z.object({
  employmentId: z.uuid(),
  endDate: dateOnly,
  reason: z.string().trim().max(REASON_MAX),
});

export type ReportResignationInput = z.input<typeof resignInput>;

export async function reportResignationAction(
  input: ReportResignationInput,
): Promise<ActionResult<{ status: string }>> {
  await requireRole(["graduate"], "/employment");
  const parsed = resignInput.safeParse(input);
  if (!parsed.success) return invalidResult();
  const { employmentId, endDate, reason } = parsed.data;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("report_resignation", {
    p_employment_id: employmentId,
    p_end_date: endDate,
    p_reason: reason || null,
  });
  if (error) return errorResult(error);
  refresh();
  return { ok: true, data: { status: (data as { status: string }).status } };
}
