"use client";

import { BellRing } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { requestNextRoundAlertAction } from "@/lib/actions/programs";
import { errorMessage } from "@/lib/programs/errors";
import { useT } from "@/lib/i18n-client";

/** "다음 회차 알림 받기" (request_next_round_alert). 여러 번 눌러도 1건이라 결과만 보여 준다. */
export function NextRoundAlertButton({ programId }: { programId: string }) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const onClick = () => {
    if (pending) return;
    startTransition(async () => {
      try {
        const result = await requestNextRoundAlertAction(programId);
        setMessage(
          result.ok
            ? {
                ok: true,
                text: t("graduate.programs.detail.nextRoundRequested"),
              }
            : {
                ok: false,
                text: errorMessage(result.error, { action: "alert" }, t),
              },
        );
      } catch {
        setMessage({
          ok: false,
          text: errorMessage({ code: "network", detail: null }, {}, t),
        });
      }
    });
  };

  return (
    <div className="flex flex-col gap-1">
      <Button
        type="button"
        variant="outline"
        className="h-11 px-3"
        disabled={pending || message?.ok === true}
        onClick={onClick}
      >
        <BellRing aria-hidden />
        {t("graduate.programs.detail.nextRoundAlert")}
      </Button>
      <p
        role="status"
        className={
          message?.ok === false
            ? "text-sm text-destructive"
            : "text-sm text-muted-foreground"
        }
      >
        {message?.text ?? ""}
      </p>
    </div>
  );
}
