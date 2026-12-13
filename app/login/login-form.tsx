"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  FormMessage,
  SubmitButton,
  TextField,
} from "@/components/onboarding/form-parts";
import { useT } from "@/lib/i18n-client";
import { loginAction, type AuthFormState } from "./actions";

const initial: AuthFormState = { status: "idle" };

export function LoginForm({
  next,
  linkError,
  idle = false,
}: {
  next: string | null;
  linkError: boolean;
  /** 오래 쓰지 않아 proxy가 로그아웃시킨 경우 (?reason=idle) */
  idle?: boolean;
}) {
  const t = useT();
  const [state, action, pending] = useActionState(loginAction, initial);
  const errors = state.fieldErrors ?? {};
  return (
    <div className="flex flex-col gap-6">
      {linkError && state.status === "idle" && (
        <FormMessage tone="error">
          {t("graduate.onboarding.login.linkError")}
        </FormMessage>
      )}
      {idle && state.status === "idle" && (
        <FormMessage tone="info">
          {t("graduate.onboarding.login.idle")}
        </FormMessage>
      )}
      {state.message && (
        <FormMessage tone="error">
          <p>{state.message}</p>
          {state.locked && (
            <Link
              href="/login?mode=forgot"
              className="w-fit rounded-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {t("graduate.onboarding.login.forgotTitle")}
            </Link>
          )}
        </FormMessage>
      )}
      <form action={action} noValidate className="flex flex-col gap-5">
        {next && <input type="hidden" name="next" value={next} />}
        <TextField
          name="email"
          type="email"
          label={t("graduate.onboarding.login.email")}
          autoComplete="email"
          inputMode="email"
          required
          defaultValue={state.email}
          error={errors.email}
        />
        <TextField
          name="password"
          type="password"
          label={t("graduate.onboarding.login.password")}
          hint={t("graduate.onboarding.login.passwordHint")}
          autoComplete="current-password"
          required
          minLength={10}
          maxLength={72}
          error={errors.password}
        />
        <SubmitButton
          pending={pending}
          pendingText={t("graduate.onboarding.login.submitting")}
        >
          {t("graduate.onboarding.login.submit")}
        </SubmitButton>
      </form>
      <div className="flex flex-col gap-3 border-t pt-5 text-sm">
        <Link
          href="/login?mode=forgot"
          className="w-fit rounded-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t("graduate.onboarding.login.forgot")}
        </Link>
        <p className="text-muted-foreground">
          {t("graduate.onboarding.login.firstTime")}{" "}
          <Link
            href="/signup"
            className="rounded-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {t("graduate.onboarding.login.signupLink")}
          </Link>
        </p>
      </div>
    </div>
  );
}
