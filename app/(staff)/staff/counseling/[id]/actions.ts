"use server";

import { isExampleModel } from "@/lib/ai/example";
import { refresh } from "next/cache";
import {
  previewPseudonymization,
  summarizeNote,
  type AiCallRecord,
} from "@/lib/ai";
import { t, type MessageKey } from "@/lib/i18n";
import type { ActionState } from "@/lib/staff-core/action-state";
import {
  kstDatePlusDays,
  NOTE_MAX_LENGTH,
  parseNextDue,
  parseSlotRule,
  parseSummaryForm,
} from "@/lib/staff-core/counseling";
import {
  callRpc,
  errorState,
  formString,
  isUuid,
  requireStaffForAction,
} from "@/lib/staff-core/rpc";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const invalid = () => errorState({ code: "invalid_input", detail: null });

/** 상담 메모 저장 (save_counseling_note). 다음 연락일을 주면 그날 할 일이 생긴다 */
export async function saveNoteAction(
  sessionId: string,
  note: string,
  nextDue: string,
  summaryFailed = false,
): Promise<ActionState> {
  const trimmed = note.trim();
  const due = parseNextDue(nextDue, new Date());
  if (
    !isUuid(sessionId) ||
    trimmed === "" ||
    trimmed.length > NOTE_MAX_LENGTH ||
    !due.ok
  )
    return invalid();
  const r = await callRpc("save_counseling_note", {
    p_session_id: sessionId,
    p_note: trimmed,
    p_next_due: due.value,
  });
  if (!r.ok) return errorState(r.error);
  refresh();
  return {
    status: "ok",
    message: t(
      summaryFailed
        ? "staff.core.counseling.note.savedOnly"
        : "staff.core.counseling.note.saved",
    ),
  };
}

/** 가명화에 쓸 졸업생 이름·학번 (담당 상담사만 RLS로 읽힌다) */
async function graduateIdentity(
  sessionId: string,
): Promise<{ name?: string; studentNo?: string } | null> {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("counseling_sessions")
    .select(
      "graduate:graduates!counseling_sessions_graduate_id_fkey(student_no, user:users!graduates_user_id_fkey(name))",
    )
    .eq("id", sessionId)
    .maybeSingle();
  if (!data) return null;
  const pick = (v: unknown) =>
    (Array.isArray(v) ? v[0] : v) as Record<string, unknown> | undefined;
  const grad = pick((data as Record<string, unknown>).graduate);
  const user = pick(grad?.user);
  return {
    name: typeof user?.name === "string" ? user.name : undefined,
    studentNo:
      typeof grad?.student_no === "string" ? grad.student_no : undefined,
  };
}

function splitNames(raw: string): string[] {
  return raw
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s.length <= 20)
    .slice(0, 20);
}

export interface PreviewResult {
  masked: string;
  personCandidates: string[];
  companyCandidates: string[];
  safeToSend: boolean;
}

/** 가명화 미리보기: AI를 부르지 않고 보낼 글만 보여 준다 */
export async function previewAction(
  sessionId: string,
  note: string,
  extraNames: string,
): Promise<ActionState<PreviewResult>> {
  const auth = await requireStaffForAction();
  if (!auth.ok) return errorState(auth.error);
  if (
    !isUuid(sessionId) ||
    note.trim() === "" ||
    note.length > NOTE_MAX_LENGTH
  ) {
    return {
      status: "error",
      message: t("staff.core.counseling.ai.noteRequired"),
    };
  }
  const who = await graduateIdentity(sessionId);
  if (!who) return errorState({ code: "forbidden", detail: null });
  const p = previewPseudonymization(note, {
    graduateName: who.name,
    studentIds: who.studentNo ? [who.studentNo] : [],
    extraNames: splitNames(extraNames),
  });
  return {
    status: "ok",
    message: t(
      p.safeToSend
        ? "staff.core.counseling.ai.previewHint"
        : "staff.core.counseling.ai.unsafe",
    ),
    data: {
      masked: p.masked,
      personCandidates: p.personCandidates,
      companyCandidates: p.companyCandidates,
      safeToSend: p.safeToSend,
    },
  };
}

export interface SummaryDraft {
  /** 목업이 돌려준 예시 결과 */
  isExample: boolean;
  summary: string[];
  nextActions: string[];
  followUpDays: number;
  suggestedNextDue: string;
  remaining: number;
}

type Quota = {
  enabled: boolean;
  used_today: number;
  limit: number;
  remaining: number;
};

const FAILURE_KEYS: Partial<Record<string, MessageKey>> = {
  daily_limit: "staff.core.errors.daily_limit",
};

/**
 * AI 요약 초안 (계획서 summarize_note 서버 액션). 저장하지 않는다. 상담사가 고친 뒤 saveSummaryAction으로 저장.
 * 하루 한도는 settings ai.daily_call_limit와 ai_calls 개수(ai_summary_quota), 호출 기록은 onCall → record_ai_call.
 */
export async function summarizeAction(
  sessionId: string,
  note: string,
  extraNames: string,
): Promise<ActionState<SummaryDraft>> {
  const auth = await requireStaffForAction();
  if (!auth.ok) return errorState(auth.error);
  if (
    !isUuid(sessionId) ||
    note.trim() === "" ||
    note.length > NOTE_MAX_LENGTH
  ) {
    return {
      status: "error",
      message: t("staff.core.counseling.ai.noteRequired"),
    };
  }
  const who = await graduateIdentity(sessionId);
  if (!who) return errorState({ code: "forbidden", detail: null });

  const quota = await callRpc<Quota>("ai_summary_quota");
  if (!quota.ok) return errorState(quota.error);
  if (!quota.data.enabled)
    return errorState({ code: "ai_disabled", detail: null });
  if (quota.data.remaining <= 0)
    return errorState({ code: "daily_limit", detail: null });

  const supabase = await createServerSupabaseClient();
  let sent = false;
  const onCall = async (rec: AiCallRecord) => {
    sent = true;
    // 본문은 넘기지 않는다. 시각은 DB now()로 남는다
    await supabase.rpc("record_ai_call", {
      p_purpose: rec.purpose,
      p_tokens_in: rec.tokensIn,
      p_tokens_out: rec.tokensOut,
    });
  };

  const res = await summarizeNote(
    {
      note,
      userId: auth.user.id,
      graduateName: who.name,
      studentIds: who.studentNo ? [who.studentNo] : [],
      extraNames: splitNames(extraNames),
      quota: { usedToday: quota.data.used_today, limit: quota.data.limit },
    },
    { onCall },
  );
  if (!res.aiGenerated) {
    const key =
      FAILURE_KEYS[res.fallbackReason] ?? "staff.core.counseling.ai.failed";
    return { status: "error", message: t(key) };
  }
  return {
    status: "ok",
    message: t("staff.core.counseling.ai.result"),
    data: {
      isExample: isExampleModel(res.model),
      summary: res.summary.summary,
      nextActions: res.summary.next_actions,
      followUpDays: res.summary.follow_up_days,
      suggestedNextDue: kstDatePlusDays(new Date(), res.summary.follow_up_days),
      remaining: Math.max(quota.data.remaining - (sent ? 1 : 0), 0),
    },
  };
}

/** 상담사가 확인·수정한 요약 저장 (save_counseling_summary). "AI가 작성" 표시를 위해 ai_generated를 함께 둔다 */
export async function saveSummaryAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const sessionId = formString(form, "sessionId");
  const parsed = parseSummaryForm({
    summary: form.get("summary"),
    nextActions: form.get("nextActions"),
    followUpDays: form.get("followUpDays"),
  });
  const due = parseNextDue(formString(form, "nextDue"), new Date());
  if (!isUuid(sessionId)) return invalid();
  if (!parsed.ok) {
    return {
      status: "error",
      message: t(`staff.core.counseling.ai.errors.${parsed.error}`),
    };
  }
  if (!due.ok) return invalid();
  // 화면의 메모도 함께 저장한다 (메모와 요약이 어긋나지 않게). 두 RPC 모두 다시 보내도 결과가 같다
  const note = formString(form, "note");
  if (note !== "") {
    if (note.length > NOTE_MAX_LENGTH) return invalid();
    const saved = await callRpc("save_counseling_note", {
      p_session_id: sessionId,
      p_note: note,
      p_next_due: due.value,
    });
    if (!saved.ok) return errorState(saved.error);
  }
  const r = await callRpc("save_counseling_summary", {
    p_session_id: sessionId,
    p_summary: {
      ...parsed.value,
      ai_generated: formString(form, "isExample") !== "1",
    },
    p_next_action: null,
    p_next_due: due.value,
  });
  if (!r.ok) return errorState(r.error);
  refresh();
  return { status: "ok", message: t("staff.core.counseling.ai.saved") };
}

export async function noShowAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const sessionId = formString(form, "sessionId");
  if (!isUuid(sessionId)) return invalid();
  const r = await callRpc<{
    no_show_count: number;
    next_booking_requires_approval: boolean;
  }>("mark_no_show", {
    p_session_id: sessionId,
  });
  if (!r.ok) return errorState(r.error);
  refresh();
  const msg = t("staff.core.counseling.noShow.saved", {
    count: r.data.no_show_count ?? 1,
  });
  return {
    status: "ok",
    message: r.data.next_booking_requires_approval
      ? `${msg} ${t("staff.core.counseling.noShow.approvalNext")}`
      : msg,
  };
}

export async function approveAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const sessionId = formString(form, "sessionId");
  const decision = formString(form, "decision");
  if (!isUuid(sessionId) || (decision !== "approve" && decision !== "reject"))
    return invalid();
  const r = await callRpc("approve_counseling", {
    p_session_id: sessionId,
    p_approve: decision === "approve",
  });
  if (!r.ok) return errorState(r.error);
  refresh();
  return {
    status: "ok",
    message: t(
      decision === "approve"
        ? "staff.core.counseling.approval.approved"
        : "staff.core.counseling.approval.rejected",
    ),
  };
}

export async function openSlotsAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const parsed = parseSlotRule({
    weekdays: form.getAll("weekdays"),
    start: form.get("start"),
    end: form.get("end"),
    channel: form.get("channel"),
    until: form.get("until"),
  });
  if (!parsed.ok) {
    return {
      status: "error",
      message: t(`staff.core.counseling.slots.errors.${parsed.error}`),
    };
  }
  const r = await callRpc<{ created: number }>("open_slots", {
    p_rule: parsed.rule,
  });
  if (!r.ok)
    return errorState(
      r.error.code === "invalid_input"
        ? { code: "invalid_input", detail: "rule" }
        : r.error,
    );
  refresh();
  return {
    status: "ok",
    message: t("staff.core.counseling.slots.opened", {
      count: r.data.created ?? 0,
    }),
  };
}

export async function stopRuleAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const ruleId = formString(form, "ruleId");
  if (!isUuid(ruleId)) return invalid();
  const r = await callRpc("stop_slot_rule", { p_rule_id: ruleId });
  if (!r.ok) return errorState(r.error);
  refresh();
  return { status: "ok", message: t("staff.core.counseling.slots.stopped") };
}

export async function closeSlotAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const slotId = formString(form, "slotId");
  if (!isUuid(slotId)) return invalid();
  const r = await callRpc<{
    cancelled_session_id: string | null;
    alternatives: unknown[];
  }>("close_slot", {
    p_slot_id: slotId,
  });
  if (!r.ok) return errorState(r.error);
  refresh();
  return {
    status: "ok",
    message: r.data.cancelled_session_id
      ? t("staff.core.counseling.slots.closedWithBooking", {
          count: Array.isArray(r.data.alternatives)
            ? r.data.alternatives.length
            : 0,
        })
      : t("staff.core.counseling.slots.closed"),
  };
}
