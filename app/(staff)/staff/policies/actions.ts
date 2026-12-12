"use server";

/**
 * 외부 지원사업 관리(관리자) 서버 액션: 등록·수정(upsert_policy), 확인 완료(mark_policy_checked).
 * 권한은 RPC 안에서 is_admin()으로 다시 확인한다. 여기서는 일찍 거절하고 문구를 맞춘다.
 */
import { refresh } from "next/cache";
import { t } from "@/lib/i18n";
import { kstToday } from "@/lib/policies";
import { formInput, parsePolicyForm } from "@/lib/policies/form";
import type { ActionResult } from "@/lib/staff-ops/errors";
import { failure } from "@/lib/staff-ops/errors";
import {
  guardAction,
  invalidInput,
  rpcFailure,
  uuidField,
} from "@/lib/staff-ops/guard";

const FIELD_ERRORS = {
  id: "staff.policies.errors.id",
  name: "staff.policies.errors.name",
  agency: "staff.policies.errors.agency",
  guide_mode: "staff.policies.errors.guide_mode",
  regions: "staff.policies.errors.regions",
  questions: "staff.policies.errors.questions",
  details: "staff.policies.errors.details",
  last_checked_at: "staff.policies.errors.last_checked_at",
  official_url: "staff.policies.errors.official_url",
} as const;

function isFieldError(v: unknown): v is keyof typeof FIELD_ERRORS {
  return typeof v === "string" && Object.hasOwn(FIELD_ERRORS, v);
}

export async function savePolicyAction(
  form: FormData,
): Promise<ActionResult<{ id: string }>> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const parsed = parsePolicyForm(formInput(form), kstToday(new Date()));
  if (!parsed.ok) {
    const message = t(FIELD_ERRORS[parsed.field]);
    return failure(message, { [parsed.field]: message });
  }
  const { data, error } = await g.supabase.rpc("upsert_policy", {
    p_data: parsed.data,
  });
  if (error) {
    const detail = (error as { details?: string | null }).details ?? "";
    if (error.message === "invalid_input" && isFieldError(detail)) {
      const message = t(FIELD_ERRORS[detail]);
      return failure(message, { [detail]: message });
    }
    return rpcFailure(error);
  }
  const row = data as { id: string; name: string };
  refresh();
  return {
    ok: true,
    message: t("staff.policies.form.saved", { name: row.name }),
    data: { id: row.id },
  };
}

export async function markPolicyCheckedAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "id");
  if (!id) return invalidInput();
  const { data, error } = await g.supabase.rpc("mark_policy_checked", {
    p_policy_id: id,
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message: t("staff.policies.markCheckedDone", {
      name: (data as { name: string }).name,
    }),
  };
}
