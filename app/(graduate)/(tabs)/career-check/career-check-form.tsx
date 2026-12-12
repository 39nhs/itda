"use client";

/**
 * 진로 확인 한 문항: 취업 확정 → 취업 소식 등록으로, 미확정 → 담당 상담사 연결 안내.
 */
import Link from "next/link";
import { useId, useRef, useState, useTransition } from "react";
import { Choice, ChoiceGroup } from "@/components/onboarding/choice";
import { FormMessage, SubmitButton } from "@/components/onboarding/form-parts";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { CAREER_OUTCOMES, type CareerOutcome } from "@/lib/students";
import { submitCareerCheckAction } from "./actions";

export function CareerCheckForm({
  initial,
}: {
  initial: CareerOutcome | null;
}) {
  const id = useId();
  const [value, setValue] = useState<CareerOutcome | null>(initial);
  const [done, setDone] = useState<CareerOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const doneRef = useRef<HTMLDivElement>(null);

  if (done) {
    return (
      <div ref={doneRef} className="flex flex-col gap-4">
        <FormMessage tone="success">
          {done === "employed"
            ? t("graduate.students.careerCheck.doneEmployed")
            : t("graduate.students.careerCheck.doneUndecided")}
        </FormMessage>
        <Button asChild size="lg" className="h-12 text-base">
          <Link href={done === "employed" ? "/employment" : "/counsel"}>
            {done === "employed"
              ? t("graduate.students.careerCheck.goEmployment")
              : t("graduate.students.careerCheck.goCounsel")}
          </Link>
        </Button>
        <Button asChild variant="outline" size="lg" className="h-12 text-base">
          <Link href="/home">{t("graduate.students.careerCheck.goHome")}</Link>
        </Button>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value) {
          setError(t("graduate.students.careerCheck.errors.invalid_input"));
          return;
        }
        setError(null);
        start(async () => {
          const r = await submitCareerCheckAction(value);
          if (r.ok) setDone(r.outcome);
          else setError(r.message);
        });
      }}
    >
      <ChoiceGroup
        legend={t("graduate.students.careerCheck.question")}
        error={error}
        errorId={`${id}-error`}
      >
        {CAREER_OUTCOMES.map((o) => (
          <Choice
            key={o}
            id={`${id}-${o}`}
            type="radio"
            name="outcome"
            value={o}
            checked={value === o}
            onChange={() => setValue(o)}
            label={t(`graduate.students.careerCheck.options.${o}`)}
            description={t(`graduate.students.careerCheck.hints.${o}`)}
          />
        ))}
      </ChoiceGroup>
      <SubmitButton
        pending={pending}
        pendingText={t("graduate.students.careerCheck.submitting")}
      >
        {t("graduate.students.careerCheck.submit")}
      </SubmitButton>
    </form>
  );
}
