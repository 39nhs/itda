"use server";

/**
 * 기업 파트너 관리(관리자, 확장 X11) 서버 액션: 협약 기업 등록·수정(upsert_partner), 담당자 초대(set_partner_user),
 * 잠금 풀기(unlock_partner_user), 공고 검토(review_partner_posting). 권한은 RPC 안에서 is_admin()으로 다시 확인한다.
 * 담당자 계정은 관리자 초대로만 만든다 (상담사 초대와 같이 서버가 service role로 초대 메일을 보낸다).
 */
import { refresh } from "next/cache";
import { kstLocalToUtc } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/i18n";
import {
  formInput,
  parsePartnerForm,
  type PartnerFormField,
} from "@/lib/partners";
import { staffPartnerErrorMessage } from "@/lib/partners/errors";
import { failure, type ActionResult } from "@/lib/staff-ops/errors";
import { field, guardAction, uuidField } from "@/lib/staff-ops/guard";
import { createServiceRoleClient } from "@/lib/supabase/admin";

function invalid(): ActionResult<never> {
  return failure(t("staff.partners.errors.invalid_input"));
}

const PARTNER_FIELD_ERRORS: Record<PartnerFormField, MessageKey> = {
  id: "staff.partners.errors.invalid_input",
  name: "staff.partners.partners.errors.name",
  agreement: "staff.partners.partners.errors.agreement",
  note: "staff.partners.partners.errors.note",
};

export async function savePartnerAction(form: FormData): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const parsed = parsePartnerForm(formInput(form));
  if (!parsed.ok) {
    const message = t(PARTNER_FIELD_ERRORS[parsed.field]);
    return failure(message, { [parsed.field]: message });
  }
  const { data, error } = await g.supabase.rpc("upsert_partner", {
    p_data: parsed.data,
  });
  if (error) return failure(staffPartnerErrorMessage(error));
  const row = data as { name: string; changed: boolean };
  refresh();
  return {
    ok: true,
    message: row.changed
      ? t("staff.partners.partners.saved", { name: row.name })
      : t("staff.partners.partners.unchanged"),
  };
}

function serviceClientOrNull() {
  try {
    return createServiceRoleClient();
  } catch {
    return null;
  }
}

export async function invitePartnerUserAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const email = field(form, "email").toLowerCase();
  const name = field(form, "name");
  const partnerId = uuidField(form, "partner_id");
  if (
    !partnerId ||
    !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
    email.length > 254 ||
    name.length > 100
  )
    return invalid();

  // 이미 있는 계정이면 초대 메일 없이 담당자로 지정한다
  const { data: existing, error: findError } = await g.supabase
    .from("users")
    .select("id")
    .eq("email", email)
    .maybeSingle<{ id: string }>();
  if (findError) return failure(staffPartnerErrorMessage(findError));

  let userId = existing?.id ?? null;
  if (!userId) {
    const admin = serviceClientOrNull();
    if (!admin) return failure(t("staff.partners.users.inviteUnavailable"));
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
      data: name ? { name } : undefined,
    });
    if (error || !data.user) return failure(t("staff.partners.errors.unknown"));
    userId = data.user.id;
  }

  const { data: result, error } = await g.supabase.rpc("set_partner_user", {
    p_user_id: userId,
    p_partner_id: partnerId,
  });
  if (error) return failure(staffPartnerErrorMessage(error));
  refresh();
  return {
    ok: true,
    message: (result as { changed: boolean }).changed
      ? t("staff.partners.users.invited")
      : t("staff.partners.users.unchanged"),
  };
}

export async function unlockPartnerUserAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const userId = uuidField(form, "user_id");
  if (!userId) return invalid();
  const { error } = await g.supabase.rpc("unlock_partner_user", {
    p_user_id: userId,
  });
  if (error) return failure(staffPartnerErrorMessage(error));
  refresh();
  return { ok: true, message: t("staff.partners.users.unlocked") };
}

function kstInput(v: string): string | null {
  if (v === "") return null;
  try {
    return kstLocalToUtc(v).toISOString();
  } catch {
    return null;
  }
}

export async function approvePostingAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const postingId = uuidField(form, "posting_id");
  const opens = kstInput(field(form, "apply_opens_at"));
  const wishRaw = field(form, "wish_opens_at");
  const wish = kstInput(wishRaw);
  if (!postingId) return invalid();
  if (!opens) return failure(t("staff.partners.errors.apply_opens_at"));
  if (wishRaw !== "" && !wish) return invalid();
  const { error } = await g.supabase.rpc("review_partner_posting", {
    p_posting_id: postingId,
    p_decision: "approved",
    p_reason: null,
    p_program: { apply_opens_at: opens, wish_opens_at: wish },
  });
  if (error) return failure(staffPartnerErrorMessage(error));
  refresh();
  return { ok: true, message: t("staff.partners.review.approved") };
}

export async function requestChangesAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const postingId = uuidField(form, "posting_id");
  const reason = field(form, "reason");
  if (!postingId) return invalid();
  if (reason === "") return failure(t("staff.partners.errors.reason_required"));
  if (reason.length > 500) return invalid();
  const { error } = await g.supabase.rpc("review_partner_posting", {
    p_posting_id: postingId,
    p_decision: "changes_requested",
    p_reason: reason,
    p_program: null,
  });
  if (error) return failure(staffPartnerErrorMessage(error));
  refresh();
  return { ok: true, message: t("staff.partners.review.changesRequested") };
}
