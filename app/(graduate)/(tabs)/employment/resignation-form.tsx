"use client";

import { useId, useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/lib/i18n";
import { reportResignationAction } from "./actions";

const REASON_MAX = 200;

/** 퇴사 입력 (설계서 취업 후 사후관리 "퇴사 입력": 퇴사일, 이유(선택)) */
export function ResignationForm({
  employmentId,
  minDate,
}: {
  employmentId: string;
  minDate: string | null;
}) {
  const id = useId();
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!endDate)
      return setMessage({
        tone: "error",
        text: t("graduate.support.employment.resignation.needEndDate"),
      });
    setMessage(null);
    startTransition(async () => {
      const r = await reportResignationAction({
        employmentId,
        endDate,
        reason: reason.trim(),
      });
      setMessage(
        r.ok
          ? {
              tone: "success",
              text: t("graduate.support.employment.resignation.done"),
            }
          : { tone: "error", text: r.message },
      );
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-end`} className="font-medium">
          {t("graduate.support.employment.resignation.endDate")}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({t("graduate.support.common.required")})
          </span>
        </label>
        <Input
          id={`${id}-end`}
          type="date"
          value={endDate}
          min={minDate ?? undefined}
          required
          aria-required
          onChange={(e) => setEndDate(e.target.value)}
          className="h-11"
        />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-reason`} className="font-medium">
          {t("graduate.support.employment.resignation.reason")}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({t("graduate.support.common.optional")})
          </span>
        </label>
        <Textarea
          id={`${id}-reason`}
          value={reason}
          maxLength={REASON_MAX}
          rows={3}
          placeholder={t(
            "graduate.support.employment.resignation.reasonPlaceholder",
          )}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      {message ? (
        <FormMessage tone={message.tone}>{message.text}</FormMessage>
      ) : null}
      <Button
        type="submit"
        size="lg"
        variant="outline"
        className="h-11 w-full"
        disabled={pending}
      >
        {pending
          ? t("graduate.support.employment.resignation.submitting")
          : t("graduate.support.employment.resignation.submit")}
      </Button>
    </form>
  );
}
