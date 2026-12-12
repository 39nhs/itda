"use server";

/**
 * 2단계 인증(TOTP) 등록·확인 서버 액션. Supabase Auth MFA를 사용자 세션으로 부른다.
 * 확인에 성공하면 세션이 aal2로 올라가고(쿠키 갱신), amr에 totp 확인 시각이 남는다.
 */
import { redirect } from "next/navigation";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import { enforceRateLimit, RateLimitError } from "@/lib/security/rate-limit";
import { asRpcClient } from "@/lib/security/rpc";
import { mfaNextPath, normalizeTotpCode } from "@/lib/security/mfa-policy";
import type { MfaErrorCode } from "@/lib/security/preprod-copy";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type EnrollState =
  | { status: "idle" }
  | { status: "error"; code: MfaErrorCode }
  | { status: "ready"; factorId: string; qrCode: string; secret: string };

export type VerifyState =
  { status: "idle" } | { status: "error"; code: MfaErrorCode };

/** OTP 등록 시작: 확인하지 않은 채 남은 TOTP 등록은 지우고 새로 만든다(다시 눌러도 하나만 남음). */
export async function startTotpEnrollment(): Promise<EnrollState> {
  await requireRole(STAFF_ROLES, "/staff/mfa");
  const supabase = await createServerSupabaseClient();

  const { data: factors, error: listError } =
    await supabase.auth.mfa.listFactors();
  if (listError) return { status: "error", code: "enroll_failed" };
  for (const f of factors.all) {
    if (f.factor_type === "totp" && f.status !== "verified") {
      await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    // 같은 사용자 안에서 겹치지 않으면 된다. 화면에 보이지 않는다.
    friendlyName: `itda-${Date.now()}`,
  });
  if (error || !data) return { status: "error", code: "enroll_failed" };
  return {
    status: "ready",
    factorId: data.id,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
  };
}

/**
 * 코드 확인. factorId가 없으면 이미 확인한 첫 TOTP를 쓴다(로그인 뒤 확인·관리자 메뉴 다시 확인).
 * 등록 확인(처음 확인)이면 감사 로그 mfa_enrolled를 남긴다.
 */
export async function verifyTotp(
  _prev: VerifyState,
  form: FormData,
): Promise<VerifyState> {
  const user = await requireRole(STAFF_ROLES, "/staff/mfa");
  const code = normalizeTotpCode(form.get("code"));
  if (!code) return { status: "error", code: "invalid_code" };

  const supabase = await createServerSupabaseClient();
  try {
    await enforceRateLimit(asRpcClient(supabase), "account", "mfa");
  } catch (e) {
    if (e instanceof RateLimitError)
      return { status: "error", code: "rate_limited" };
    throw e;
  }

  let factorId =
    typeof form.get("factorId") === "string"
      ? String(form.get("factorId"))
      : "";
  let enrolling = factorId !== "";
  if (!factorId) {
    const { data } = await supabase.auth.mfa.listFactors();
    const verified = data?.totp?.[0];
    if (!verified) return { status: "error", code: "enroll_failed" };
    factorId = verified.id;
    enrolling = false;
  }

  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId,
    code,
  });
  if (error) return { status: "error", code: "verify_failed" };

  if (enrolling) {
    // 감사 로그는 남기지 못해도 등록은 끝난 것이다
    await supabase.rpc("log_audit", {
      p_action: "mfa_enrolled",
      p_target_id: user.id,
      p_detail: { factor_type: "totp" },
    });
  }
  redirect(mfaNextPath(form.get("next")));
}

export async function signOutFromMfa(): Promise<void> {
  const supabase = await createServerSupabaseClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}
