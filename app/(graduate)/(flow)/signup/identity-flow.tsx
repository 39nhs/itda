"use client";

/**
 * 온보딩 2단계: 본인 확인(학번·이름·생년월일 + 이메일·비밀번호) → 이메일 인증 코드 → 명단 대조.
 * - 명단에 학번이 없으면 가입은 되고 "확인 요청"(승인 대기)으로 넘어간다 (다음 화면이 안내).
 * - 학번은 있는데 이름·생년월일이 다르면 실패로 센다. 3회면 10분 잠금. 실제 차단과 남은 횟수는 서버
 *   (registerGraduateGuarded, auth_lockouts)가 정하고, 브라우저 카운트(use-identity-lock)는 버튼을 미리 멈추는 안내용이다.
 * - 이미 가입한 학번이면 가린 이메일과 비밀번호 다시 정하기를 안내한다.
 */
import Link from "next/link";
import { useActionState, useState } from "react";
import {
  FormMessage,
  SubmitButton,
  TextField,
} from "@/components/onboarding/form-parts";
import { Button } from "@/components/ui/button";
import { formatKstTime } from "@/lib/datetime";
import { useT } from "@/lib/i18n-client";
import {
  createAccountAction,
  registerIdentityAction,
  resendCodeAction,
  signOutAction,
  verifyCodeAction,
  type IdentityValues,
  type SignupFormState,
} from "./actions";
import { StepHeader } from "./step-header";
import { useIdentityLock } from "./use-identity-lock";

const initial: SignupFormState = { status: "idle" };

type Sub = "identity" | "code" | "already";

const linkClass =
  "w-fit rounded-sm text-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export function IdentityFlow({
  signedInEmail,
}: {
  signedInEmail: string | null;
}) {
  const t = useT();
  const [sub, setSub] = useState<Sub>("identity");
  const [moved, setMoved] = useState(false);
  const [signedIn, setSignedIn] = useState(signedInEmail !== null);
  const [values, setValues] = useState<Partial<IdentityValues>>({});
  const [result, setResult] = useState<SignupFormState>(initial);
  const lock = useIdentityLock();

  function apply(r: SignupFormState) {
    setResult(r);
    if (r.values) setValues((v) => ({ ...v, ...r.values }));
    if (r.signedIn) setSignedIn(true);
    if (r.identityFailure) lock.recordFailure();
    if (r.status === "code_sent" || r.status === "resent") go("code");
    else if (r.status === "already_registered") go("already");
    else if (r.signedIn) go("identity");
  }

  function go(next: Sub) {
    setMoved(true);
    setSub(next);
  }

  const [, identityAction, identityPending] = useActionState(
    async (prev: SignupFormState, form: FormData) => {
      const r = signedIn
        ? await registerIdentityAction(prev, form)
        : await createAccountAction(prev, form);
      apply(r);
      return r;
    },
    initial,
  );
  const [, codeAction, codePending] = useActionState(
    async (prev: SignupFormState, form: FormData) => {
      const r = await verifyCodeAction(prev, form);
      apply(r);
      return r;
    },
    initial,
  );
  const [, resendAction, resendPending] = useActionState(
    async (prev: SignupFormState, form: FormData) => {
      const r = await resendCodeAction(prev, form);
      apply(r);
      return r;
    },
    initial,
  );

  if (sub === "already") {
    return <AlreadyRegistered maskedEmail={result.maskedEmail ?? null} />;
  }

  if (sub === "code") {
    const email = values.email ?? "";
    const errors = result.fieldErrors ?? {};
    return (
      <div className="flex flex-col gap-6">
        <StepHeader
          step="email_code"
          heading={t("graduate.onboarding.signup.emailCode.heading")}
          lead={t("graduate.onboarding.signup.emailCode.lead", { email })}
          focus={moved}
        />
        {result.message && (
          <FormMessage tone="error">{result.message}</FormMessage>
        )}
        {result.status === "resent" && !result.message && (
          <FormMessage tone="success">
            {t("graduate.onboarding.signup.emailCode.resent")}
          </FormMessage>
        )}
        <form action={codeAction} noValidate className="flex flex-col gap-5">
          <HiddenIdentity values={values} />
          <TextField
            name="code"
            label={t("graduate.onboarding.signup.emailCode.code")}
            hint={t("graduate.onboarding.signup.emailCode.codeHint")}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={10}
            required
            error={errors.code}
            className="tracking-[0.3em]"
          />
          <SubmitButton
            pending={codePending}
            pendingText={t("graduate.onboarding.signup.emailCode.submitting")}
          >
            {t("graduate.onboarding.signup.emailCode.submit")}
          </SubmitButton>
        </form>
        <div className="flex flex-wrap items-center gap-3 border-t pt-5">
          <form action={resendAction}>
            <HiddenIdentity values={values} />
            <Button
              type="submit"
              variant="outline"
              size="lg"
              className="h-11"
              disabled={resendPending}
            >
              {t("graduate.onboarding.signup.emailCode.resend")}
            </Button>
          </form>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            className="h-11"
            onClick={() => go("identity")}
          >
            {t("graduate.onboarding.signup.emailCode.changeEmail")}
          </Button>
        </div>
      </div>
    );
  }

  const errors = result.fieldErrors ?? {};
  // 서버가 건 잠금이 먼저, 없으면 브라우저 카운트의 잠금
  const lockedUntil = result.identityLockedUntil ?? lock.lockedUntil;
  const lockedText =
    lockedUntil != null
      ? t("graduate.onboarding.signup.identity.locked", {
          time: formatKstTime(lockedUntil, t.locale),
        })
      : null;
  const attemptsLeft = result.identityRemaining ?? lock.attemptsLeft;
  const email = signedInEmail ?? values.email ?? null;

  return (
    <div className="flex flex-col gap-6">
      <StepHeader
        step="identity"
        heading={t("graduate.onboarding.signup.identity.heading")}
        lead={t("graduate.onboarding.signup.identity.lead")}
        focus={moved}
      />
      {signedIn && email && (
        <FormMessage tone="info">
          {t("graduate.onboarding.signup.identity.signedInAs", { email })}
        </FormMessage>
      )}
      {lockedText ? (
        <FormMessage tone="error" title={lockedText}>
          <p>{t("graduate.onboarding.signup.identity.lockedHelp")}</p>
          <Link href="/help" className={linkClass}>
            {t("graduate.onboarding.signup.identity.helpLink")}
          </Link>
        </FormMessage>
      ) : (
        result.message && (
          <FormMessage tone="error">
            <p>{result.message}</p>
            {result.identityFailure &&
              (result.identityRemaining !== undefined || lock.failures > 0) && (
                <p>
                  {t("graduate.onboarding.signup.identity.attemptsLeft", {
                    count: attemptsLeft,
                  })}
                </p>
              )}
          </FormMessage>
        )
      )}
      <form action={identityAction} noValidate className="flex flex-col gap-5">
        <TextField
          name="studentNo"
          label={t("graduate.onboarding.signup.identity.studentNo")}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={20}
          required
          defaultValue={values.studentNo}
          error={errors.studentNo}
        />
        <TextField
          name="name"
          label={t("graduate.onboarding.signup.identity.name")}
          autoComplete="name"
          maxLength={50}
          required
          defaultValue={values.name}
          error={errors.name}
        />
        <TextField
          name="birth"
          label={t("graduate.onboarding.signup.identity.birth")}
          hint={t("graduate.onboarding.signup.identity.birthHint")}
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          defaultValue={values.birth}
          error={errors.birth}
        />
        {!signedIn && (
          <>
            <TextField
              name="email"
              type="email"
              label={t("graduate.onboarding.signup.identity.email")}
              hint={t("graduate.onboarding.signup.identity.emailHint")}
              autoComplete="email"
              inputMode="email"
              required
              defaultValue={values.email}
              error={errors.email}
            />
            <TextField
              name="password"
              type="password"
              label={t("graduate.onboarding.signup.identity.password")}
              hint={t("graduate.onboarding.signup.identity.passwordHint")}
              autoComplete="new-password"
              minLength={10}
              maxLength={72}
              required
              error={errors.password}
            />
            <TextField
              name="passwordConfirm"
              type="password"
              label={t("graduate.onboarding.signup.identity.passwordConfirm")}
              autoComplete="new-password"
              required
              error={errors.passwordConfirm}
            />
          </>
        )}
        <SubmitButton
          pending={identityPending}
          pendingText={t("graduate.onboarding.signup.identity.submitting")}
          disabled={lock.locked || result.identityLockedUntil != null}
        >
          {signedIn
            ? t("graduate.onboarding.signup.identity.submitSignedIn")
            : t("graduate.onboarding.signup.identity.submit")}
        </SubmitButton>
      </form>
      <div className="border-t pt-5">
        {signedIn ? (
          <form action={signOutAction}>
            <input type="hidden" name="next" value="/login" />
            <Button type="submit" variant="link" className="h-auto p-0 text-sm">
              {t("graduate.onboarding.signup.identity.haveAccount")}
            </Button>
          </form>
        ) : (
          <Link href="/login" className={linkClass}>
            {t("graduate.onboarding.signup.identity.haveAccount")}
          </Link>
        )}
      </div>
    </div>
  );
}

function HiddenIdentity({ values }: { values: Partial<IdentityValues> }) {
  return (
    <>
      <input type="hidden" name="studentNo" value={values.studentNo ?? ""} />
      <input type="hidden" name="name" value={values.name ?? ""} />
      <input type="hidden" name="birth" value={values.birth ?? ""} />
      <input type="hidden" name="email" value={values.email ?? ""} />
    </>
  );
}

/** 이미 가입한 학번: 가린 이메일, 그 계정으로 로그인하거나 비밀번호 다시 정하기 (지금 계정은 로그아웃) */
function AlreadyRegistered({ maskedEmail }: { maskedEmail: string | null }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-6">
      <StepHeader
        step="identity"
        heading={t("graduate.onboarding.signup.alreadyRegistered.title")}
        focus
      />
      <FormMessage tone="info">
        {maskedEmail
          ? t("graduate.onboarding.signup.alreadyRegistered.body", {
              email: maskedEmail,
            })
          : t("graduate.onboarding.signup.alreadyRegistered.bodyNoEmail")}
      </FormMessage>
      <div className="flex flex-col gap-3">
        <form action={signOutAction}>
          <input type="hidden" name="next" value="/login" />
          <Button type="submit" size="lg" className="h-12 w-full text-base">
            {t("graduate.onboarding.signup.alreadyRegistered.login")}
          </Button>
        </form>
        <form action={signOutAction}>
          <input type="hidden" name="next" value="/login?mode=forgot" />
          <Button
            type="submit"
            size="lg"
            variant="outline"
            className="h-12 w-full text-base"
          >
            {t("graduate.onboarding.signup.alreadyRegistered.reset")}
          </Button>
        </form>
      </div>
    </div>
  );
}
