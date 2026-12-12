"use client";

import Link from "next/link";
import { useId, useState, useTransition } from "react";
import { ScoreScale } from "@/components/surveys/parts";
import { ChoiceChip } from "@/components/support/choice-chip";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { t, type MessageKey } from "@/lib/i18n";
import { submitFollowupAction } from "@/lib/surveys/actions";
import {
  FOLLOWUP_HELP,
  FOLLOWUP_INTENTS,
  type FollowupHelp,
  type FollowupIntent,
} from "@/lib/surveys/codes";
import type { FollowupSubmitResult } from "@/lib/surveys/parse";

/** 사후관리 응답: 업무 만족도, 계속 다닐 생각 + (3개월) 필요한 도움 / (6개월) 멘토 의향 */
export function FollowupForm({
  followupId,
  extra,
}: {
  followupId: string;
  extra: "help" | "mentor" | null;
}) {
  const id = useId();
  const [satisfaction, setSatisfaction] = useState<number | null>(null);
  const [intent, setIntent] = useState<FollowupIntent | null>(null);
  const [help, setHelp] = useState<FollowupHelp | null>(null);
  const [mentor, setMentor] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FollowupSubmitResult | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (
      satisfaction === null ||
      intent === null ||
      (extra === "help" && help === null) ||
      (extra === "mentor" && mentor === null)
    ) {
      setError(t("graduate.surveys.followup.needAll"));
      return;
    }
    setError(null);
    startTransition(async () => {
      const r = await submitFollowupAction({
        followupId,
        satisfaction,
        intent,
        help: extra === "help" ? help : null,
        mentor: extra === "mentor" ? mentor : null,
      });
      if (r.ok) setResult(r.data);
      else setError(r.message);
    });
  }

  if (result) return <FollowupDone result={result} />;

  return (
    <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
      <fieldset className="flex flex-col gap-2">
        <legend id={`${id}-sat`} className="mb-2 font-medium">
          {t("graduate.surveys.followup.satisfactionLabel")}
        </legend>
        <p id={`${id}-sat-hint`} className="text-sm text-muted-foreground">
          {t("graduate.surveys.followup.satisfactionHint")}
        </p>
        <ScoreScale
          name={`${id}-sat-input`}
          value={satisfaction}
          onChange={setSatisfaction}
          labelledBy={`${id}-sat`}
          describedBy={`${id}-sat-hint`}
          valueLabel={(s) =>
            t("graduate.surveys.survey.scoreValue", { score: s })
          }
        />
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">
          {t("graduate.surveys.followup.intentLabel")}
        </legend>
        <div className="grid grid-cols-3 gap-2">
          {FOLLOWUP_INTENTS.map((v) => (
            <ChoiceChip
              key={v}
              name={`${id}-intent`}
              value={v}
              checked={intent === v}
              onChange={() => setIntent(v)}
            >
              {t(`graduate.surveys.followup.intent.${v}` as MessageKey)}
            </ChoiceChip>
          ))}
        </div>
      </fieldset>

      {extra === "help" ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 font-medium">
            {t("graduate.surveys.followup.helpLabel")}
          </legend>
          <div className="grid grid-cols-3 gap-2">
            {FOLLOWUP_HELP.map((v) => (
              <ChoiceChip
                key={v}
                name={`${id}-help`}
                value={v}
                checked={help === v}
                onChange={() => setHelp(v)}
              >
                {t(`graduate.surveys.followup.help.${v}` as MessageKey)}
              </ChoiceChip>
            ))}
          </div>
        </fieldset>
      ) : null}

      {extra === "mentor" ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 font-medium">
            {t("graduate.surveys.followup.mentorLabel")}
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {(["yes", "no"] as const).map((v) => (
              <ChoiceChip
                key={v}
                name={`${id}-mentor`}
                value={v}
                checked={mentor === (v === "yes")}
                onChange={() => setMentor(v === "yes")}
              >
                {t(`graduate.surveys.followup.mentor.${v}`)}
              </ChoiceChip>
            ))}
          </div>
        </fieldset>
      ) : null}

      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      <Button
        type="submit"
        size="lg"
        className="h-12 w-full"
        disabled={pending}
      >
        {pending
          ? t("graduate.surveys.common.saving")
          : t("graduate.surveys.followup.submit")}
      </Button>
    </form>
  );
}

function FollowupDone({ result }: { result: FollowupSubmitResult }) {
  const counsel =
    result.counselorWillContact || result.next === "job_change_counsel";
  return (
    <div className="flex flex-col gap-3">
      <FormMessage tone="success">
        {t("graduate.surveys.followup.done")}
      </FormMessage>
      {result.counselorWillContact ? (
        <p className="leading-relaxed">
          {t("graduate.surveys.followup.counselorWillContact")}
        </p>
      ) : null}
      {result.next === "job_change_counsel" ? (
        <p className="leading-relaxed">
          {t("graduate.surveys.followup.jobChange")}
        </p>
      ) : null}
      {result.next === "mentor_guide" ? (
        <p className="leading-relaxed">
          {t("graduate.surveys.followup.mentorGuide")}
        </p>
      ) : null}
      {result.closed ? (
        <p className="leading-relaxed">
          {t("graduate.surveys.followup.closed")}
        </p>
      ) : null}
      {counsel ? (
        <Button asChild size="lg" className="h-12">
          <Link href="/counsel?from=followup">
            {t("graduate.surveys.followup.bookCounsel")}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
