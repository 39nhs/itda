/**
 * 메일 링크 확인 (가입 인증 링크, 비밀번호 다시 정하기 링크, 상담사·기업 담당자 초대 링크).
 *
 * - token_hash + type: 메일 템플릿이 `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=...&next=...`
 *   모양일 때 (기기와 상관없이 동작)
 * - code: 기본 템플릿({{ .ConfirmationURL }})과 PKCE 흐름일 때. 링크를 요청한 브라우저에서만 동작한다.
 * 성공하면 세션 쿠키를 싣고 같은 사이트의 next 경로로, 실패하면 /login?error=link 로 보낸다.
 */
import type { EmailOtpType } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/onboarding/safe-next";

const OTP_TYPES: readonly EmailOtpType[] = [
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
];

function isOtpType(v: string | null): v is EmailOtpType {
  return v !== null && (OTP_TYPES as readonly string[]).includes(v);
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const code = searchParams.get("code");
  // 초대받은 상담사·기업 담당자는 비밀번호가 없으므로 먼저 정하게 한다
  const fallback =
    type === "recovery" || type === "invite" ? "/login/reset" : "/signup";
  const next = safeNextPath(searchParams.get("next")) ?? fallback;

  if (!isSupabaseConfigured()) redirect("/login?error=link");
  const supabase = await createServerSupabaseClient();

  let ok = false;
  if (tokenHash && isOtpType(type)) {
    const { error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });
    ok = !error;
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
  }
  redirect(ok ? next : "/login?error=link");
}
