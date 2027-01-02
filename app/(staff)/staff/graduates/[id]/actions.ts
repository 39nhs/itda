"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import {
  CONTACT_CHANNEL,
  CONTACT_RESULT,
  COUNSELING_CHANNEL,
  COUNSELING_KIND,
} from "@/lib/codes";
import { t } from "@/lib/i18n";
import type { ActionState } from "@/lib/staff-core/action-state";
import {
  callRpc,
  errorState,
  formString,
  isUuid,
  requireStaffForAction,
} from "@/lib/staff-core/rpc";

const invalid = () => errorState({ code: "invalid_input", detail: null });

/** 연락처 전체 보기: reveal_graduate_contact가 감사 로그(contact_viewed)를 남기고 전체 값을 돌려준다 */
export async function revealContactAction(
  _prev: ActionState<{ phone: string | null; email: string | null }>,
  form: FormData,
): Promise<ActionState<{ phone: string | null; email: string | null }>> {
  const graduateId = formString(form, "graduateId");
  if (!isUuid(graduateId)) return invalid();
  const r = await callRpc<{ phone: string | null; email: string | null }>(
    "reveal_graduate_contact",
    {
      p_graduate_id: graduateId,
    },
  );
  if (!r.ok) return errorState(r.error);
  return {
    status: "ok",
    message: t("staff.core.graduate.profile.revealed"),
    data: { phone: r.data.phone ?? null, email: r.data.email ?? null },
  };
}

export type SensitiveRow = {
  id: string;
  createdAt: string;
  mood: number | null;
  memo: string | null;
};

export type SensitiveNotes = {
  /** 졸업생이 마음 상태 공유에 동의했는가. 아니면 mood는 모두 null */
  moodShared: boolean;
  rows: SensitiveRow[];
};

/** 마음 상태·메모 보기: counselor_checkin_notes가 담당인지 확인하고 감사 로그(sensitive_viewed)를 남긴 뒤 돌려준다 */
export async function revealSensitiveAction(
  _prev: ActionState<SensitiveNotes>,
  form: FormData,
): Promise<ActionState<SensitiveNotes>> {
  const graduateId = formString(form, "graduateId");
  if (!isUuid(graduateId)) return invalid();
  const r = await callRpc<{
    mood_shared: boolean;
    rows: {
      id: string;
      created_at: string;
      mood: number | null;
      memo: string | null;
    }[];
  }>("counselor_checkin_notes", { p_graduate_id: graduateId });
  if (!r.ok) return errorState(r.error);
  return {
    status: "ok",
    message: t("staff.core.graduate.sensitive.hint"),
    data: {
      moodShared: r.data.mood_shared,
      rows: r.data.rows.map((c) => ({
        id: c.id,
        createdAt: c.created_at,
        mood: c.mood,
        memo: c.memo,
      })),
    },
  };
}

/** 빠른 연락 기록 (log_contact). 1분 안 같은 기록은 RPC가 새로 만들지 않는다 */
export async function logContactAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const graduateId = formString(form, "graduateId");
  const channel = formString(form, "channel");
  const result = formString(form, "result");
  if (
    !isUuid(graduateId) ||
    !CONTACT_CHANNEL.isCode(channel) ||
    !CONTACT_RESULT.isCode(result)
  )
    return invalid();
  const r = await callRpc<{ duplicate: boolean }>("log_contact", {
    p_graduate_id: graduateId,
    p_channel: channel,
    p_result: result,
  });
  if (!r.ok) return errorState(r.error);
  refresh();
  return {
    status: "ok",
    message: t(
      r.data?.duplicate
        ? "staff.core.graduate.contact.duplicate"
        : "staff.core.graduate.contact.saved",
    ),
  };
}

/** 위기 신호 연락 결과 (record_crisis_contact) */
export async function recordCrisisContactAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const signalId = formString(form, "signalId");
  const channel = formString(form, "channel");
  const result = formString(form, "result");
  if (
    !isUuid(signalId) ||
    !CONTACT_CHANNEL.isCode(channel) ||
    !CONTACT_RESULT.isCode(result)
  )
    return invalid();
  const r = await callRpc<{ closed: boolean }>("record_crisis_contact", {
    p_signal_id: signalId,
    p_channel: channel,
    p_result: result,
  });
  if (!r.ok) return errorState(r.error);
  refresh();
  return {
    status: "ok",
    message: t(
      r.data?.closed
        ? "staff.core.graduate.crisis.savedClosed"
        : "staff.core.graduate.crisis.saved",
    ),
  };
}

export async function verifyEmploymentAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const employmentId = formString(form, "employmentId");
  if (!isUuid(employmentId)) return invalid();
  const r = await callRpc("verify_employment", {
    p_employment_id: employmentId,
  });
  if (!r.ok) return errorState(r.error);
  refresh();
  return {
    status: "ok",
    message: t("staff.core.graduate.employment.verified"),
  };
}

export async function rejectEmploymentAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const employmentId = formString(form, "employmentId");
  const reason = formString(form, "reason");
  if (!isUuid(employmentId) || reason === "" || reason.length > 200)
    return invalid();
  const r = await callRpc("reject_employment", {
    p_employment_id: employmentId,
    p_reason: reason,
  });
  if (!r.ok) return errorState(r.error);
  refresh();
  return {
    status: "ok",
    message: t("staff.core.graduate.employment.rejected"),
  };
}

/** 예약 없이 한 상담의 기록 만들기 → 상담 기록 화면으로 */
export async function createCounselingRecordAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const auth = await requireStaffForAction();
  if (!auth.ok) return errorState(auth.error);
  const graduateId = formString(form, "graduateId");
  const channel = formString(form, "channel");
  const kind = formString(form, "kind");
  if (
    !isUuid(graduateId) ||
    (channel !== "" && !COUNSELING_CHANNEL.isCode(channel)) ||
    (kind !== "" && !COUNSELING_KIND.isCode(kind))
  ) {
    return invalid();
  }
  const r = await callRpc<{ session_id: string }>("create_counseling_record", {
    p_graduate_id: graduateId,
    p_channel: channel || null,
    p_kind: kind || null,
  });
  if (!r.ok) return errorState(r.error);
  redirect(`/staff/counseling/${r.data.session_id}`);
}
