"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import {
  programTaggingStatusAction,
  suggestProgramTagsAction,
  type TaggingStatus,
  type TagSuggestionData,
} from "@/app/(staff)/staff/programs/ext-ai-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CHECKIN_STAGE, JOB_CATEGORY } from "@/lib/codes";
import { t } from "@/lib/i18n";

/**
 * 프로그램 폼의 "태그 제안" 버튼 (확장 X13 프로그램 자동 태깅). 폼 안에 한 줄로 넣는다.
 * 누르면 같은 폼의 이름·유형·안내문을 읽어 제안을 받고, 관리자가 "직무 태그 적용"을 눌러야 폼 체크박스에 반영된다.
 * 저장은 폼의 저장 버튼으로 한다. 실패하면 직접 고르도록 안내한다(설계서 "실패 시: 수동 태깅").
 * 기능 스위치 ai_program_tagging이 꺼져 있으면 아무것도 그리지 않는다.
 */
export function ProgramTagSuggest() {
  const ref = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<TaggingStatus | null>(null);
  const [pending, startTransition] = useTransition();
  const [suggestion, setSuggestion] = useState<TagSuggestionData | null>(null);
  const [message, setMessage] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    programTaggingStatusAction()
      .then((s) => {
        if (alive) setStatus(s);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!status?.enabled) return <div ref={ref} hidden />;

  const form = () => ref.current?.closest("form") ?? null;
  const read = (name: string) => {
    const el = form()?.elements.namedItem(name);
    return el && "value" in el ? String(el.value) : "";
  };

  const run = () =>
    startTransition(async () => {
      const r = await suggestProgramTagsAction({
        title: read("title"),
        type: read("type"),
        description: read("description"),
      });
      if (r.status === "ok" && r.data) {
        setSuggestion(r.data);
        setStatus({ enabled: true, remaining: r.data.remaining });
        setMessage(null);
      } else {
        setSuggestion(null);
        setMessage({
          text: r.status === "error" ? r.message : t("staff.ai.tagging.failed"),
          error: true,
        });
      }
    });

  const apply = () => {
    const f = form();
    if (!f || !suggestion) return;
    for (const input of f.querySelectorAll<HTMLInputElement>(
      'input[type="checkbox"][name="job_tags"]',
    )) {
      if (suggestion.jobTags.includes(input.value)) input.checked = true;
    }
    setMessage({ text: t("staff.ai.tagging.applied"), error: false });
  };

  const labels = (
    codes: string[],
    table: { label(code: string): string | undefined },
  ) =>
    codes.length > 0
      ? codes.map((c) => table.label(c) ?? c).join(", ")
      : t("staff.ai.tagging.none");

  return (
    <div
      ref={ref}
      className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={run}
          disabled={pending || status.remaining <= 0}
        >
          {pending
            ? t("staff.ai.tagging.loading")
            : t("staff.ai.tagging.button")}
        </Button>
        <span className="text-xs text-muted-foreground">
          {t("staff.ai.common.remaining", { count: status.remaining })}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("staff.ai.tagging.lead")}
      </p>
      <div aria-live="polite" className="flex flex-col gap-2">
        {suggestion && (
          <div className="flex flex-col gap-1.5">
            <Badge variant="outline" className="w-fit">
              {t("staff.ai.common.aiWritten")}
            </Badge>
            <p>
              <span className="font-medium">
                {t("staff.ai.tagging.jobTags")}:{" "}
              </span>
              {labels(suggestion.jobTags, JOB_CATEGORY)}
            </p>
            <p>
              <span className="font-medium">
                {t("staff.ai.tagging.stages")}:{" "}
              </span>
              {labels(suggestion.targetStages, CHECKIN_STAGE)}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("staff.ai.tagging.stagesNote")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("staff.ai.tagging.reason", { reason: suggestion.reason })}
            </p>
            {suggestion.jobTags.length > 0 && (
              <Button type="button" size="sm" className="w-fit" onClick={apply}>
                {t("staff.ai.tagging.apply")}
              </Button>
            )}
          </div>
        )}
        {message && (
          <p
            className={
              message.error ? "text-destructive" : "text-muted-foreground"
            }
          >
            {message.text}
          </p>
        )}
      </div>
    </div>
  );
}
