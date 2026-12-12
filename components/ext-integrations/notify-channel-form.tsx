"use client";

import { useId, useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { setNotifyChannelAction } from "@/lib/integrations/actions";
import {
  alimtalkOptionState,
  type MyNotifyChannel,
  type NotifyChannel,
} from "@/lib/integrations/notify-channel";

/**
 * 알림 받는 방법: 메일 / 카카오 알림톡 (확장 X2).
 * 알림톡은 기능 스위치가 켜져 있을 때만 고를 수 있고, 꺼져 있으면 "준비 중"으로 보여 준다.
 */
export function NotifyChannelForm({ initial }: { initial: MyNotifyChannel }) {
  const id = useId();
  const [channel, setChannel] = useState<NotifyChannel>(initial.channel);
  const [message, setMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const state = alimtalkOptionState(initial);
  const alimtalkDisabled = state !== "selectable";
  const noteId = `${id}-note`;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const r = await setNotifyChannelAction(channel);
      if (r.ok) {
        setChannel(r.channel);
        setMessage({
          tone: "success",
          text: t("graduate.integrations.channel.saved"),
        });
      } else {
        setMessage({ tone: "error", text: r.message });
      }
    });
  }

  const options: { value: NotifyChannel; disabled: boolean }[] = [
    { value: "email", disabled: false },
    { value: "alimtalk", disabled: alimtalkDisabled },
  ];

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <fieldset
        disabled={pending}
        className="flex flex-col gap-1"
        aria-describedby={noteId}
      >
        <legend className="sr-only">
          {t("graduate.integrations.channel.legend")}
        </legend>
        {options.map((o) => {
          const inputId = `${id}-${o.value}`;
          return (
            <div key={o.value} className="flex items-center gap-3 py-2">
              <input
                id={inputId}
                type="radio"
                name="notify_channel"
                value={o.value}
                checked={channel === o.value}
                disabled={o.disabled}
                onChange={() => setChannel(o.value)}
                className="size-5 shrink-0 accent-primary"
              />
              <label
                htmlFor={inputId}
                className="flex items-center gap-2 font-medium"
              >
                {t(`graduate.integrations.channel.${o.value}`)}
                {o.value === "alimtalk" && state === "coming_soon" ? (
                  <Badge variant="secondary">
                    {t("graduate.integrations.channel.comingSoon")}
                  </Badge>
                ) : null}
              </label>
            </div>
          );
        })}
      </fieldset>
      <p id={noteId} className="text-sm text-muted-foreground">
        {state === "coming_soon"
          ? t("graduate.integrations.channel.comingSoonNote")
          : state === "phone_needed"
            ? t("graduate.integrations.channel.phoneNeeded")
            : t("graduate.integrations.channel.limitNote")}
      </p>
      {message ? (
        <FormMessage tone={message.tone}>{message.text}</FormMessage>
      ) : null}
      <Button
        type="submit"
        size="lg"
        variant="outline"
        className="h-11 w-fit"
        disabled={pending || channel === initial.channel}
      >
        {pending
          ? t("graduate.support.common.saving")
          : t("graduate.integrations.channel.save")}
      </Button>
    </form>
  );
}
