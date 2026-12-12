"use client";

import { useId, useState, useTransition } from "react";
import { CheckChip, ScoreScale } from "@/components/surveys/parts";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { t, type MessageKey } from "@/lib/i18n";
import { submitSurveyAction } from "@/lib/surveys/actions";
import {
  SURVEY_CHOICES,
  SURVEY_COMMENT_MAX,
  type SurveyChoice,
} from "@/lib/surveys/codes";
import type { SurveyForm as SurveyFormData } from "@/lib/surveys/parse";

/** 3문항 설문: 만족도(필수), 도움이 된 점(여러 개), 한 줄 의견(선택) + 공개 동의 */
export function SurveyForm({ initial }: { initial: SurveyFormData }) {
  const id = useId();
  const [score, setScore] = useState<number | null>(initial.score);
  const [choices, setChoices] = useState<SurveyChoice[]>(initial.choices);
  const [comment, setComment] = useState(initial.comment);
  const [publicConsent, setPublicConsent] = useState(initial.publicConsent);
  const [message, setMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle(code: SurveyChoice, on: boolean) {
    setChoices((prev) =>
      on ? [...new Set([...prev, code])] : prev.filter((c) => c !== code),
    );
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (score === null) {
      setMessage({
        tone: "error",
        text: t("graduate.surveys.survey.needScore"),
      });
      return;
    }
    setMessage(null);
    startTransition(async () => {
      const r = await submitSurveyAction({
        applicationId: initial.applicationId,
        score,
        choices,
        comment: comment.trim(),
        publicConsent: publicConsent && comment.trim() !== "",
      });
      setMessage(
        r.ok
          ? { tone: "success", text: t("graduate.surveys.survey.done") }
          : { tone: "error", text: r.message },
      );
    });
  }

  const hasComment = comment.trim() !== "";

  return (
    <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
      <fieldset className="flex flex-col gap-2">
        <legend id={`${id}-score`} className="mb-2 font-medium">
          {t("graduate.surveys.survey.scoreLabel")}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({t("graduate.surveys.common.required")})
          </span>
        </legend>
        <p id={`${id}-score-hint`} className="text-sm text-muted-foreground">
          {t("graduate.surveys.survey.scoreHint")}
        </p>
        <ScoreScale
          name={`${id}-score-input`}
          value={score}
          onChange={setScore}
          labelledBy={`${id}-score`}
          describedBy={`${id}-score-hint`}
          valueLabel={(s) =>
            t("graduate.surveys.survey.scoreValue", { score: s })
          }
        />
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">
          {t("graduate.surveys.survey.choicesLabel")}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({t("graduate.surveys.common.optional")})
          </span>
        </legend>
        <p className="text-sm text-muted-foreground">
          {t("graduate.surveys.survey.choicesHint")}
        </p>
        <div className="grid grid-cols-2 gap-2">
          {SURVEY_CHOICES.map((code) => (
            <CheckChip
              key={code}
              checked={choices.includes(code)}
              onChange={(on) => toggle(code, on)}
            >
              {t(`graduate.surveys.choices.${code}` as MessageKey)}
            </CheckChip>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-comment`} className="font-medium">
          {t("graduate.surveys.survey.commentLabel")}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({t("graduate.surveys.common.optional")})
          </span>
        </label>
        <Textarea
          id={`${id}-comment`}
          value={comment}
          maxLength={SURVEY_COMMENT_MAX}
          rows={2}
          placeholder={t("graduate.surveys.survey.commentPlaceholder")}
          onChange={(e) => setComment(e.target.value)}
          aria-describedby={`${id}-count`}
        />
        <p
          id={`${id}-count`}
          className="text-right text-xs text-muted-foreground"
        >
          {t("graduate.surveys.survey.commentCount", {
            count: comment.length,
            max: SURVEY_COMMENT_MAX,
          })}
        </p>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1 size-4 accent-primary"
            checked={publicConsent && hasComment}
            disabled={!hasComment}
            onChange={(e) => setPublicConsent(e.target.checked)}
            aria-describedby={`${id}-public-hint`}
          />
          <span className="flex flex-col gap-1">
            <span>{t("graduate.surveys.survey.publicLabel")}</span>
            <span id={`${id}-public-hint`} className="text-muted-foreground">
              {t("graduate.surveys.survey.publicHint")}
            </span>
          </span>
        </label>
      </div>

      {message ? (
        <FormMessage tone={message.tone}>{message.text}</FormMessage>
      ) : null}
      <Button
        type="submit"
        size="lg"
        className="h-12 w-full"
        disabled={pending}
      >
        {pending
          ? t("graduate.surveys.common.saving")
          : initial.submittedAt
            ? t("graduate.surveys.survey.update")
            : t("graduate.surveys.survey.submit")}
      </Button>
    </form>
  );
}
