"use client";

import { useId, useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n-client";
import { bookCounselingAction } from "./actions";

const QUESTION_MAX = 200;

/**
 * "오늘 연락드릴게요" (설계서 상담 예약 상세: 긴급이면 슬롯 대신 상담사가 직접 연락).
 * 남긴 말은 book_counseling이 담당 상담사 할 일·알림으로 전한다. 같은 날 여러 번 보내도 알림은 하루 한 건.
 */
export function ContactTodayForm() {
  const t = useT();
  const id = useId();
  const [question, setQuestion] = useState("");
  const [message, setMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const r = await bookCounselingAction({
        slotId: null,
        channel: null,
        kind: null,
        question: question.trim() || null,
      });
      setMessage(
        r.ok
          ? {
              tone: "success",
              text: t("graduate.support.counsel.contactToday.sent"),
            }
          : { tone: "error", text: r.message },
      );
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label htmlFor={`${id}-q`} className="font-medium">
        {t("graduate.support.counsel.contactToday.questionLabel")}
      </label>
      <Input
        id={`${id}-q`}
        value={question}
        maxLength={QUESTION_MAX}
        onChange={(e) => setQuestion(e.target.value)}
        aria-describedby={`${id}-hint`}
        className="h-11"
      />
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">
        {t("graduate.support.counsel.questionHint")}
      </p>
      {message ? (
        <FormMessage tone={message.tone}>{message.text}</FormMessage>
      ) : null}
      <Button
        type="submit"
        size="lg"
        className="h-11 w-full"
        disabled={pending}
      >
        {t("graduate.support.counsel.contactToday.submit")}
      </Button>
    </form>
  );
}
