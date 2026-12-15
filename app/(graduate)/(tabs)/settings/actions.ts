"use server";

/**
 * 설정 서버 액션.
 * - 알림 종류별 수신: update_notification_prefs (20261216003000)
 * - 선택 동의: save_consent (20261214000400, 네 항목을 통째로 덮어씀)
 * - 연락 중단: refuse_contact (확인 대화상자 뒤), 다시 받기: update_notification_prefs({all: true})
 * - 탈퇴: deleteMyAccount (lib/security/delete-account.ts). 되돌릴 수 없다
 */
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { getT } from "@/lib/i18n-server";
import {
  deleteMyAccount,
  type DeleteAccountResult,
} from "@/lib/security/delete-account";
import { withdrawErrorKey } from "@/lib/security/withdraw-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  errorResult,
  invalidResult,
  type ActionResult,
} from "@/lib/support/errors";
import {
  CONSENT_KEYS,
  CONTACT_STOP_TYPE,
  PREF_GROUPS,
  groupsToPrefs,
} from "@/lib/support/prefs";

const PATH = "/settings";

const groupsInput = z
  .record(z.string(), z.boolean())
  .refine((v) =>
    Object.keys(v).every((k) => PREF_GROUPS.some((g) => g.id === k)),
  );

export async function updateNotificationPrefsAction(
  groups: Record<string, boolean>,
): Promise<ActionResult> {
  await requireRole(["graduate"], PATH);
  const t = await getT();
  const parsed = groupsInput.safeParse(groups);
  if (!parsed.success) return invalidResult(undefined, undefined, t);
  const prefs = groupsToPrefs(parsed.data);
  if (Object.keys(prefs).length === 0)
    return invalidResult(undefined, undefined, t);

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("update_notification_prefs", {
    p_prefs: prefs,
  });
  if (error) return errorResult(error, t);
  refresh();
  return { ok: true, data: null };
}

const consentInput = z.strictObject(
  Object.fromEntries(CONSENT_KEYS.map((k) => [k, z.boolean()])) as Record<
    (typeof CONSENT_KEYS)[number],
    z.ZodBoolean
  >,
);

export async function saveConsentAction(
  consent: Record<string, boolean>,
): Promise<ActionResult> {
  await requireRole(["graduate"], PATH);
  const t = await getT();
  const parsed = consentInput.safeParse(consent);
  if (!parsed.success) return invalidResult(undefined, undefined, t);

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("save_consent", {
    p_optional: parsed.data,
  });
  if (error) return errorResult(error, t);
  refresh();
  return { ok: true, data: null };
}

export async function refuseContactAction(): Promise<ActionResult> {
  await requireRole(["graduate"], PATH);
  const t = await getT();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("refuse_contact");
  if (error) return errorResult(error, t);
  refresh();
  return { ok: true, data: null };
}

export async function resumeContactAction(): Promise<ActionResult> {
  await requireRole(["graduate"], PATH);
  const t = await getT();
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("update_notification_prefs", {
    p_prefs: { [CONTACT_STOP_TYPE]: true },
  });
  if (error) return errorResult(error, t);
  refresh();
  return { ok: true, data: null };
}

/**
 * 탈퇴. 성공하면 첫 화면으로 보내고, 실패하면 문구를 돌려준다.
 * 파기까지 끝난 뒤 남은 정리를 다시 할 때는 계정이 이미 비활성이라 requireRole을 쓰지 않는다.
 * 로그인과 졸업생 여부는 deleteMyAccount와 delete_my_account RPC가 확인한다.
 */
export async function withdrawAction(
  agreed: boolean,
): Promise<{ ok: false; message: string }> {
  const t = await getT();
  if (agreed !== true)
    return {
      ok: false,
      message: t("graduate.support.settings.withdraw.errors.notAgreed"),
    };
  let r: DeleteAccountResult;
  try {
    r = await deleteMyAccount();
  } catch {
    return {
      ok: false,
      message: t("graduate.support.settings.withdraw.errors.failed"),
    };
  }
  if (!r.ok) return { ok: false, message: t(withdrawErrorKey(r)) };
  redirect("/?deleted=1");
}
