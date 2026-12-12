"use server";

/**
 * 가입·동의 서버 액션 (설계서 "온보딩" 2~4단계).
 *
 * 1) createAccountAction: 학번·이름·생년월일·이메일·비밀번호 검사 → Supabase Auth 가입(signUp) → 인증 코드 메일
 *    (메일 인증을 끈 환경이면 바로 세션이 생기므로 그 자리에서 명단 대조까지 한다)
 * 2) verifyCodeAction: 메일 코드 확인(verifyOtp) → register_graduate(명단 대조)
 *    registerIdentityAction: 이미 로그인했는데 졸업생 정보가 없을 때 명단 대조만
 * 3) saveConsentAction: save_consent (필수 동의 확인, 선택 4개)
 * 4) saveContactAction: graduates.contact_prefs (채널·빈도·연락 금지 시간). update_notification_prefs는 알림 종류별
 *    켜고 끄기라 맞지 않아, RLS가 본인에게 열어 둔 컬럼(contact_prefs)을 직접 고친다.
 *    빈도(frequency)는 체크인 리마인드 대상 계산(checkin_reminder_targets)이 읽는다.
 * 단계를 마치면 /signup 으로 다시 보내 서버가 DB 상태로 다음 단계를 정한다.
 */
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { CONTACT_CHANNEL_PREF, CONTACT_FREQUENCY } from "@/lib/codes";
import type { MessageKey, T } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { formatKstTime } from "@/lib/datetime";
import {
  registerGraduateGuarded,
  type RegisterResult,
} from "@/lib/security/login-guard";
import {
  authErrorMessage,
  isMaskedEmail,
  messageText,
  parseRpcError,
  rpcErrorMessage,
} from "@/lib/onboarding/errors";
import { requestOrigin, trackEvent } from "@/lib/onboarding/server";
import {
  DESIGN_STEP_NUMBER,
  isQuietHour,
  mergeContactPrefs,
  type SignupStep,
} from "@/lib/onboarding/signup-steps";
import {
  emailSchema,
  fieldErrorsOf,
  fieldKeysOf,
  formString,
  identitySchema,
  newAccountSchema,
  otpSchema,
  type IdentityInput,
} from "@/lib/onboarding/validation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createServerSupabaseClient>>;

export type IdentityValues = {
  studentNo: string;
  name: string;
  birth: string;
  email: string;
};

export type SignupFormState = {
  status: "idle" | "error" | "code_sent" | "already_registered" | "resent";
  message?: string;
  fieldErrors?: Partial<Record<string, string>>;
  /** 이번 실패를 본인 확인 실패(3회 잠금 카운트)로 셀지 */
  identityFailure?: boolean;
  /** 서버(auth_lockouts)가 센, 잠기기까지 남은 본인 확인 횟수 */
  identityRemaining?: number;
  /** 서버가 건 본인 확인 잠금이 풀리는 시각(UTC ISO) */
  identityLockedUntil?: string | null;
  /** 이미 가입한 학번의 가린 이메일 (a***@...) */
  maskedEmail?: string | null;
  /** 다시 그릴 때 채울 값 (비밀번호 제외) */
  values?: Partial<IdentityValues>;
  /** 계정은 만들어져 로그인된 상태 (명단 대조만 다시 하면 된다) */
  signedIn?: boolean;
};

const textErrors = (t: T, errors: Partial<Record<string, MessageKey>>) => {
  const out: Partial<Record<string, string>> = {};
  for (const [k, v] of Object.entries(errors)) if (v) out[k] = t(v);
  return out;
};

const notConfigured = (
  t: T,
  values?: Partial<IdentityValues>,
): SignupFormState => ({
  status: "error",
  message: t("graduate.onboarding.errors.notConfigured"),
  values,
});

function identityValues(form: FormData): IdentityValues {
  return {
    studentNo: formString(form, "studentNo"),
    name: formString(form, "name"),
    birth: formString(form, "birth"),
    email: formString(form, "email"),
  };
}

async function trackStep(
  supabase: Supabase,
  event: "onboarding_step_viewed" | "onboarding_step_completed",
  step: SignupStep,
) {
  await trackEvent(supabase, event, {
    step: DESIGN_STEP_NUMBER[step],
    screen: step,
  });
}

/**
 * 로그인한 계정으로 명단 대조 (registerGraduateGuarded: 본인 확인 3회 실패 10분 잠금, docs/security.md).
 * 성공하면 /signup 으로 보낸다 (승인 대기 안내는 다음 화면이 approval_status로 보여 준다).
 */
async function registerAndContinue(
  supabase: Supabase,
  userId: string,
  identity: IdentityInput,
  email: string | null,
  values: Partial<IdentityValues>,
  completedSteps: SignupStep[],
): Promise<SignupFormState> {
  const t = await getT();
  const base = { values, signedIn: true } as const;
  let r: RegisterResult;
  try {
    r = await registerGraduateGuarded(
      {
        studentNo: identity.studentNo,
        name: identity.name,
        birth: identity.birth,
        email,
      },
      { supabase, userId },
    );
  } catch (e) {
    console.error("[signup] register_graduate 실패", e);
    return {
      status: "error",
      message: t("graduate.onboarding.errors.generic"),
      ...base,
    };
  }
  if (r.ok) {
    for (const step of completedSteps)
      await trackStep(supabase, "onboarding_step_completed", step);
    redirect("/signup");
  }
  if ("fields" in r) {
    return {
      status: "error",
      message: t("graduate.onboarding.errors.invalidInput"),
      fieldErrors: textErrors(t, fieldKeysOf(r.fields)),
      ...base,
    };
  }
  if ("retryAfterSeconds" in r) {
    const until =
      r.lockedUntil ??
      new Date(Date.now() + r.retryAfterSeconds * 1000).toISOString();
    return {
      status: "error",
      message: t("graduate.onboarding.signup.identity.locked", {
        time: formatKstTime(until, t.locale),
      }),
      identityLockedUntil: until,
      ...base,
    };
  }
  if ("remaining" in r) {
    return {
      status: "error",
      message: t("graduate.onboarding.errors.rosterMismatch"),
      identityFailure: true,
      identityRemaining: r.remaining,
      ...base,
    };
  }
  if (r.code === "already_registered") {
    return {
      status: "already_registered",
      maskedEmail: isMaskedEmail(r.detail) ? r.detail : null,
      ...base,
    };
  }
  return {
    status: "error",
    message: messageText(
      rpcErrorMessage(parseRpcError({ message: r.code, details: r.detail })),
      t,
    ),
    ...base,
  };
}

/** 1단계: 계정 만들기 + 인증 코드 메일 */
export async function createAccountAction(
  _prev: SignupFormState,
  form: FormData,
): Promise<SignupFormState> {
  const t = await getT();
  const values = identityValues(form);
  const parsed = newAccountSchema.safeParse({
    ...values,
    password: formString(form, "password"),
    passwordConfirm: formString(form, "passwordConfirm"),
  });
  if (!parsed.success) {
    return {
      status: "error",
      fieldErrors: textErrors(t, fieldErrorsOf(parsed.error)),
      values,
    };
  }
  if (!isSupabaseConfigured()) return notConfigured(t, values);

  const { email, password, name } = parsed.data;
  const supabase = await createServerSupabaseClient();
  const origin = await requestOrigin();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { name },
      emailRedirectTo: `${origin}/auth/confirm?next=${encodeURIComponent("/signup")}`,
    },
  });
  if (error) {
    return {
      status: "error",
      message: messageText(authErrorMessage(error), t),
      values,
    };
  }
  // 이미 있는 이메일이면 Supabase는 (가입 여부를 숨기려고) identities가 빈 사용자를 돌려주고 메일을 보내지 않는다
  if (
    data.user &&
    Array.isArray(data.user.identities) &&
    data.user.identities.length === 0
  ) {
    return {
      status: "error",
      message: t("graduate.onboarding.errors.userExists"),
      values,
    };
  }
  // 메일 인증을 끈 환경: 바로 세션이 생긴다 → 명단 대조까지
  if (data.session) {
    return registerAndContinue(
      supabase,
      data.session.user.id,
      parsed.data,
      email,
      values,
      ["identity", "email_code"],
    );
  }
  return { status: "code_sent", values: { ...values, email } };
}

/** 2단계: 메일 코드 확인 → 명단 대조 */
export async function verifyCodeAction(
  _prev: SignupFormState,
  form: FormData,
): Promise<SignupFormState> {
  const t = await getT();
  const values = identityValues(form);
  const email = emailSchema.safeParse(values.email);
  const code = otpSchema.safeParse(formString(form, "code"));
  const identity = identitySchema.safeParse(values);
  if (!email.success || !identity.success) {
    // 화면 상태가 사라진 경우: 처음부터
    return {
      status: "error",
      message: t("graduate.onboarding.errors.invalidInput"),
      values,
    };
  }
  if (!code.success) {
    return {
      status: "code_sent",
      fieldErrors: { code: t("graduate.onboarding.validation.codeInvalid") },
      values,
    };
  }
  if (!isSupabaseConfigured())
    return { ...notConfigured(t, values), status: "code_sent" };

  const supabase = await createServerSupabaseClient();
  // 가입 확인 코드는 type "email"로 확인한다. 예전 Auth 서버가 거절하면 "signup"으로 한 번 더 (같은 코드)
  const first = await supabase.auth.verifyOtp({
    email: email.data,
    token: code.data,
    type: "email",
  });
  let { error } = first;
  let userId = first.data.user?.id ?? null;
  if (error && error.code !== "over_request_rate_limit") {
    const retry = await supabase.auth.verifyOtp({
      email: email.data,
      token: code.data,
      type: "signup",
    });
    if (!retry.error) {
      error = null;
      userId = retry.data.user?.id ?? null;
    }
  }
  if (!error && !userId) {
    const { data: me } = await supabase.auth.getUser();
    userId = me.user?.id ?? null;
  }
  if (error || !userId) {
    return {
      status: "code_sent",
      message: messageText(authErrorMessage(error), t),
      values,
    };
  }
  // 명단 대조에서 막히면(세션은 이미 생김) 화면은 본인 확인 칸만 다시 보여 준다 (signedIn: true)
  return registerAndContinue(
    supabase,
    userId,
    identity.data,
    email.data,
    values,
    ["identity", "email_code"],
  );
}

/** 2단계 코드 다시 받기 */
export async function resendCodeAction(
  _prev: SignupFormState,
  form: FormData,
): Promise<SignupFormState> {
  const t = await getT();
  const values = identityValues(form);
  const email = emailSchema.safeParse(values.email);
  if (!email.success)
    return {
      status: "error",
      message: t("graduate.onboarding.errors.invalidInput"),
      values,
    };
  if (!isSupabaseConfigured())
    return { ...notConfigured(t, values), status: "code_sent" };
  const supabase = await createServerSupabaseClient();
  const origin = await requestOrigin();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: email.data,
    options: {
      emailRedirectTo: `${origin}/auth/confirm?next=${encodeURIComponent("/signup")}`,
    },
  });
  if (error)
    return {
      status: "code_sent",
      message: messageText(authErrorMessage(error), t),
      values,
    };
  return { status: "resent", values };
}

/** 로그인은 했지만 졸업생 정보가 없을 때: 명단 대조만 */
export async function registerIdentityAction(
  _prev: SignupFormState,
  form: FormData,
): Promise<SignupFormState> {
  const t = await getT();
  const values = identityValues(form);
  const parsed = identitySchema.safeParse(values);
  if (!parsed.success) {
    return {
      status: "error",
      fieldErrors: textErrors(t, fieldErrorsOf(parsed.error)),
      values,
    };
  }
  if (!isSupabaseConfigured()) return notConfigured(t, values);
  const user = await getCurrentUser();
  if (!user)
    return {
      status: "error",
      message: t("graduate.onboarding.errors.notAuthenticated"),
      values,
    };
  const supabase = await createServerSupabaseClient();
  return registerAndContinue(
    supabase,
    user.id,
    parsed.data,
    user.email,
    values,
    ["identity"],
  );
}

export type StepFormState = {
  status: "idle" | "error";
  message?: string;
  fieldErrors?: Partial<Record<string, string>>;
};

const CONSENT_OPTIONAL_KEYS = [
  "notifications",
  "counselor_contact",
  "mood_share",
  "dept_share",
] as const;

/** 3단계: 동의 (필수 1 + 선택 4). 선택 항목은 꺼도 진행한다 */
export async function saveConsentAction(
  _prev: StepFormState,
  form: FormData,
): Promise<StepFormState> {
  const t = await getT();
  if (form.get("service") !== "on") {
    return {
      status: "error",
      fieldErrors: {
        service: t("graduate.onboarding.validation.consentRequired"),
      },
    };
  }
  const optional = Object.fromEntries(
    CONSENT_OPTIONAL_KEYS.map((k) => [k, form.get(k) === "on"]),
  );
  if (!isSupabaseConfigured())
    return {
      status: "error",
      message: t("graduate.onboarding.errors.notConfigured"),
    };
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("save_consent", {
    p_optional: optional,
  });
  if (error)
    return {
      status: "error",
      message: messageText(rpcErrorMessage(parseRpcError(error)), t),
    };
  await trackStep(supabase, "onboarding_step_completed", "consent");
  redirect("/signup");
}

/** 4단계: 연락 선호 (채널·빈도·연락 금지 시간) */
export async function saveContactAction(
  _prev: StepFormState,
  form: FormData,
): Promise<StepFormState> {
  const t = await getT();
  const channel = formString(form, "channel");
  const frequency = formString(form, "frequency");
  const quietOn = form.get("quiet") === "on";
  const start = formString(form, "quietStart");
  const end = formString(form, "quietEnd");
  const fieldErrors: Partial<Record<string, string>> = {};
  if (!CONTACT_CHANNEL_PREF.isCode(channel))
    fieldErrors.channel = t("graduate.onboarding.validation.choiceRequired");
  if (!CONTACT_FREQUENCY.isCode(frequency))
    fieldErrors.frequency = t("graduate.onboarding.validation.choiceRequired");
  if (quietOn && (!isQuietHour(start) || !isQuietHour(end) || start === end)) {
    fieldErrors.quiet = t("graduate.onboarding.errors.invalidInput");
  }
  if (Object.keys(fieldErrors).length > 0)
    return { status: "error", fieldErrors };
  if (!isSupabaseConfigured())
    return {
      status: "error",
      message: t("graduate.onboarding.errors.notConfigured"),
    };

  const user = await getCurrentUser();
  if (!user)
    return {
      status: "error",
      message: t("graduate.onboarding.errors.notAuthenticated"),
    };
  const supabase = await createServerSupabaseClient();
  const { data: row, error: readError } = await supabase
    .from("graduates")
    .select("contact_prefs")
    .eq("user_id", user.id)
    .maybeSingle();
  if (readError)
    return {
      status: "error",
      message: t("graduate.onboarding.errors.generic"),
    };
  if (!row)
    return {
      status: "error",
      message: t("graduate.onboarding.errors.notRegistered"),
    };

  const prefs = mergeContactPrefs(
    row.contact_prefs as Record<string, unknown> | null,
    {
      channel,
      frequency,
      quietHours: quietOn ? { start, end } : null,
    },
  );
  const { error } = await supabase
    .from("graduates")
    .update({ contact_prefs: prefs })
    .eq("user_id", user.id);
  if (error)
    return {
      status: "error",
      message: t("graduate.onboarding.errors.generic"),
    };
  await trackStep(supabase, "onboarding_step_completed", "contact");
  redirect("/checkin?from=signup");
}

/** 단계 화면이 보였을 때 (로그인한 사용자만 기록된다: track_event가 로그인을 요구) */
export async function trackSignupStepViewedAction(
  step: SignupStep,
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  if (!(step in DESIGN_STEP_NUMBER)) return;
  const user = await getCurrentUser();
  if (!user) return;
  const supabase = await createServerSupabaseClient();
  await trackStep(supabase, "onboarding_step_viewed", step);
}

const SIGN_OUT_TARGETS = ["/login", "/login?mode=forgot", "/signup"] as const;

/** 지금 계정에서 로그아웃하고 로그인(또는 비밀번호 다시 정하기)으로. 이미 가입한 학번일 때 다른 계정으로 들어가게 한다 */
export async function signOutAction(form: FormData): Promise<void> {
  const next = formString(form, "next");
  const to = (SIGN_OUT_TARGETS as readonly string[]).includes(next)
    ? next
    : "/login";
  if (isSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();
    await supabase.auth.signOut();
  }
  redirect(to);
}
