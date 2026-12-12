import "server-only";

/**
 * 상담사·관리자 2단계 인증 게이트 (서버 전용). 판단은 lib/security/mfa-policy.ts의 순수 함수.
 *
 * - `requireStaffMfa()`: 상담사·관리자 레이아웃(app/(staff)/layout.tsx)이 역할 확인 뒤 부른다.
 *   기능 스위치 staff_mfa가 켜져 있고 세션이 aal2가 아니면 /staff/mfa로 보낸다.
 * - `requireStaffMfa({ recent: true, next })`: 관리자 메뉴(/staff/system, /staff/programs)의 레이아웃이 부른다.
 *   마지막 OTP 확인이 settings security.mfa.reauth_minutes보다 오래됐으면 /staff/mfa?reason=reauth로 보낸다.
 * - Supabase 환경변수가 없으면(미리보기) 아무것도 하지 않는다.
 *
 * 화면 분기용이다. DB(RLS)는 아직 aal을 보지 않는다 (docs/security.md "2단계 인증" 다음 단계 참고).
 */
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
  decideStaffMfa,
  MFA_POLICY_OFF,
  mfaPath,
  parseMfaPolicy,
  type AalState,
  type MfaDecision,
  type MfaPolicy,
} from "./mfa-policy";

/** PostgREST가 함수를 찾지 못함(마이그레이션 전 DB) — 이때만 정책을 꺼진 것으로 본다 */
function isMissingFunction(error: { code?: string; message?: string }) {
  return error.code === "PGRST202" || error.code === "42883";
}

export async function loadMfaPolicy(
  supabase: SupabaseClient,
): Promise<MfaPolicy> {
  const { data, error } = await supabase.rpc("staff_mfa_policy");
  if (error) {
    if (isMissingFunction(error)) return MFA_POLICY_OFF;
    throw new Error(`staff_mfa_policy: ${error.message}`);
  }
  return parseMfaPolicy(data);
}

export async function loadAal(supabase: SupabaseClient): Promise<AalState> {
  const { data, error } =
    await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) {
    return {
      currentLevel: null,
      nextLevel: null,
      currentAuthenticationMethods: [],
    };
  }
  return {
    currentLevel: data.currentLevel ?? null,
    nextLevel: data.nextLevel ?? null,
    currentAuthenticationMethods: data.currentAuthenticationMethods ?? [],
  };
}

export async function staffMfaDecision(opts: {
  recent?: boolean;
}): Promise<MfaDecision> {
  const supabase = await createServerSupabaseClient();
  const policy = await loadMfaPolicy(supabase);
  if (!policy.required) return { kind: "ok" };
  return decideStaffMfa(policy, await loadAal(supabase), opts);
}

/** 역할 확인(requireRole) 뒤에 부른다. 통과하지 못하면 MFA 화면으로 redirect한다. */
export async function requireStaffMfa(
  opts: { recent?: boolean; next?: string } = {},
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const decision = await staffMfaDecision(opts);
  if (decision.kind === "ok") return;
  redirect(
    mfaPath(
      opts.next ?? "/staff/dashboard",
      decision.kind === "reauth" ? "reauth" : undefined,
    ),
  );
}
