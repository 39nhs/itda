"use client";

import Link from "next/link";
import { useId, useState, useTransition } from "react";
import {
  faqAssistantAction,
  type FaqAssistantState,
} from "@/app/(graduate)/(tabs)/help/ext-ai-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/lib/i18n";

/** 질문 입력 칸과 답. 답에는 "AI가 작성" 표시와 근거 FAQ 링크(#faq-<id>)를 붙인다. */
export function FaqAssistantForm({
  initialRemaining,
  maxLength,
}: {
  initialRemaining: number;
  maxLength: number;
}) {
  const id = useId();
  const [question, setQuestion] = useState("");
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<FaqAssistantState | null>(null);
  const [remaining, setRemaining] = useState(initialRemaining);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      const r = await faqAssistantAction(question);
      setState(r);
      if (r.status !== "error") setRemaining(r.remaining);
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={submit} className="flex flex-col gap-2">
        <Label htmlFor={id}>{t("graduate.ai.faq.label")}</Label>
        <Textarea
          id={id}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={maxLength}
          rows={2}
          placeholder={t("graduate.ai.faq.placeholder")}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            disabled={pending || remaining <= 0 || question.trim() === ""}
            className="min-h-11"
          >
            {pending
              ? t("graduate.ai.faq.loading")
              : t("graduate.ai.faq.submit")}
          </Button>
          <span className="text-xs text-muted-foreground">
            {t("graduate.ai.common.remaining", { count: remaining })}
          </span>
        </div>
      </form>

      <div aria-live="polite" className="flex flex-col gap-2 text-sm">
        {state?.status === "error" && (
          <p className="text-destructive">{state.message}</p>
        )}
        {state?.status === "counsel" && (
          <p>
            {t("graduate.ai.faq.counsel")}{" "}
            <Link
              href="/counsel"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {t("graduate.ai.faq.counselLink")}
            </Link>
          </p>
        )}
        {state?.status === "answer" && (
          <div className="flex flex-col gap-2 rounded-lg bg-muted p-3">
            <Badge variant="outline" className="w-fit">
              {t("graduate.ai.common.aiWritten")}
            </Badge>
            <p>{state.answer}</p>
            <p className="text-xs text-muted-foreground">
              {t("graduate.ai.faq.sourcesTitle")}
            </p>
            <ul className="flex flex-col gap-1">
              {state.sources.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#faq-${s.id}`}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {s.question}
                  </a>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              {t("graduate.ai.faq.notice")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
