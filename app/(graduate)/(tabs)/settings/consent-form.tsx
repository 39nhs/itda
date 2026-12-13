"use client";

import { useId, useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n-client";
import { CONSENT_KEYS, type ConsentMap } from "@/lib/support/prefs";
import { saveConsentAction } from "./actions";

/** 선택 동의 바꾸기 (save_consent는 네 항목을 통째로 저장한다) */
export function ConsentForm({ initial }: { initial: ConsentMap }) {
  const t = useT();
  const id = useId();
  const [values, setValues] = useState(initial);
  const [message, setMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const r = await saveConsentAction(values);
      setMessage(
        r.ok
          ? {
              tone: "success",
              text: t("graduate.support.settings.consent.saved"),
            }
          : { tone: "error", text: r.message },
      );
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <fieldset disabled={pending} className="flex flex-col gap-1">
        <legend className="mb-1 font-medium">
          {t("graduate.support.settings.consent.optionalTitle")}
        </legend>
        <p className="mb-2 text-sm text-muted-foreground">
          {t("graduate.support.settings.consent.optionalHint")}
        </p>
        {CONSENT_KEYS.map((key) => {
          const inputId = `${id}-${key}`;
          return (
            <div key={key} className="flex items-start gap-3 py-2">
              <input
                id={inputId}
                type="checkbox"
                checked={values[key]}
                onChange={(e) =>
                  setValues((v) => ({ ...v, [key]: e.target.checked }))
                }
                aria-describedby={`${inputId}-hint`}
                className="mt-0.5 size-5 shrink-0 accent-primary"
              />
              <div className="flex flex-col gap-0.5">
                <label htmlFor={inputId} className="font-medium">
                  {t(`graduate.support.settings.consent.items.${key}.label`)}
                </label>
                <p
                  id={`${inputId}-hint`}
                  className="text-sm text-muted-foreground"
                >
                  {t(`graduate.support.settings.consent.items.${key}.hint`)}
                </p>
              </div>
            </div>
          );
        })}
      </fieldset>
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
          ? t("graduate.support.common.saving")
          : t("graduate.support.settings.consent.save")}
      </Button>
    </form>
  );
}
