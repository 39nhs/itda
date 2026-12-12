"use client";

import { useId, useState, useTransition } from "react";
import { ActionMessage } from "@/components/staff-core/action-form";
import { selectClass } from "@/components/staff-core/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { GRADUATE_STATUS, RISK_LEVEL } from "@/lib/codes";
import { t } from "@/lib/i18n";
import type { ActionState } from "@/lib/staff-core/action-state";
import {
  OUTREACH_NO_RESPONSE_OPTIONS,
  parseOutreachFilter,
  sameFilter,
  type OutreachTemplate,
} from "@/lib/staff-core/outreach";
import {
  previewOutreachAction,
  sendOutreachAction,
  type OutreachPreview,
} from "./actions";

const SHOWN_RECIPIENTS = 20;

/** 일괄 연락: 1. 대상 → 2. 템플릿·미리보기 → 3. 보내기 */
export function OutreachClient({
  templates,
  initialBatchId,
  counselorName,
}: {
  templates: OutreachTemplate[];
  initialBatchId: string;
  counselorName: string;
}) {
  const id = useId();
  const [statuses, setStatuses] = useState<string[]>([]);
  const [levels, setLevels] = useState<string[]>([]);
  const [noResponse, setNoResponse] = useState("");
  const [preview, setPreview] = useState<ActionState<OutreachPreview>>({
    status: "idle",
  });
  const [templateKey, setTemplateKey] = useState(templates[0]?.key ?? "");
  const [subject, setSubject] = useState(templates[0]?.subject ?? "");
  const [body, setBody] = useState(templates[0]?.body ?? "");
  const [batchId, setBatchId] = useState(initialBatchId);
  const [sent, setSent] = useState<
    ActionState<{ recipientCount: number; duplicate: boolean }>
  >({
    status: "idle",
  });
  const [pending, startTransition] = useTransition();

  const filter = parseOutreachFilter({
    statuses,
    levels,
    noResponseDays: noResponse,
  });
  const previewData = preview.status === "ok" ? preview.data : undefined;
  const previewFresh = !!previewData && sameFilter(previewData.filter, filter);
  const canSend =
    previewFresh &&
    (previewData?.recipientCount ?? 0) > 0 &&
    subject.trim() !== "" &&
    body.trim() !== "";

  const toggle = (list: string[], set: (v: string[]) => void, value: string) =>
    set(
      list.includes(value) ? list.filter((v) => v !== value) : [...list, value],
    );

  const chooseTemplate = (key: string) => {
    const tpl = templates.find((x) => x.key === key);
    if (!tpl) return;
    setTemplateKey(tpl.key);
    setSubject(tpl.subject);
    setBody(tpl.body);
  };

  const runPreview = () =>
    startTransition(async () => {
      setSent({ status: "idle" });
      setPreview(
        await previewOutreachAction({
          statuses,
          levels,
          noResponseDays: noResponse,
        }),
      );
    });

  const send = () => {
    if (!previewData) return;
    if (
      !window.confirm(
        t("staff.core.outreach.send.confirm", {
          count: previewData.recipientCount,
        }),
      )
    )
      return;
    startTransition(async () => {
      const r = await sendOutreachAction({
        filter,
        template: templateKey,
        subject,
        body,
        batchId,
      });
      setSent(r);
      // 다음 발송은 새 묶음 id (같은 묶음 id로 다시 보내면 RPC가 처음 결과를 돌려준다)
      if (r.status === "ok") {
        setBatchId(crypto.randomUUID());
        setPreview({ status: "idle" });
      }
    });
  };

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <section
        aria-labelledby={`${id}-filter`}
        className="flex flex-col gap-4 rounded-xl p-4 ring-1 ring-foreground/10"
      >
        <h2 id={`${id}-filter`} className="text-lg font-semibold">
          {t("staff.core.outreach.filter.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("staff.core.outreach.filter.hint")}
        </p>
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="mb-1 font-medium">
            {t("staff.core.outreach.filter.status")}
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {GRADUATE_STATUS.options
              .filter((o) => o.value !== "closed")
              .map((o) => (
                <label key={o.value} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={statuses.includes(o.value)}
                    onChange={() => toggle(statuses, setStatuses, o.value)}
                  />
                  {o.label}
                </label>
              ))}
          </div>
        </fieldset>
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="mb-1 font-medium">
            {t("staff.core.outreach.filter.level")}
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {[...RISK_LEVEL.options].reverse().map((o) => (
              <label key={o.value} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={levels.includes(o.value)}
                  onChange={() => toggle(levels, setLevels, o.value)}
                />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
        <label
          htmlFor={`${id}-nr`}
          className="flex max-w-56 flex-col gap-1 text-sm font-medium"
        >
          {t("staff.core.outreach.filter.noResponse")}
          <select
            id={`${id}-nr`}
            value={noResponse}
            onChange={(e) => setNoResponse(e.target.value)}
            className={selectClass}
          >
            <option value="">
              {t("staff.core.outreach.filter.noResponseAny")}
            </option>
            {OUTREACH_NO_RESPONSE_OPTIONS.map((d) => (
              <option key={d} value={d}>
                {t("staff.core.outreach.filter.noResponseOption", { days: d })}
              </option>
            ))}
          </select>
        </label>
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={runPreview}
            disabled={pending}
          >
            {t("staff.core.outreach.filter.preview")}
          </Button>
        </div>
        <ActionMessage
          state={preview.status === "error" ? preview : { status: "idle" }}
        />
        {previewData && (
          <div
            className="flex flex-col gap-2 rounded-lg bg-muted p-3 text-sm"
            role="status"
          >
            <p className="font-medium">
              {preview.status === "ok" ? preview.message : null}
            </p>
            <p className="text-muted-foreground">
              {t("staff.core.outreach.preview.excluded", {
                closed: previewData.excluded.closed,
                refused: previewData.excluded.contact_refused,
                noConsent: previewData.excluded.no_consent,
                noEmail: previewData.excluded.no_email,
              })}
            </p>
            {previewData.recipients.length > 0 && (
              <p>
                <span className="font-medium">
                  {t("staff.core.outreach.preview.recipients")}:{" "}
                </span>
                {previewData.recipients
                  .slice(0, SHOWN_RECIPIENTS)
                  .map((r) => r.name ?? "-")
                  .join(", ")}
                {previewData.recipients.length > SHOWN_RECIPIENTS &&
                  ` ${t("staff.core.outreach.preview.more", { count: previewData.recipients.length - SHOWN_RECIPIENTS })}`}
              </p>
            )}
          </div>
        )}
      </section>

      <section
        aria-labelledby={`${id}-tpl`}
        className="flex flex-col gap-4 rounded-xl p-4 ring-1 ring-foreground/10"
      >
        <h2 id={`${id}-tpl`} className="text-lg font-semibold">
          {t("staff.core.outreach.template.title")}
        </h2>
        <label
          htmlFor={`${id}-key`}
          className="flex max-w-72 flex-col gap-1 text-sm font-medium"
        >
          {t("staff.core.outreach.template.choose")}
          <select
            id={`${id}-key`}
            value={templateKey}
            onChange={(e) => chooseTemplate(e.target.value)}
            className={selectClass}
          >
            {templates.map((tpl) => (
              <option key={tpl.key} value={tpl.key}>
                {tpl.label}
              </option>
            ))}
          </select>
        </label>
        <label
          htmlFor={`${id}-subject`}
          className="flex flex-col gap-1 text-sm font-medium"
        >
          {t("staff.core.outreach.template.subject")}
          <Input
            id={`${id}-subject`}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={100}
          />
        </label>
        <label
          htmlFor={`${id}-body`}
          className="flex flex-col gap-1 text-sm font-medium"
        >
          {t("staff.core.outreach.template.body")}
          <Textarea
            id={`${id}-body`}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={6}
            maxLength={2000}
          />
        </label>
        <p className="text-xs text-muted-foreground">
          {t("staff.core.outreach.template.hint")}
        </p>

        <div className="flex flex-col gap-2">
          <h3 className="font-medium">
            {t("staff.core.outreach.template.previewTitle")}
          </h3>
          <div className="rounded-lg border bg-background p-3 text-sm">
            <p className="font-semibold">{subject || "-"}</p>
            <div className="mt-2 flex flex-col gap-1 whitespace-pre-wrap">
              <p>{t("staff.core.outreach.template.greeting")}</p>
              <p>{body}</p>
              <p>
                {t("staff.core.outreach.template.signature", {
                  name: counselorName,
                })}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("staff.core.outreach.template.footer")}
              </p>
            </div>
          </div>
        </div>

        <h2 className="text-lg font-semibold">
          {t("staff.core.outreach.send.title")}
        </h2>
        {!previewFresh && (
          <p className="text-sm text-muted-foreground">
            {t("staff.core.outreach.send.needPreview")}
          </p>
        )}
        <div>
          <Button type="button" onClick={send} disabled={pending || !canSend}>
            {t("staff.core.outreach.send.button", {
              count: previewFresh ? (previewData?.recipientCount ?? 0) : 0,
            })}
          </Button>
        </div>
        <ActionMessage state={sent} />
      </section>
    </div>
  );
}
