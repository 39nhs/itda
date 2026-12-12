"use client";

import { useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n-client";
import { setFollowupEnabledAction } from "@/lib/surveys/actions";

/** 사후관리 끄기·켜기 (설계서: 졸업생이 원하지 않으면 끌 수 있다). 사후관리 화면과 설정 화면에서 같이 쓴다. */
export function FollowupToggle({ enabled: initial }: { enabled: boolean }) {
  const t = useT();
  const [enabled, setEnabled] = useState(initial);
  const [message, setMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  function change(next: boolean) {
    setMessage(null);
    startTransition(async () => {
      const r = await setFollowupEnabledAction(next);
      if (r.ok) {
        setEnabled(r.data.enabled);
        setMessage({
          tone: "success",
          text: t("graduate.surveys.setting.saved"),
        });
      } else {
        setMessage({ tone: "error", text: r.message });
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        {enabled
          ? t("graduate.surveys.setting.stateOn")
          : t("graduate.surveys.setting.stateOff")}
      </p>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="h-11 w-fit"
        disabled={pending}
        onClick={() => change(!enabled)}
      >
        {enabled
          ? t("graduate.surveys.setting.turnOff")
          : t("graduate.surveys.setting.turnOn")}
      </Button>
      {message ? (
        <FormMessage tone={message.tone}>{message.text}</FormMessage>
      ) : null}
    </div>
  );
}
