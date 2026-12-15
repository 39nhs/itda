"use client";

import { useId, useState, useTransition } from "react";
import { ActionForm, ActionMessage } from "@/components/staff-core/action-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/lib/i18n";
import type { ActionState } from "@/lib/staff-core/action-state";
import { NOTE_MAX_LENGTH } from "@/lib/staff-core/counseling";
import {
  previewAction,
  saveNoteAction,
  saveSummaryAction,
  summarizeAction,
  type PreviewResult,
  type SummaryDraft,
} from "./actions";

/**
 * 상담 메모 + AI 요약.
 * 1) 메모를 쓴다 → 2) 가명화 미리보기 → 3) "요약" → 4) 초안을 고쳐 저장(save_counseling_summary).
 * AI가 실패하면 "요약 없이 메모만 저장"을 안내한다.
 */
export function CounselingEditor({
  sessionId,
  initialNote,
  initialNextDue,
  today,
  aiRemaining,
  aiLimit,
  aiEnabled,
}: {
  sessionId: string;
  initialNote: string;
  initialNextDue: string;
  /** 오늘 한국 날짜 YYYY-MM-DD (다음 연락일 최소값) */
  today: string;
  aiRemaining: number | null;
  aiLimit: number | null;
  aiEnabled: boolean;
}) {
  const id = useId();
  const [note, setNote] = useState(initialNote);
  const [nextDue, setNextDue] = useState(initialNextDue);
  const [extraNames, setExtraNames] = useState("");
  const [noteState, setNoteState] = useState<ActionState>({ status: "idle" });
  const [preview, setPreview] = useState<ActionState<PreviewResult>>({
    status: "idle",
  });
  const [draft, setDraft] = useState<ActionState<SummaryDraft>>({
    status: "idle",
  });
  const [remaining, setRemaining] = useState(aiRemaining);
  const [pending, startTransition] = useTransition();

  const previewData = preview.status === "ok" ? preview.data : undefined;
  // 미리보기 뒤에 메모를 고치면 다시 미리보기를 해야 요약할 수 있다
  const [previewedNote, setPreviewedNote] = useState<string | null>(null);
  const canSummarize =
    aiEnabled &&
    !!previewData?.safeToSend &&
    previewedNote === note &&
    (remaining ?? 1) > 0;
  const summaryFailed = draft.status === "error";

  const saveNote = () =>
    startTransition(async () => {
      setNoteState(
        await saveNoteAction(sessionId, note, nextDue, summaryFailed),
      );
    });
  const runPreview = () =>
    startTransition(async () => {
      const r = await previewAction(sessionId, note, extraNames);
      setPreview(r);
      setPreviewedNote(r.status === "ok" ? note : null);
      setDraft({ status: "idle" });
    });
  const runSummarize = () =>
    startTransition(async () => {
      const r = await summarizeAction(sessionId, note, extraNames);
      setDraft(r);
      if (r.status === "ok" && r.data) setRemaining(r.data.remaining);
    });

  const draftData = draft.status === "ok" ? draft.data : undefined;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-note`} className="font-medium">
          {t("staff.core.counseling.note.label")}
        </label>
        <Textarea
          id={`${id}-note`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={NOTE_MAX_LENGTH}
          rows={10}
          aria-describedby={`${id}-note-hint`}
        />
        <p id={`${id}-note-hint`} className="text-xs text-muted-foreground">
          {t("staff.core.counseling.note.hint", { max: NOTE_MAX_LENGTH })} (
          {note.length}/{NOTE_MAX_LENGTH})
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label htmlFor={`${id}-due`} className="flex flex-col gap-1 text-sm">
            {t("staff.core.counseling.note.nextDue")}
            <Input
              id={`${id}-due`}
              type="date"
              min={today}
              value={nextDue}
              onChange={(e) => setNextDue(e.target.value)}
              className="w-44"
              aria-describedby={`${id}-due-hint`}
            />
          </label>
          <Button
            type="button"
            onClick={saveNote}
            disabled={pending || note.trim() === ""}
          >
            {summaryFailed
              ? t("staff.core.counseling.note.savedOnlyButton")
              : t("staff.core.common.save")}
          </Button>
        </div>
        <p id={`${id}-due-hint`} className="text-xs text-muted-foreground">
          {t("staff.core.counseling.note.nextDueHint")}
        </p>
        <ActionMessage state={noteState} />
      </div>

      <section
        aria-labelledby={`${id}-ai`}
        className="flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={`${id}-ai`} className="text-lg font-semibold">
            {t("staff.core.counseling.ai.title")}
          </h2>
          {remaining !== null && aiLimit !== null && (
            <span className="text-xs text-muted-foreground">
              {t("staff.core.counseling.ai.quota", {
                remaining,
                limit: aiLimit,
              })}
            </span>
          )}
        </div>
        {!aiEnabled && (
          <p className="text-sm text-muted-foreground">
            {t("staff.core.errors.ai_disabled")}
          </p>
        )}

        <label htmlFor={`${id}-names`} className="flex flex-col gap-1 text-sm">
          {t("staff.core.counseling.ai.extraNames")}
          <Input
            id={`${id}-names`}
            value={extraNames}
            onChange={(e) => setExtraNames(e.target.value)}
            maxLength={200}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={runPreview}
            disabled={pending || note.trim() === ""}
          >
            {t("staff.core.counseling.ai.previewButton")}
          </Button>
          <Button
            type="button"
            onClick={runSummarize}
            disabled={pending || !canSummarize}
          >
            {pending
              ? t("staff.core.counseling.ai.summarizing")
              : t("staff.core.counseling.ai.summarize")}
          </Button>
        </div>
        <ActionMessage
          state={preview.status === "error" ? preview : { status: "idle" }}
        />

        {previewData && (
          <div className="flex flex-col gap-2">
            <h3 className="font-medium">
              {t("staff.core.counseling.ai.preview")}
            </h3>
            <p
              className={
                previewData.safeToSend
                  ? "text-xs text-muted-foreground"
                  : "text-sm text-destructive"
              }
              role="status"
            >
              {preview.status === "ok" ? preview.message : null}
            </p>
            <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 text-sm whitespace-pre-wrap">
              {previewData.masked}
            </pre>
            {previewData.personCandidates.length > 0 && (
              <p className="text-sm">
                {t("staff.core.counseling.ai.people", {
                  names: previewData.personCandidates.join(", "),
                })}
              </p>
            )}
            {previewData.companyCandidates.length > 0 && (
              <p className="text-sm">
                {t("staff.core.counseling.ai.companies", {
                  names: previewData.companyCandidates.join(", "),
                })}
              </p>
            )}
          </div>
        )}

        {draft.status === "error" && (
          <p
            role="alert"
            className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
          >
            {draft.message} {t("staff.core.counseling.ai.saveNoteOnlyHint")}
          </p>
        )}

        {draftData && (
          <ActionForm
            action={saveSummaryAction}
            submitLabel={t("staff.core.counseling.ai.save")}
            pendingLabel={t("staff.core.common.saving")}
            className="rounded-lg bg-muted/50 p-3"
          >
            <div className="flex items-center gap-2">
              <h3 className="font-medium">
                {t("staff.core.counseling.ai.result")}
              </h3>
              <Badge variant="outline">
                {draftData.isExample
                  ? t("staff.core.counseling.ai.example")
                  : t("staff.core.common.aiWritten")}
              </Badge>
            </div>
            {draftData.isExample && (
              <p className="text-sm text-muted-foreground">
                {t("staff.core.counseling.ai.exampleHint")}
              </p>
            )}
            <input
              type="hidden"
              name="isExample"
              value={draftData.isExample ? "1" : ""}
            />
            <input type="hidden" name="sessionId" value={sessionId} />
            <input type="hidden" name="note" value={note} />
            <label htmlFor={`${id}-sum`} className="text-sm">
              {t("staff.core.counseling.ai.summaryLines")}
            </label>
            <Textarea
              id={`${id}-sum`}
              name="summary"
              defaultValue={draftData.summary.join("\n")}
              rows={3}
            />
            <label htmlFor={`${id}-act`} className="text-sm">
              {t("staff.core.counseling.ai.nextActions")}
            </label>
            <Textarea
              id={`${id}-act`}
              name="nextActions"
              defaultValue={draftData.nextActions.join("\n")}
              rows={3}
            />
            <div className="flex flex-wrap gap-3">
              <label
                htmlFor={`${id}-days`}
                className="flex flex-col gap-1 text-sm"
              >
                {t("staff.core.counseling.ai.followUpDays")}
                <Input
                  id={`${id}-days`}
                  name="followUpDays"
                  type="number"
                  min={1}
                  max={365}
                  defaultValue={draftData.followUpDays}
                  className="w-32"
                />
              </label>
              <label
                htmlFor={`${id}-due2`}
                className="flex flex-col gap-1 text-sm"
              >
                {t("staff.core.counseling.note.nextDue")}
                <Input
                  id={`${id}-due2`}
                  name="nextDue"
                  type="date"
                  min={today}
                  defaultValue={nextDue || draftData.suggestedNextDue}
                  className="w-44"
                />
              </label>
            </div>
          </ActionForm>
        )}
      </section>
    </div>
  );
}
