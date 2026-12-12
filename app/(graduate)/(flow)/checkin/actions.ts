"use server";

/**
 * 3분 체크인 서버 액션: 중간 저장(save_checkin_draft), 제출(submit_checkin), 시작 이벤트.
 * answers의 형식 검사는 RPC(validate_checkin_answers)가 다시 한다. 여기서는 크기와 모양만 본다.
 */
import { getCurrentUser } from "@/lib/auth";
import { getT } from "@/lib/i18n-server";
import {
  messageText,
  parseRpcError,
  rpcErrorMessage,
} from "@/lib/onboarding/errors";
import { screenForAnswerKey, type Screen } from "@/lib/onboarding/checkin-flow";
import { trackEvent } from "@/lib/onboarding/server";
import { FIRST_CHECKIN_DESIGN_STEP } from "@/lib/onboarding/signup-steps";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const MAX_ANSWERS_BYTES = 8192;

function isPlainAnswers(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  try {
    return JSON.stringify(v).length <= MAX_ANSWERS_BYTES;
  } catch {
    return false;
  }
}

export type HelpContact = { name: string; phone: string | null };

export type CheckinResult = {
  firstCheckin: boolean;
  duplicate: boolean;
  graduateStatus: string | null;
  nextStep: "report_employment" | null;
  nextCheckinAt: string | null;
  recommendationCount: number;
  showHelpCard: boolean;
  showCounselingPrompt: boolean;
  helpContacts: HelpContact[];
  afterHours: boolean;
  profileMismatch: string[];
};

export type SubmitCheckinState =
  | { ok: true; result: CheckinResult }
  | { ok: false; message: string; screen: Screen | null };

export type SaveDraftState =
  { ok: true; savedAt: string | null } | { ok: false; message: string };

function toHelpContacts(v: unknown): HelpContact[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter(
      (c): c is { name: unknown; phone: unknown } =>
        c !== null && typeof c === "object",
    )
    .map((c) => ({
      name: typeof c.name === "string" ? c.name : "",
      phone:
        typeof c.phone === "string" && c.phone.trim() !== "" ? c.phone : null,
    }))
    .filter((c) => c.name !== "");
}

/** submit_checkin 반환 JSON → 화면용 (모르는 값은 안전한 기본값) */
function toResult(d: Record<string, unknown>): CheckinResult {
  return {
    firstCheckin: d.first_checkin === true,
    duplicate: d.duplicate === true,
    graduateStatus:
      typeof d.graduate_status === "string" ? d.graduate_status : null,
    nextStep: d.next_step === "report_employment" ? "report_employment" : null,
    nextCheckinAt:
      typeof d.next_checkin_at === "string" ? d.next_checkin_at : null,
    recommendationCount:
      typeof d.recommendation_count === "number" ? d.recommendation_count : 0,
    showHelpCard: d.show_help_card === true,
    showCounselingPrompt: d.show_counseling_prompt === true,
    helpContacts: toHelpContacts(d.help_contacts),
    afterHours: d.after_hours === true,
    profileMismatch: Array.isArray(d.profile_mismatch)
      ? d.profile_mismatch.filter((x): x is string => typeof x === "string")
      : [],
  };
}

export async function saveCheckinDraftAction(
  answers: unknown,
): Promise<SaveDraftState> {
  const t = await getT();
  if (!isPlainAnswers(answers))
    return {
      ok: false,
      message: t("graduate.onboarding.errors.invalidAnswer"),
    };
  if (!isSupabaseConfigured())
    return {
      ok: false,
      message: t("graduate.onboarding.errors.notConfigured"),
    };
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("save_checkin_draft", {
    p_answers: answers,
  });
  if (error)
    return {
      ok: false,
      message: messageText(rpcErrorMessage(parseRpcError(error)), t),
    };
  const savedAt = (data as { saved_at?: unknown } | null)?.saved_at;
  return { ok: true, savedAt: typeof savedAt === "string" ? savedAt : null };
}

export async function submitCheckinAction(
  answers: unknown,
  first: boolean,
): Promise<SubmitCheckinState> {
  const t = await getT();
  if (!isPlainAnswers(answers)) {
    return {
      ok: false,
      message: t("graduate.onboarding.errors.invalidAnswer"),
      screen: null,
    };
  }
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      message: t("graduate.onboarding.errors.notConfigured"),
      screen: null,
    };
  }
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("submit_checkin", {
    p_answers: answers,
  });
  if (error) {
    const parsed = parseRpcError(error);
    return {
      ok: false,
      message: messageText(rpcErrorMessage(parsed), t),
      screen:
        parsed.code === "invalid_answer"
          ? screenForAnswerKey(parsed.detail)
          : null,
    };
  }
  const result = toResult((data ?? {}) as Record<string, unknown>);
  if (first && result.firstCheckin && !result.duplicate) {
    await trackEvent(supabase, "onboarding_step_completed", {
      step: FIRST_CHECKIN_DESIGN_STEP,
      screen: "checkin",
    });
  }
  return { ok: true, result };
}

const ENTRY_POINTS = [
  "mail",
  "home",
  "notification",
  "signup",
  "direct",
] as const;

/** 체크인 첫 문항이 보였을 때: checkin_started (진입 경로), 첫 회면 온보딩 5단계 표시도 */
export async function trackCheckinStartedAction(
  entry: string,
  first: boolean,
  resumed: boolean,
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const user = await getCurrentUser();
  if (!user) return;
  const from = (ENTRY_POINTS as readonly string[]).includes(entry)
    ? entry
    : "direct";
  const supabase = await createServerSupabaseClient();
  await trackEvent(supabase, "checkin_started", {
    entry: from,
    first,
    resumed,
  });
  if (first) {
    await trackEvent(supabase, "onboarding_step_viewed", {
      step: FIRST_CHECKIN_DESIGN_STEP,
      screen: "checkin",
    });
  }
}
