"use server";

/**
 * 로그인·비밀번호 다시 정하기 서버 액션 (Supabase Auth, 이메일 + 비밀번호).
 * 로그인 뒤 역할에 따라 /home 또는 /staff/dashboard로, 가입을 덜 마친 졸업생은 /signup으로 보낸다.
 * `next`는 같은 사이트 경로이고 역할에 맞을 때만 따른다.
 */
import { redirect } from "next/navigation";
import type { Role } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { authErrorMessage, messageText } from "@/lib/onboarding/errors";
import { destinationAfterLogin } from "@/lib/onboarding/safe-next";
import { requestOrigin } from "@/lib/onboarding/server";
import {
  emailSchema,
  fieldErrorsOf,
  formString,
  loginSchema,
  newPasswordSchema,
} from "@/lib/onboarding/validation";
import { t } from "@/lib/i18n";

export type AuthFormState = {
  status: "idle" | "error" | "sent";
  message?: string;
  fieldErrors?: Partial<Record<string, string>>;
  email?: string;
};

function toTextErrors(
  errors: Partial<Record<string, string>>,
): Partial<Record<string, string>> {
  const out: Partial<Record<string, string>> = {};
  for (const [k, v] of Object.entries(errors))
    if (v) out[k] = t(v as Parameters<typeof t>[0]);
  return out;
}

const notConfigured = (): AuthFormState => ({
  status: "error",
  message: t("graduate.onboarding.errors.notConfigured"),
});

type Supabase = Awaited<ReturnType<typeof createServerSupabaseClient>>;

/** 로그인한 계정이 갈 곳: 역할·활성 여부·가입 진행 상태로 정한다 */
async function destinationFor(
  supabase: Supabase,
  userId: string,
  next: unknown,
): Promise<string | null> {
  const { data: row } = await supabase
    .from("users")
    .select("role, is_active")
    .eq("id", userId)
    .maybeSingle();
  const role = ((row?.role as Role | undefined) ?? "graduate") as Role;
  if (row && row.is_active === false) return null;
  if (role === "graduate") {
    const { data: g } = await supabase
      .from("graduates")
      .select("consent_at")
      .eq("user_id", userId)
      .maybeSingle();
    if (!g || !g.consent_at) return "/signup";
  }
  return destinationAfterLogin(role, next);
}

export async function loginAction(
  _prev: AuthFormState,
  form: FormData,
): Promise<AuthFormState> {
  const email = formString(form, "email");
  const parsed = loginSchema.safeParse({
    email,
    password: formString(form, "password"),
  });
  if (!parsed.success) {
    return {
      status: "error",
      fieldErrors: toTextErrors(fieldErrorsOf(parsed.error)),
      email,
    };
  }
  if (!isSupabaseConfigured()) return { ...notConfigured(), email };

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error || !data.user) {
    return {
      status: "error",
      message: messageText(authErrorMessage(error)),
      email,
    };
  }
  const to = await destinationFor(
    supabase,
    data.user.id,
    formString(form, "next"),
  );
  if (!to) {
    await supabase.auth.signOut();
    return {
      status: "error",
      message: t("graduate.onboarding.errors.forbidden"),
      email,
    };
  }
  redirect(to);
}

/** 비밀번호 다시 정하기 링크 보내기. 가입 여부를 드러내지 않게 결과는 늘 "보냈어요"로 답한다 (요청 제한만 따로 알림) */
export async function forgotPasswordAction(
  _prev: AuthFormState,
  form: FormData,
): Promise<AuthFormState> {
  const email = formString(form, "email");
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) {
    return {
      status: "error",
      fieldErrors: { email: t("graduate.onboarding.validation.emailInvalid") },
      email,
    };
  }
  if (!isSupabaseConfigured()) return { ...notConfigured(), email };
  const supabase = await createServerSupabaseClient();
  const origin = await requestOrigin();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, {
    redirectTo: `${origin}/auth/confirm?next=${encodeURIComponent("/login/reset")}`,
  });
  if (error) {
    const m = authErrorMessage(error);
    if (m.key === "graduate.onboarding.errors.rateLimited")
      return { status: "error", message: messageText(m), email };
  }
  return { status: "sent", email: parsed.data };
}

/** 메일 링크로 들어온(세션이 있는) 사용자의 새 비밀번호 저장. 다른 기기의 로그인은 끝낸다(설계서 보안 기능 "세션") */
export async function resetPasswordAction(
  _prev: AuthFormState,
  form: FormData,
): Promise<AuthFormState> {
  const parsed = newPasswordSchema.safeParse({
    password: formString(form, "password"),
    passwordConfirm: formString(form, "passwordConfirm"),
  });
  if (!parsed.success)
    return {
      status: "error",
      fieldErrors: toTextErrors(fieldErrorsOf(parsed.error)),
    };
  if (!isSupabaseConfigured()) return notConfigured();

  const supabase = await createServerSupabaseClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user)
    return {
      status: "error",
      message: t("graduate.onboarding.errors.sessionMissing"),
    };
  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });
  if (error)
    return { status: "error", message: messageText(authErrorMessage(error)) };
  await supabase.auth.signOut({ scope: "others" });
  const to = await destinationFor(supabase, auth.user.id, null);
  redirect(to ?? "/login");
}
