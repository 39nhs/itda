"use server";

/**
 * 프로그램 평가·사후관리 서버 액션 (졸업생). 상태 변경은 모두 RPC로 하고, 같은 요청을 두 번 보내도 결과가 같다.
 * 입력 모양만 여기서 보고, 값 검사는 RPC가 다시 한다.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { getT } from "@/lib/i18n-server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  FOLLOWUP_HELP,
  FOLLOWUP_INTENTS,
  SURVEY_CHOICES,
  SURVEY_COMMENT_MAX,
} from "./codes";
import { surveyErrorMessageKey } from "./errors";
import {
  parseCheckinExtras,
  parseFollowupSubmit,
  type CheckinExtraQuestion,
  type FollowupSubmitResult,
} from "./parse";

export type SurveyActionResult<T = null> =
  { ok: true; data: T } | { ok: false; message: string };

/** 오류 문구는 요청 locale로 (확장 X13 영어 화면) */
async function fail(error: { message?: string | null } | null): Promise<{
  ok: false;
  message: string;
}> {
  const t = await getT();
  return { ok: false, message: t(surveyErrorMessageKey(error)) };
}

const invalid = () => fail({ message: "invalid_input" });

// ───────────── 종료 설문 ─────────────

const surveyInput = z.object({
  applicationId: z.uuid(),
  score: z.number().int().min(1).max(5),
  choices: z.array(z.enum(SURVEY_CHOICES)).max(SURVEY_CHOICES.length),
  comment: z.string().trim().max(SURVEY_COMMENT_MAX),
  publicConsent: z.boolean(),
});

export type SurveyInput = z.input<typeof surveyInput>;

export async function submitSurveyAction(
  input: SurveyInput,
): Promise<SurveyActionResult> {
  await requireRole(["graduate"], "/home");
  const parsed = surveyInput.safeParse(input);
  if (!parsed.success) return invalid();
  const { applicationId, score, choices, comment, publicConsent } = parsed.data;
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("submit_program_survey", {
    p_application_id: applicationId,
    p_score: score,
    p_choices: [...new Set(choices)],
    p_comment: comment || null,
    p_public_consent: publicConsent && comment !== "",
  });
  if (error) return fail(error);
  refresh();
  return { ok: true, data: null };
}

// ───────────── 체크인에 붙인 문항 ─────────────

/** 체크인 완료 화면이 붙일 문항을 받는다. 실패하면 빈 목록 (체크인 결과 화면은 그대로) */
export async function loadCheckinExtrasAction(): Promise<
  CheckinExtraQuestion[]
> {
  if (!isSupabaseConfigured()) return [];
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("checkin_extra_questions");
  if (error) {
    console.error("[surveys] checkin_extra_questions 실패", error);
    return [];
  }
  return parseCheckinExtras(data);
}

const outcomeInput = z.object({
  targetId: z.uuid(),
  answer: z.union([
    z.object({ skip: z.literal(true) }),
    z.object({
      documents: z.boolean(),
      interview: z.boolean(),
      employed: z.boolean(),
    }),
  ]),
});

export type OutcomeInput = z.input<typeof outcomeInput>;

export async function answerProgramOutcomeAction(
  input: OutcomeInput,
): Promise<SurveyActionResult> {
  await requireRole(["graduate"], "/checkin");
  const parsed = outcomeInput.safeParse(input);
  if (!parsed.success) return invalid();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("answer_checkin_extra", {
    p_kind: "program_outcome",
    p_target_id: parsed.data.targetId,
    p_answer: parsed.data.answer,
  });
  if (error) return fail(error);
  return { ok: true, data: null };
}

// ───────────── 사후관리 ─────────────

const followupInput = z.object({
  followupId: z.uuid(),
  satisfaction: z.number().int().min(1).max(5),
  intent: z.enum(FOLLOWUP_INTENTS),
  help: z.enum(FOLLOWUP_HELP).nullable(),
  mentor: z.boolean().nullable(),
});

export type FollowupInput = z.input<typeof followupInput>;

export async function submitFollowupAction(
  input: FollowupInput,
): Promise<SurveyActionResult<FollowupSubmitResult>> {
  await requireRole(["graduate"], "/followup");
  const parsed = followupInput.safeParse(input);
  if (!parsed.success) return invalid();
  const { followupId, satisfaction, intent, help, mentor } = parsed.data;
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("submit_followup", {
    p_followup_id: followupId,
    p_satisfaction: satisfaction,
    p_intent: intent,
    p_help: help,
    p_mentor: mentor,
  });
  if (error) return fail(error);
  refresh();
  return { ok: true, data: parseFollowupSubmit(data) };
}

export async function setFollowupEnabledAction(
  enabled: boolean,
): Promise<SurveyActionResult<{ enabled: boolean }>> {
  await requireRole(["graduate"], "/followup");
  if (typeof enabled !== "boolean") return invalid();
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("set_followup_enabled", {
    p_enabled: enabled,
  });
  if (error) return fail(error);
  refresh();
  return {
    ok: true,
    data: {
      enabled: (data as { enabled?: unknown } | null)?.enabled !== false,
    },
  };
}
