"use server";

/**
 * 로그인·비밀번호 다시 정하기 서버 액션 (Supabase Auth, 이메일 + 비밀번호).
 * 로그인은 lib/security/login-guard.ts(실패 잠금), 비밀번호 변경은 lib/security/password.ts(다른 기기 로그아웃)를 거친다.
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
  fieldKeysOf,
  formString,
  newPasswordSchema,
} from "@/lib/onboarding/validation";
import {
  signInWithPasswordGuarded,
  type SignInResult,
} from "@/lib/security/login-guard";
import { changePasswordAndSignOutOthers } from "@/lib/security/password";
import type { MessageKey, T } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";

export type AuthFormState = {
  status: "idle" | "error" | "sent";
  /** 로그인 잠금 (비밀번호 다시 정하기 링크를 함께 보여 준다) */
  locked?: boolean;
  message?: string;
  fieldErrors?: Partial<Record<string, string>>;
  email?: string;
};

function toTextErrors(
  t: T,
  errors: Partial<Record<string, string>>,
): Partial<Record<string, string>> {
  const out: Partial<Record<string, string>> = {};
  for (const [k, v] of Object.entries(errors))
    if (v) out[k] = t(v as MessageKey);
  return out;
}

const notConfigured = (t: T): AuthFormState => ({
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

/**
 * 로그인: signInWithPasswordGuarded (5회 실패 15분 잠금, docs/security.md "로그인 잠금").
 * 형식 검사(lib/security/validation.ts loginInputSchema)도 그 안에서 한다.
 */
export async function loginAction(
  _prev: AuthFormState,
  form: FormData,
): Promise<AuthFormState> {
  const t = await getT();
  const email = formString(form, "email");
  if (!isSupabaseConfigured()) return { ...notConfigured(t), email };

  const supabase = await createServerSupabaseClient();
  let r: SignInResult;
  try {
    r = await signInWithPasswordGuarded(
      email,
      formString(form, "password"),
      supabase,
    );
  } catch (e) {
    // 잠금 RPC(service role)에 닿지 못함: 잠금 없이 로그인시키지 않는다
    console.error("[login] 로그인 잠금 확인 실패", e);
    return {
      status: "error",
      message: t("graduate.onboarding.errors.generic"),
      email,
    };
  }
  if (!r.ok) return { ...signInFailure(t, r), email };

  const { data } = await supabase.auth.getUser();
  if (!data.user)
    return {
      status: "error",
      message: t("graduate.onboarding.errors.generic"),
      email,
    };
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

/** 로그인 실패 결과 → 화면 상태 (locked는 비밀번호 재설정 링크를 함께 보여 준다) */
function signInFailure(
  t: T,
  r: Exclude<SignInResult, { ok: true }>,
): AuthFormState {
  switch (r.code) {
    case "invalid_input":
      return {
        status: "error",
        fieldErrors: toTextErrors(t, fieldKeysOf(r.fields)),
      };
    case "invalid_credentials":
      return {
        status: "error",
        message:
          r.remaining > 0
            ? t("graduate.onboarding.errors.invalidCredentialsRemaining", {
                remaining: r.remaining,
              })
            : t("graduate.onboarding.errors.invalidCredentials"),
      };
    case "locked":
      return {
        status: "error",
        locked: true,
        message: t("graduate.onboarding.errors.loginLocked", {
          minutes: Math.max(1, Math.ceil(r.retryAfterSeconds / 60)),
        }),
      };
    case "auth_error":
      return {
        status: "error",
        message: messageText(authErrorMessage({ code: r.authCode }), t),
      };
  }
}

/** 비밀번호 다시 정하기 링크 보내기. 가입 여부를 드러내지 않게 결과는 늘 "보냈어요"로 답한다 (요청 제한만 따로 알림) */
export async function forgotPasswordAction(
  _prev: AuthFormState,
  form: FormData,
): Promise<AuthFormState> {
  const t = await getT();
  const email = formString(form, "email");
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) {
    return {
      status: "error",
      fieldErrors: { email: t("graduate.onboarding.validation.emailInvalid") },
      email,
    };
  }
  if (!isSupabaseConfigured()) return { ...notConfigured(t), email };
  const supabase = await createServerSupabaseClient();
  const origin = await requestOrigin();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, {
    redirectTo: `${origin}/auth/confirm?next=${encodeURIComponent("/login/reset")}`,
  });
  if (error) {
    const m = authErrorMessage(error);
    if (m.key === "graduate.onboarding.errors.rateLimited")
      return { status: "error", message: messageText(m, t), email };
  }
  return { status: "sent", email: parsed.data };
}

/** 메일 링크로 들어온(세션이 있는) 사용자의 새 비밀번호 저장. 다른 기기의 로그인은 끝낸다(설계서 보안 기능 "세션") */
export async function resetPasswordAction(
  _prev: AuthFormState,
  form: FormData,
): Promise<AuthFormState> {
  const t = await getT();
  const parsed = newPasswordSchema.safeParse({
    password: formString(form, "password"),
    passwordConfirm: formString(form, "passwordConfirm"),
  });
  if (!parsed.success)
    return {
      status: "error",
      fieldErrors: toTextErrors(t, fieldErrorsOf(parsed.error)),
    };
  if (!isSupabaseConfigured()) return notConfigured(t);

  const supabase = await createServerSupabaseClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user)
    return {
      status: "error",
      message: t("graduate.onboarding.errors.sessionMissing"),
    };
  // 새 비밀번호 저장 + 다른 기기 세션 끊기 (docs/security.md "비밀번호 변경")
  const r = await changePasswordAndSignOutOthers(
    supabase.auth,
    parsed.data.password,
  );
  if (!r.ok) {
    if (r.code === "invalid_input")
      return {
        status: "error",
        fieldErrors: toTextErrors(
          t,
          fieldKeysOf({ password: r.fields._ ?? "required" }),
        ),
      };
    return {
      status: "error",
      message: messageText(authErrorMessage({ code: r.authCode }), t),
    };
  }
  const to = await destinationFor(supabase, auth.user.id, null);
  redirect(to ?? "/login");
}
