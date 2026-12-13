"use client";

/**
 * AI 텍스트 모의면접 진행 (질문 5개 → 답변 → 질문별 피드백).
 * 피드백: 답변 구조(결론 먼저·근거·사례), 길이, 반복 표현, 고칠 점 최대 3개. 합격·불합격 판단 없음.
 * 길이·반복 표현은 규칙으로 바로 센다 (AI를 쓰지 못해도 보인다).
 */
import { useId, useState, useTransition } from "react";
import {
  requestFeedbackAction,
  saveAnswersAction,
  shareInterviewAction,
} from "@/app/(graduate)/(tabs)/interview/actions";
import { FormMessage } from "@/components/support/form-message";
import { checkboxClass } from "@/components/staff-ops/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  answerLength,
  repeatedExpressions,
  type InterviewFeedback,
  type InterviewQuestion,
  type InterviewStatus,
} from "@/lib/documents";
import { lengthVerdictLabel } from "@/lib/documents/labels";
import { t } from "@/lib/i18n";

type Msg = { tone: "error" | "success" | "info"; text: string } | null;

export function InterviewSession({
  id,
  questions,
  initialAnswers,
  status,
  feedback,
  attempts,
  maxAttempts,
  answerMax,
  shared,
  aiEnabled,
}: {
  id: string;
  questions: InterviewQuestion[];
  initialAnswers: string[];
  status: InterviewStatus;
  feedback: InterviewFeedback | null;
  attempts: number;
  maxAttempts: number;
  answerMax: number;
  shared: boolean;
  aiEnabled: boolean;
}) {
  const uid = useId();
  const [answers, setAnswers] = useState(initialAnswers);
  const [message, setMessage] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const locked = status !== "in_progress";

  const save = (submit: boolean) =>
    start(async () => {
      setMessage(null);
      if (
        submit &&
        !window.confirm(t("graduate.documents.interview.submitConfirm"))
      )
        return;
      const r = await saveAnswersAction(id, answers, submit);
      setMessage(
        r.ok
          ? { tone: "success", text: r.message ?? "" }
          : { tone: "error", text: r.message },
      );
    });

  const askFeedback = () =>
    start(async () => {
      setMessage({
        tone: "info",
        text: t("graduate.documents.interview.feedbackRunning"),
      });
      const r = await requestFeedbackAction(id);
      setMessage(
        r.ok
          ? { tone: "success", text: r.message ?? "" }
          : { tone: "error", text: r.message },
      );
    });

  return (
    <div className="flex flex-col gap-5">
      <ol className="flex flex-col gap-4">
        {questions.map((q, i) => {
          const fb = feedback?.items.find((it) => it.question === i) ?? null;
          const len = fb?.length ?? answerLength(answers[i] ?? "");
          const rep = fb?.repetition ?? repeatedExpressions(answers[i] ?? "");
          return (
            <li
              key={`${q.id}-${i}`}
              className="flex flex-col gap-2 rounded-xl border p-4"
            >
              <Label
                htmlFor={`${uid}-a${i}`}
                className="text-base leading-snug font-semibold"
              >
                {t("graduate.documents.interview.questionN", { n: i + 1 })}{" "}
                {q.text}
              </Label>
              {locked ? (
                <p className="rounded-lg bg-muted p-3 text-sm whitespace-pre-wrap">
                  {answers[i]?.trim() ||
                    t("graduate.documents.interview.noAnswer")}
                </p>
              ) : (
                <>
                  <Textarea
                    id={`${uid}-a${i}`}
                    rows={5}
                    maxLength={answerMax}
                    value={answers[i] ?? ""}
                    onChange={(e) =>
                      setAnswers((a) =>
                        a.map((v, j) => (j === i ? e.target.value : v)),
                      )
                    }
                  />
                  <span className="text-xs text-muted-foreground">
                    {t("graduate.documents.common.chars", {
                      count: (answers[i] ?? "").length,
                      max: answerMax,
                    })}
                  </span>
                </>
              )}
              {locked ? (
                <div className="flex flex-col gap-1.5 text-sm">
                  <p>
                    <span className="font-medium">
                      {t("graduate.documents.interview.lengthTitle")}
                    </span>{" "}
                    {lengthVerdictLabel(len.verdict, len.chars)}
                  </p>
                  <p>
                    <span className="font-medium">
                      {t("graduate.documents.interview.repetitionTitle")}
                    </span>{" "}
                    {rep.length > 0
                      ? t("graduate.documents.interview.repetition", {
                          words: rep.join(", "),
                        })
                      : t("graduate.documents.interview.repetitionNone")}
                  </p>
                </div>
              ) : null}
              {fb ? (
                <div className="flex flex-col gap-1.5 rounded-lg bg-primary/5 p-3 text-sm">
                  <div className="flex flex-wrap gap-1">
                    <Badge variant="outline">
                      {t("graduate.documents.common.aiWritten")}
                    </Badge>
                    <Badge variant="secondary">
                      {t("graduate.documents.common.referenceOnly")}
                    </Badge>
                  </div>
                  {fb.conclusion_first ? (
                    <p>
                      <span className="font-medium">
                        {t("graduate.documents.interview.fb.conclusion")}
                      </span>{" "}
                      {fb.conclusion_first}
                    </p>
                  ) : null}
                  {fb.evidence ? (
                    <p>
                      <span className="font-medium">
                        {t("graduate.documents.interview.fb.evidence")}
                      </span>{" "}
                      {fb.evidence}
                    </p>
                  ) : null}
                  {fb.example ? (
                    <p>
                      <span className="font-medium">
                        {t("graduate.documents.interview.fb.example")}
                      </span>{" "}
                      {fb.example}
                    </p>
                  ) : null}
                  {fb.fixes.length > 0 ? (
                    <>
                      <p className="font-medium">
                        {t("graduate.documents.interview.fb.fixes")}
                      </p>
                      <ul className="list-disc pl-5">
                        {fb.fixes.map((f, j) => (
                          <li key={j}>{f}</li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      {message ? (
        <FormMessage tone={message.tone}>{message.text}</FormMessage>
      ) : null}

      {!locked ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={pending}
            onClick={() => save(false)}
          >
            {t("graduate.documents.interview.saveDraft")}
          </Button>
          <Button
            type="button"
            className="h-11"
            disabled={pending}
            onClick={() => save(true)}
          >
            {t("graduate.documents.interview.submit")}
          </Button>
        </div>
      ) : null}

      {status === "submitted" ? (
        aiEnabled && attempts < maxAttempts ? (
          <Button
            type="button"
            className="h-12 w-fit text-base"
            disabled={pending}
            onClick={askFeedback}
          >
            {pending
              ? t("graduate.documents.interview.feedbackRunning")
              : t("graduate.documents.interview.feedback")}
          </Button>
        ) : (
          <FormMessage tone="info">
            {t("graduate.documents.interview.feedbackUnavailable")}
          </FormMessage>
        )
      ) : null}

      {status === "feedback_ready" ? (
        <p className="text-xs text-muted-foreground">
          {t("graduate.documents.interview.disclaimer")}
        </p>
      ) : null}

      <ShareToggle id={id} shared={shared} />
    </div>
  );
}

function ShareToggle({ id, shared }: { id: string; shared: boolean }) {
  const uid = useId();
  const [on, setOn] = useState(shared);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-2 rounded-xl border p-4">
      <div className="flex items-start gap-3">
        <input
          id={`${uid}-share`}
          type="checkbox"
          className={`${checkboxClass} mt-1`}
          checked={on}
          disabled={pending}
          onChange={(e) => {
            const next = e.target.checked;
            setOn(next);
            start(async () => {
              const r = await shareInterviewAction(id, next);
              if (!r.ok) setOn(!next);
              setMsg(
                r.ok
                  ? { tone: "success", text: r.message ?? "" }
                  : { tone: "error", text: r.message },
              );
            });
          }}
        />
        <Label
          htmlFor={`${uid}-share`}
          className="flex flex-col items-start gap-1"
        >
          <span>{t("graduate.documents.interview.shareLabel")}</span>
          <span className="text-xs font-normal text-muted-foreground">
            {t("graduate.documents.interview.shareHint")}
          </span>
        </Label>
      </div>
      {msg ? <FormMessage tone={msg.tone}>{msg.text}</FormMessage> : null}
    </div>
  );
}
