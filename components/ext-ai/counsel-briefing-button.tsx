"use client";

import { useState, useTransition } from "react";
import { counselBriefingAction } from "@/app/(staff)/staff/counseling/[id]/ext-ai-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/** "AI 브리핑 만들기" 버튼과 결과 (상담 전 브리핑). 실패하면 안내만 하고 카드의 타임라인이 그대로 남는다. */
export function CounselBriefingButton({
  sessionId,
  initialRemaining,
}: {
  sessionId: string;
  initialRemaining: number;
}) {
  const [pending, startTransition] = useTransition();
  const [changes, setChanges] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState(initialRemaining);

  const run = () =>
    startTransition(async () => {
      const r = await counselBriefingAction(sessionId);
      if (r.status === "ok" && r.data) {
        setChanges(r.data.changes);
        setRemaining(r.data.remaining);
        setError(null);
      } else {
        setError(
          r.status === "error" ? r.message : t("staff.ai.briefing.failed"),
        );
      }
    });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={run}
          disabled={pending || remaining <= 0}
        >
          {pending
            ? t("staff.ai.briefing.loading")
            : t("staff.ai.briefing.button")}
        </Button>
        <span className="text-xs text-muted-foreground">
          {t("staff.ai.common.remaining", { count: remaining })}
        </span>
      </div>
      <div aria-live="polite" className="flex flex-col gap-2">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {changes && (
          <div className="flex flex-col gap-2 rounded-lg bg-background p-3 text-sm ring-1 ring-foreground/10">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-medium">
                {t("staff.ai.briefing.changesTitle")}
              </h3>
              <Badge variant="outline">{t("staff.ai.common.aiWritten")}</Badge>
            </div>
            <ul className="list-disc pl-5">
              {changes.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
