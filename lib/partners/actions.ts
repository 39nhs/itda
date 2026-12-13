"use server";

/**
 * 파트너 포털 서버 액션 (기업 담당자, 졸업생). 상태 변경은 모두 RPC로 하고(멱등), 권한은 RPC 안에서 다시 확인한다.
 * 여기서는 역할을 일찍 확인하고 폼 값을 검사해 칸별 문구를 맞춘다. 결과 모양은 ActionForm이 쓰는 ActionResult.
 */
import { refresh } from "next/cache";
import { getCurrentUser, type Role } from "@/lib/auth";
import { t, type MessageKey } from "@/lib/i18n";
import {
  COMPLETIONS,
  formInput,
  isRejectReason,
  parsePostingForm,
  parseSlotForm,
  type PostingFormField,
} from "@/lib/partners";
import { errorField, partnerErrorMessage } from "@/lib/partners/errors";
import { rateLimitedFor } from "@/lib/security/rate-limit";
import { asRpcClient } from "@/lib/security/rpc";
import { isUuid } from "@/lib/security/validation";
import { failure, type ActionResult } from "@/lib/staff-ops/errors";
import { createServerSupabaseClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createServerSupabaseClient>>;

async function guard(
  role: Role,
): Promise<
  { ok: true; supabase: Supabase } | { ok: false; result: ActionResult<never> }
> {
  let user;
  try {
    user = await getCurrentUser();
  } catch {
    return { ok: false, result: failure(t("partner.errors.unknown")) };
  }
  if (!user || !user.isActive)
    return {
      ok: false,
      result: failure(t("partner.errors.not_authenticated")),
    };
  if (user.role !== role)
    return { ok: false, result: failure(t("partner.errors.forbidden")) };
  const supabase = await createServerSupabaseClient();
  const wait = await rateLimitedFor(
    asRpcClient(supabase),
    "default",
    null,
  ).catch(() => null);
  if (wait !== null)
    return { ok: false, result: failure(t("partner.errors.rate_limited")) };
  return { ok: true, supabase };
}

function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}

function invalid(): ActionResult<never> {
  return failure(t("partner.errors.invalid_input"));
}

const POSTING_FIELD_ERRORS: Record<PostingFormField, MessageKey> = {
  id: "partner.errors.invalid_input",
  job_title: "partner.postings.errors.job_title",
  headcount: "partner.postings.errors.headcount",
  employment_type: "partner.postings.errors.employment_type",
  period: "partner.postings.errors.period",
  location: "partner.postings.errors.location",
  region: "partner.postings.errors.region",
  qualifications: "partner.postings.errors.qualifications",
  description: "partner.postings.errors.description",
  job_tags: "partner.postings.errors.job_tags",
  deadline: "partner.postings.errors.deadline",
  selection_method: "partner.postings.errors.selection_method",
};

function isPostingField(v: unknown): v is PostingFormField {
  return typeof v === "string" && Object.hasOwn(POSTING_FIELD_ERRORS, v);
}

// ───────────────────────────── 기업 담당자 ─────────────────────────────

/** 공고 등록 요청·수정 (partner_save_posting) */
export async function savePostingAction(
  form: FormData,
): Promise<ActionResult<{ id: string }>> {
  const g = await guard("partner");
  if (!g.ok) return g.result;
  const parsed = parsePostingForm(formInput(form), new Date());
  if (!parsed.ok) {
    const message = t(POSTING_FIELD_ERRORS[parsed.field]);
    return failure(message, { [parsed.field]: message });
  }
  const { data, error } = await g.supabase.rpc("partner_save_posting", {
    p_data: parsed.data,
  });
  if (error) {
    const f = errorField(error);
    if (isPostingField(f)) {
      const message = t(POSTING_FIELD_ERRORS[f]);
      return failure(message, { [f]: message });
    }
    return failure(partnerErrorMessage(error));
  }
  const row = data as { id: string; changed: boolean };
  refresh();
  return {
    ok: true,
    message: row.changed
      ? t("partner.postings.form.saved")
      : t("partner.postings.form.unchanged"),
    data: { id: row.id },
  };
}

/** 게시 전 공고 철회 */
export async function withdrawPostingAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard("partner");
  if (!g.ok) return g.result;
  const id = field(form, "posting_id");
  if (!isUuid(id)) return invalid();
  const { error } = await g.supabase.rpc("partner_withdraw_posting", {
    p_posting_id: id,
  });
  if (error) return failure(partnerErrorMessage(error));
  refresh();
  return { ok: true, message: t("partner.postings.withdrawn") };
}

/** 서류 통과·불통과 */
export async function setDocResultAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard("partner");
  if (!g.ok) return g.result;
  const id = field(form, "application_id");
  const result = field(form, "result");
  if (!isUuid(id) || (result !== "pass" && result !== "fail")) return invalid();
  const { error } = await g.supabase.rpc("partner_set_doc_result", {
    p_application_id: id,
    p_result: result,
  });
  if (error) return failure(partnerErrorMessage(error));
  refresh();
  return { ok: true, message: t("partner.applicants.docSaved") };
}

/** 최종 결과 (불합격 사유는 정해진 항목 중 선택) */
export async function setFinalResultAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard("partner");
  if (!g.ok) return g.result;
  const id = field(form, "application_id");
  const result = field(form, "result");
  const reason = field(form, "reason");
  if (!isUuid(id) || (result !== "pass" && result !== "fail")) return invalid();
  if (reason !== "" && !isRejectReason(reason)) return invalid();
  const { error } = await g.supabase.rpc("partner_set_final_result", {
    p_application_id: id,
    p_result: result,
    p_reason: result === "fail" && reason !== "" ? reason : null,
  });
  if (error) return failure(partnerErrorMessage(error));
  refresh();
  return { ok: true, message: t("partner.applicants.finalSaved") };
}

/** 종료 보고 (수료 여부, 정규 전환 여부) */
export async function reportOutcomeAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard("partner");
  if (!g.ok) return g.result;
  const id = field(form, "application_id");
  const completion = field(form, "completion");
  const converted = field(form, "converted");
  if (
    !isUuid(id) ||
    !(COMPLETIONS as readonly string[]).includes(completion) ||
    !["", "yes", "no"].includes(converted)
  )
    return invalid();
  const { error } = await g.supabase.rpc("partner_report_outcome", {
    p_application_id: id,
    p_completion: completion,
    p_converted: converted === "" ? null : converted === "yes",
  });
  if (error) return failure(partnerErrorMessage(error));
  refresh();
  return { ok: true, message: t("partner.applicants.outcomeSaved") };
}

/** 연락처 보기 (면접 확정 뒤, 감사 로그) */
export async function revealContactAction(form: FormData): Promise<
  ActionResult<{
    name: string | null;
    email: string | null;
    phone: string | null;
  }>
> {
  const g = await guard("partner");
  if (!g.ok) return g.result;
  const id = field(form, "application_id");
  if (!isUuid(id)) return invalid();
  const { data, error } = await g.supabase.rpc("partner_reveal_contact", {
    p_application_id: id,
  });
  if (error) return failure(partnerErrorMessage(error));
  const row = data as {
    name: string | null;
    email: string | null;
    phone: string | null;
  };
  return { ok: true, data: row };
}

const SLOT_FIELD_ERRORS = {
  starts_at: "partner.interviews.errors.starts_at",
  minutes: "partner.interviews.errors.minutes",
  place: "partner.interviews.errors.place",
  capacity: "partner.interviews.errors.capacity",
} as const satisfies Record<string, MessageKey>;

/** 면접 가능 시간 등록 */
export async function addSlotAction(form: FormData): Promise<ActionResult> {
  const g = await guard("partner");
  if (!g.ok) return g.result;
  const postingId = field(form, "posting_id");
  if (!isUuid(postingId)) return invalid();
  const parsed = parseSlotForm(formInput(form), new Date());
  if (!parsed.ok) {
    const message = t(SLOT_FIELD_ERRORS[parsed.field]);
    return failure(message, { [parsed.field]: message });
  }
  const { data, error } = await g.supabase.rpc("partner_add_interview_slot", {
    p_posting_id: postingId,
    p_starts_at: parsed.data.starts_at,
    p_ends_at: parsed.data.ends_at,
    p_place: parsed.data.place,
    p_capacity: parsed.data.capacity,
  });
  if (error) return failure(partnerErrorMessage(error));
  refresh();
  return {
    ok: true,
    message: (data as { created: boolean }).created
      ? t("partner.interviews.slotAdded")
      : t("partner.interviews.slotExists"),
  };
}

export async function deleteSlotAction(form: FormData): Promise<ActionResult> {
  const g = await guard("partner");
  if (!g.ok) return g.result;
  const id = field(form, "slot_id");
  if (!isUuid(id)) return invalid();
  const { error } = await g.supabase.rpc("partner_delete_interview_slot", {
    p_slot_id: id,
  });
  if (error) return failure(partnerErrorMessage(error));
  refresh();
  return { ok: true, message: t("partner.interviews.slotDeleted") };
}

/** 통과자에게 시간 선택 요청 */
export async function requestChoiceAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard("partner");
  if (!g.ok) return g.result;
  const postingId = field(form, "posting_id");
  if (!isUuid(postingId)) return invalid();
  const { data, error } = await g.supabase.rpc(
    "partner_request_interview_choice",
    { p_posting_id: postingId },
  );
  if (error) return failure(partnerErrorMessage(error));
  refresh();
  const n = (data as { requested: number }).requested;
  return {
    ok: true,
    message:
      n > 0
        ? t("partner.interviews.requested", { count: n })
        : t("partner.interviews.requestedNone"),
  };
}

// ───────────────────────────── 졸업생 ─────────────────────────────

/** 기업 정보 제공 동의·철회 */
export async function setPartnerConsentAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard("graduate");
  if (!g.ok) return g.result;
  const programId = field(form, "program_id");
  const consent = field(form, "consent");
  if (!isUuid(programId) || (consent !== "true" && consent !== "false"))
    return invalid();
  const { error } = await g.supabase.rpc("set_partner_consent", {
    p_program_id: programId,
    p_consent: consent === "true",
  });
  if (error) return failure(partnerErrorMessage(error));
  refresh();
  return {
    ok: true,
    message:
      consent === "true"
        ? t("graduate.partners.consent.given")
        : t("graduate.partners.consent.withdrawn"),
  };
}

/** 면접 시간 고르기 */
export async function chooseInterviewSlotAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard("graduate");
  if (!g.ok) return g.result;
  const applicationId = field(form, "application_id");
  const slotId = field(form, "slot_id");
  if (!isUuid(applicationId) || !isUuid(slotId)) return invalid();
  const { error } = await g.supabase.rpc("choose_partner_interview_slot", {
    p_application_id: applicationId,
    p_slot_id: slotId,
  });
  if (error) return failure(partnerErrorMessage(error));
  refresh();
  return { ok: true, message: t("graduate.partners.interview.chosen") };
}
