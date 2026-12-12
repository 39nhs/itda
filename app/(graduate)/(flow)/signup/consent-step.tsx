"use client";

/**
 * 온보딩 3단계: 동의. 필수(서비스 이용)와 선택(알림 수신, 상담사 연락, 마음 상태 공유, 학과 공유)을 나눈다.
 * 선택 항목은 처음에 꺼 두고(개인정보 최소 수집), 꺼도 다음으로 넘어간다.
 */
import { useActionState, useId } from "react";
import { Choice, ChoiceGroup } from "@/components/onboarding/choice";
import { FormMessage, SubmitButton } from "@/components/onboarding/form-parts";
import type { MessageKey } from "@/lib/i18n";
import { useT } from "@/lib/i18n-client";
import { saveConsentAction, type StepFormState } from "./actions";
import { StepHeader } from "./step-header";

const initial: StepFormState = { status: "idle" };

const OPTIONAL: { key: string; label: MessageKey; detail: MessageKey }[] = [
  {
    key: "notifications",
    label: "graduate.onboarding.signup.consent.notifications",
    detail: "graduate.onboarding.signup.consent.notificationsDetail",
  },
  {
    key: "counselor_contact",
    label: "graduate.onboarding.signup.consent.counselorContact",
    detail: "graduate.onboarding.signup.consent.counselorContactDetail",
  },
  {
    key: "mood_share",
    label: "graduate.onboarding.signup.consent.moodShare",
    detail: "graduate.onboarding.signup.consent.moodShareDetail",
  },
  {
    key: "dept_share",
    label: "graduate.onboarding.signup.consent.deptShare",
    detail: "graduate.onboarding.signup.consent.deptShareDetail",
  },
];

export function ConsentStep({
  pendingApproval,
  initialOptional,
}: {
  pendingApproval: boolean;
  initialOptional: Record<string, boolean> | null;
}) {
  const t = useT();
  const [state, action, pending] = useActionState(saveConsentAction, initial);
  const id = useId();
  const serviceError = state.fieldErrors?.service;
  return (
    <div className="flex flex-col gap-6">
      <StepHeader
        step="consent"
        heading={t("graduate.onboarding.signup.consent.heading")}
        lead={t("graduate.onboarding.signup.consent.lead")}
      />
      {pendingApproval && (
        <FormMessage
          tone="info"
          title={t("graduate.onboarding.signup.pending.title")}
        >
          {t("graduate.onboarding.signup.pending.body")}
        </FormMessage>
      )}
      {state.message && <FormMessage tone="error">{state.message}</FormMessage>}
      <form action={action} noValidate className="flex flex-col gap-8">
        <ChoiceGroup
          legend={
            <>
              {t("graduate.onboarding.signup.consent.requiredTitle")}{" "}
              <span className="text-sm font-medium text-destructive">
                ({t("graduate.onboarding.common.required")})
              </span>
            </>
          }
          error={serviceError}
          errorId={`${id}-service-error`}
        >
          <Choice
            id={`${id}-service`}
            type="checkbox"
            name="service"
            required
            aria-required
            aria-invalid={serviceError ? true : undefined}
            aria-errormessage={serviceError ? `${id}-service-error` : undefined}
            label={t("graduate.onboarding.signup.consent.service")}
            description={t("graduate.onboarding.signup.consent.serviceDetail")}
          />
        </ChoiceGroup>
        <ChoiceGroup
          legend={
            <>
              {t("graduate.onboarding.signup.consent.optionalTitle")}{" "}
              <span className="text-sm font-medium text-muted-foreground">
                ({t("graduate.onboarding.common.optional")})
              </span>
            </>
          }
        >
          {OPTIONAL.map((o) => (
            <Choice
              key={o.key}
              id={`${id}-${o.key}`}
              type="checkbox"
              name={o.key}
              defaultChecked={initialOptional?.[o.key] === true}
              label={t(o.label)}
              description={t(o.detail)}
            />
          ))}
        </ChoiceGroup>
        <SubmitButton
          pending={pending}
          pendingText={t("graduate.onboarding.common.saving")}
        >
          {t("graduate.onboarding.signup.consent.submit")}
        </SubmitButton>
      </form>
    </div>
  );
}
