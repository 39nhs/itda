"use client";

import { useEffect, useRef } from "react";
import { StepProgress } from "@/components/onboarding/form-parts";
import type { MessageKey } from "@/lib/i18n";
import { useT } from "@/lib/i18n-client";
import { signupProgress, type SignupStep } from "@/lib/onboarding/signup-steps";
import { trackSignupStepViewedAction } from "./actions";

const STEP_LABEL: Record<SignupStep, MessageKey> = {
  identity: "graduate.onboarding.signup.steps.identity",
  email_code: "graduate.onboarding.signup.steps.emailCode",
  consent: "graduate.onboarding.signup.steps.consent",
  contact: "graduate.onboarding.signup.steps.contact",
};

/**
 * 단계 머리: 진행 막대와 단계 제목. 단계가 바뀌면 제목으로 초점을 옮겨 화면 읽기 프로그램이 새 단계를 읽게 한다.
 * 화면이 보이면 onboarding_step_viewed를 남긴다(로그인한 경우만 기록된다).
 */
export function StepHeader({
  step,
  heading,
  lead,
  focus = false,
}: {
  step: SignupStep;
  heading: string;
  lead?: React.ReactNode;
  focus?: boolean;
}) {
  const t = useT();
  const ref = useRef<HTMLHeadingElement>(null);
  const { current, total } = signupProgress(step);

  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus, step]);

  useEffect(() => {
    void trackSignupStepViewedAction(step).catch(() => undefined);
  }, [step]);

  return (
    <div className="flex flex-col gap-4">
      <StepProgress
        label={t("graduate.onboarding.signup.progressLabel")}
        current={current}
        total={total}
        text={`${t(STEP_LABEL[step])} · ${t("graduate.onboarding.common.stepOf", { current, total })}`}
      />
      <div className="flex flex-col gap-2">
        <h2
          ref={ref}
          tabIndex={-1}
          className="text-xl font-bold tracking-tight outline-none"
        >
          {heading}
        </h2>
        {lead && (
          <div className="leading-relaxed text-muted-foreground">{lead}</div>
        )}
      </div>
    </div>
  );
}
