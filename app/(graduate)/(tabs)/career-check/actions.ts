"use server";

/**
 * 졸업 1개월 전 진로 확인 체크인 (확장 X3 재학생 연계) → submit_career_check.
 * 기능 스위치·상태·날짜 확인은 RPC가 다시 한다.
 */
import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { t, type MessageKey } from "@/lib/i18n";
import { isCareerOutcome, type CareerOutcome } from "@/lib/students";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type CareerCheckResult =
  { ok: true; outcome: CareerOutcome } | { ok: false; message: string };

const ERROR_KEYS: Record<string, MessageKey> = {
  invalid_input: "graduate.students.careerCheck.errors.invalid_input",
  not_open: "graduate.students.careerCheck.errors.not_open",
  not_pre_graduate: "graduate.students.careerCheck.errors.not_pre_graduate",
  feature_disabled: "graduate.students.careerCheck.errors.feature_disabled",
};

export async function submitCareerCheckAction(
  outcome: string,
): Promise<CareerCheckResult> {
  if (!isCareerOutcome(outcome))
    return { ok: false, message: t(ERROR_KEYS.invalid_input) };
  const user = await getCurrentUser();
  if (!user || !user.isActive || user.role !== "graduate")
    return {
      ok: false,
      message: t("graduate.students.careerCheck.errors.unknown"),
    };
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("submit_career_check", {
    p_outcome: outcome,
  });
  if (error) {
    const key = ERROR_KEYS[error.message];
    return {
      ok: false,
      message: t(key ?? "graduate.students.careerCheck.errors.unknown"),
    };
  }
  refresh();
  return { ok: true, outcome };
}
