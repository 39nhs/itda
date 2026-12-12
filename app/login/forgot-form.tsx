"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  FormMessage,
  SubmitButton,
  TextField,
} from "@/components/onboarding/form-parts";
import { useT } from "@/lib/i18n-client";
import { forgotPasswordAction, type AuthFormState } from "./actions";

const initial: AuthFormState = { status: "idle" };

export function ForgotPasswordForm() {
  const t = useT();
  const [state, action, pending] = useActionState(
    forgotPasswordAction,
    initial,
  );
  return (
    <div className="flex flex-col gap-6">
      {state.status === "sent" ? (
        <FormMessage tone="success">
          {t("graduate.onboarding.login.forgotSent")}
        </FormMessage>
      ) : (
        <>
          {state.message && (
            <FormMessage tone="error">{state.message}</FormMessage>
          )}
          <form action={action} noValidate className="flex flex-col gap-5">
            <TextField
              name="email"
              type="email"
              label={t("graduate.onboarding.login.email")}
              autoComplete="email"
              inputMode="email"
              required
              defaultValue={state.email}
              error={state.fieldErrors?.email}
            />
            <SubmitButton
              pending={pending}
              pendingText={t("graduate.onboarding.common.saving")}
            >
              {t("graduate.onboarding.login.forgotSubmit")}
            </SubmitButton>
          </form>
        </>
      )}
      <Link
        href="/login"
        className="w-fit rounded-sm text-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {t("graduate.onboarding.login.backToLogin")}
      </Link>
    </div>
  );
}
