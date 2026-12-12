"use client";

/** 응원 메시지 보내기 (버튼 하나). 보낼 일(수료한 프로그램·면접 진행)을 고르면 짧은 기본 문장을 채워 준다. */
import { useId, useState, useTransition } from "react";
import { selectClass } from "@/components/staff-core/ui";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { sendCheerAction } from "@/lib/community/actions";
import type { CheerContext, CheerOccasion } from "@/lib/community";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";

type Option = {
  value: string;
  occasion: CheerOccasion;
  applicationId: string | null;
  label: string;
};

export function CheerForm({
  graduateId,
  context,
}: {
  graduateId: string;
  context: CheerContext;
}) {
  const id = useId();
  const options: Option[] = [
    ...context.completions
      .filter((c) => !c.cheered)
      .map((c) => ({
        value: `completion:${c.application_id}`,
        occasion: "completion" as const,
        applicationId: c.application_id,
        label: t("staff.community.cheer.completion", {
          program: c.program_title,
        }),
      })),
    ...(context.interviewing && !context.interview_cheered_today
      ? [
          {
            value: "interview",
            occasion: "interview" as const,
            applicationId: null,
            label: t("staff.community.cheer.interview"),
          },
        ]
      : []),
  ];
  const [selected, setSelected] = useState(options[0]?.value ?? "");
  const current = options.find((o) => o.value === selected) ?? null;
  const [body, setBody] = useState(() =>
    options[0] ? t(`staff.community.cheer.presets.${options[0].occasion}`) : "",
  );
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const [pending, startTransition] = useTransition();

  function send() {
    if (!current) return;
    setMessage(null);
    startTransition(async () => {
      const r = await sendCheerAction({
        graduateId,
        occasion: current.occasion,
        applicationId: current.applicationId,
        body,
        max: context.max_length,
      });
      setMessage({ ok: r.ok, text: r.message });
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {options.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("staff.community.cheer.none")}
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-occasion`} className="text-sm font-medium">
              {t("staff.community.cheer.occasion")}
            </label>
            <select
              id={`${id}-occasion`}
              value={selected}
              disabled={pending}
              onChange={(e) => {
                const next = options.find((o) => o.value === e.target.value);
                setSelected(e.target.value);
                if (next)
                  setBody(t(`staff.community.cheer.presets.${next.occasion}`));
              }}
              className={selectClass}
            >
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-body`} className="text-sm font-medium">
              {t("staff.community.cheer.body")}
            </label>
            <Textarea
              id={`${id}-body`}
              value={body}
              maxLength={context.max_length}
              disabled={pending}
              aria-describedby={`${id}-hint`}
              onChange={(e) => setBody(e.target.value)}
            />
            <p id={`${id}-hint`} className="text-xs text-muted-foreground">
              {t("staff.community.cheer.bodyHint", { max: context.max_length })}
            </p>
          </div>
          {message ? (
            <FormMessage tone={message.ok ? "success" : "error"}>
              {message.text}
            </FormMessage>
          ) : null}
          <Button
            type="button"
            className="w-fit"
            disabled={pending || body.trim() === "" || message?.ok === true}
            onClick={send}
          >
            {t("staff.community.cheer.send")}
          </Button>
        </>
      )}
      {context.recent.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">
            {t("staff.community.cheer.recent")}
          </p>
          <ul className="flex flex-col gap-1 text-sm">
            {context.recent.map((c, i) => (
              <li key={`${c.created_at}-${i}`}>
                <span className="text-muted-foreground">
                  {formatKstDate(c.created_at)} ·{" "}
                  {t(`staff.community.cheer.occasionLabel.${c.occasion}`)}
                </span>{" "}
                {c.body}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
