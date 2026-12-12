"use client";

import { useActionState } from "react";
import {
  FormMessage,
  SubmitButton,
  TextField,
} from "@/components/onboarding/form-parts";
import { useT } from "@/lib/i18n-client";
import { resetPasswordAction, type AuthFormState } from "../actions";

const initial: AuthFormState = { status: "idle" };

export function ResetPasswordForm() {
  const t = useT();
  const [state, action, pending] = useActionState(resetPasswordAction, initial);
  const errors = state.fieldErrors ?? {};
  return (
    <div className="flex flex-col gap-6">
      {state.message && <FormMessage tone="error">{state.message}</FormMessage>}
      <form action={action} noValidate className="flex flex-col gap-5">
        <TextField
          name="password"
          type="password"
          label={t("graduate.onboarding.login.newPassword")}
          hint={t("graduate.onboarding.signup.identity.passwordHint")}
          autoComplete="new-password"
          required
          minLength={10}
          maxLength={72}
          error={errors.password}
        />
        <TextField
          name="passwordConfirm"
          type="password"
          label={t("graduate.onboarding.login.newPasswordConfirm")}
          autoComplete="new-password"
          required
          error={errors.passwordConfirm}
        />
        <SubmitButton
          pending={pending}
          pendingText={t("graduate.onboarding.common.saving")}
        >
          {t("graduate.onboarding.login.resetSubmit")}
        </SubmitButton>
      </form>
    </div>
  );
}
