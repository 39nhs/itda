"use client";

import { useId, useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n-client";
import { PREF_GROUPS, type PrefGroupId } from "@/lib/support/prefs";
import { updateNotificationPrefsAction } from "./actions";

/** 알림 종류별 수신 설정 (묶음 단위). 선택 동의가 필요한 묶음은 동의가 꺼져 있으면 안내를 붙인다. */
export function PrefsForm({
  initial,
  notificationsConsent,
  disabled,
}: {
  initial: Record<PrefGroupId, boolean>;
  notificationsConsent: boolean;
  disabled: boolean;
}) {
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
      const r = await updateNotificationPrefsAction(values);
      setMessage(
        r.ok
          ? {
              tone: "success",
              text: t("graduate.support.settings.prefs.saved"),
            }
          : { tone: "error", text: r.message },
      );
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <fieldset disabled={disabled || pending} className="flex flex-col gap-1">
        <legend className="sr-only">
          {t("graduate.support.settings.prefs.title")}
        </legend>
        {PREF_GROUPS.map((g) => {
          const inputId = `${id}-${g.id}`;
          const hintId = `${inputId}-hint`;
          const consentMissing = g.needsConsent && !notificationsConsent;
          return (
            <div key={g.id} className="flex items-start gap-3 py-2">
              <input
                id={inputId}
                type="checkbox"
                checked={values[g.id]}
                onChange={(e) =>
                  setValues((v) => ({ ...v, [g.id]: e.target.checked }))
                }
                aria-describedby={hintId}
                className="mt-0.5 size-5 shrink-0 accent-primary"
              />
              <div className="flex flex-col gap-0.5">
                <label htmlFor={inputId} className="font-medium">
                  {t(`graduate.support.settings.prefs.groups.${g.id}.label`)}
                </label>
                <p id={hintId} className="text-sm text-muted-foreground">
                  {t(`graduate.support.settings.prefs.groups.${g.id}.hint`)}
                  {consentMissing
                    ? ` ${t("graduate.support.settings.prefs.needsConsent")}`
                    : ""}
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
        className="h-11 w-full"
        disabled={disabled || pending}
      >
        {pending
          ? t("graduate.support.common.saving")
          : t("graduate.support.settings.prefs.save")}
      </Button>
    </form>
  );
}
