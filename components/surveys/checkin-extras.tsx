"use client";

/**
 * 체크인 끝에 붙인 문항 (설계서 "종료 3개월 후: 다음 체크인에 문항 하나를 붙여 설문을 따로 보내지 않음").
 * 체크인 완료 화면이 그리면, 붙일 문항(checkin_extra_questions)을 받아 하나씩 보여 준다. 없으면 아무것도 그리지 않는다.
 * 답은 answer_checkin_extra로 따로 저장해 submit_checkin과 섞이지 않는다.
 */
import Link from "next/link";
import { useEffect, useId, useState, useTransition } from "react";
import { CheckChip } from "@/components/surveys/parts";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n-client";
import {
  answerProgramOutcomeAction,
  loadCheckinExtrasAction,
} from "@/lib/surveys/actions";
import type { CheckinExtraQuestion } from "@/lib/surveys/parse";

const OUTCOME_KEYS = ["documents", "interview", "employed"] as const;
type OutcomeKey = (typeof OUTCOME_KEYS)[number];

export function CheckinExtras() {
  const [questions, setQuestions] = useState<CheckinExtraQuestion[]>([]);

  useEffect(() => {
    let alive = true;
    loadCheckinExtrasAction().then(
      (qs) => {
        if (alive) setQuestions(qs);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);

  if (questions.length === 0) return null;
  return (
    <>
      {questions.map((q) => (
        <ProgramOutcomeQuestion key={q.targetId} question={q} />
      ))}
    </>
  );
}

function ProgramOutcomeQuestion({
  question,
}: {
  question: CheckinExtraQuestion;
}) {
  const t = useT();
  const id = useId();
  const [answer, setAnswer] = useState<Record<OutcomeKey, boolean>>({
    documents: false,
    interview: false,
    employed: false,
  });
  const [done, setDone] = useState<"answered" | "skipped" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function send(skip: boolean) {
    setError(null);
    startTransition(async () => {
      const r = await answerProgramOutcomeAction({
        targetId: question.targetId,
        answer: skip ? { skip: true } : answer,
      });
      if (r.ok) setDone(skip ? "skipped" : "answered");
      else setError(r.message);
    });
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-xl border p-5"
    >
      <h3 id={`${id}-title`} className="font-semibold">
        {t("graduate.surveys.outcome.title")}
      </h3>
      {done ? (
        <>
          <FormMessage tone="success">
            {done === "answered"
              ? t("graduate.surveys.outcome.done")
              : t("graduate.surveys.outcome.skipped")}
          </FormMessage>
          {done === "answered" && answer.employed ? (
            <p className="text-sm">
              {t("graduate.surveys.outcome.employedHint")}{" "}
              <Link
                href="/employment?from=checkin"
                className="font-medium text-primary underline underline-offset-4"
              >
                {t("graduate.onboarding.checkin.done.reportEmployment")}
              </Link>
            </p>
          ) : null}
        </>
      ) : (
        <>
          <p id={`${id}-body`} className="text-sm leading-relaxed">
            {t("graduate.surveys.outcome.body", {
              program: question.programTitle,
            })}
          </p>
          <div
            role="group"
            aria-labelledby={`${id}-body`}
            className="grid grid-cols-1 gap-2 sm:grid-cols-3"
          >
            {OUTCOME_KEYS.map((k) => (
              <CheckChip
                key={k}
                checked={answer[k]}
                disabled={pending}
                onChange={(on) => setAnswer((a) => ({ ...a, [k]: on }))}
              >
                {t(`graduate.surveys.outcome.${k}`)}
              </CheckChip>
            ))}
          </div>
          {error ? <FormMessage tone="error">{error}</FormMessage> : null}
          <div className="flex gap-2">
            <Button
              type="button"
              className="h-11 flex-1"
              disabled={pending}
              onClick={() => send(false)}
            >
              {t("graduate.surveys.outcome.submit")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="h-11"
              disabled={pending}
              onClick={() => send(true)}
            >
              {t("graduate.surveys.outcome.skip")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
