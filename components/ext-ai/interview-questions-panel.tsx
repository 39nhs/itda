"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import {
  interviewQuestionsAction,
  type InterviewQuestionsState,
} from "@/app/(graduate)/(tabs)/programs/[id]/ext-ai-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/** "예상 질문 보기" 버튼과 질문 목록. 실패하면 안내 문구와 상담 예약 링크만 보여 준다. */
export function InterviewQuestionsPanel({
  programId,
  initialRemaining,
}: {
  programId: string;
  initialRemaining: number;
}) {
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<InterviewQuestionsState | null>(null);
  const [remaining, setRemaining] = useState(initialRemaining);

  const run = () =>
    startTransition(async () => {
      const r = await interviewQuestionsAction(programId);
      setState(r);
      if (r.status === "ok") setRemaining(r.remaining);
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={run}
          disabled={pending || remaining <= 0}
          className="min-h-11"
        >
          {pending
            ? t("graduate.ai.interview.loading")
            : t("graduate.ai.interview.button")}
        </Button>
        <span className="text-xs text-muted-foreground">
          {t("graduate.ai.common.remaining", { count: remaining })}
        </span>
      </div>
      <div aria-live="polite" className="flex flex-col gap-3">
        {state?.status === "error" && (
          <div className="flex flex-col gap-1 text-sm">
            <p className="text-destructive">{state.message}</p>
            {state.showPractice && (
              <p className="text-muted-foreground">
                {t("graduate.ai.interview.practice")}{" "}
                <Link
                  href="/counsel"
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  {t("graduate.ai.interview.practiceLink")}
                </Link>
              </p>
            )}
          </div>
        )}
        {state?.status === "ok" && (
          <div className="flex flex-col gap-3">
            <Badge variant="outline" className="w-fit">
              {t("graduate.ai.common.aiWritten")}
            </Badge>
            <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm">
              {state.questions.map((q, i) => (
                <li key={i} className="flex flex-col gap-1">
                  <p className="font-medium">{q.question}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("graduate.ai.interview.pointsLabel")}
                  </p>
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {q.points.map((p, j) => (
                      <li key={j}>{p}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
            <p className="text-xs text-muted-foreground">
              {t("graduate.ai.interview.notice")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
