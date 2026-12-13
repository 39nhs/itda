"use client";

/**
 * 자기소개서 문항 하나 편집 (설계서: 회사·문항 유형별 저장, 문항당 최대 2,000자).
 * 새 문항은 서버가 미리 만든 id로 저장한다 (save_essay 멱등).
 */
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import {
  deleteEssayAction,
  saveEssayAction,
} from "@/app/(graduate)/(tabs)/documents/actions";
import { CheckPanel } from "@/components/documents/check-panel";
import { FormMessage } from "@/components/support/form-message";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ESSAY_LIMITS, ESSAY_QUESTION_TYPES } from "@/lib/documents";
import { questionTypeLabel } from "@/lib/documents/labels";
import { t } from "@/lib/i18n";

export interface EssayDraft {
  id: string;
  company: string;
  questionType: string;
  question: string;
  answer: string;
}

export function EssayEditor({
  essay,
  exists,
  maxChars,
  ai,
}: {
  essay: EssayDraft;
  exists: boolean;
  maxChars: number;
  ai: { limit: number; used: number; enabled: boolean };
}) {
  const router = useRouter();
  const uid = useId();
  const [draft, setDraft] = useState(essay);
  const [saved, setSaved] = useState(JSON.stringify(essay));
  const [message, setMessage] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(draft) !== saved;
  const over = draft.answer.length > maxChars;
  const f = (n: string) => `${uid}-${n}`;

  const save = () =>
    start(async () => {
      setMessage(null);
      const r = await saveEssayAction(draft);
      if (!r.ok) {
        setMessage({ tone: "error", text: r.message });
        return;
      }
      setSaved(JSON.stringify(draft));
      setMessage({ tone: "success", text: r.message ?? "" });
      if (!exists) router.refresh();
    });

  const remove = () => {
    if (!window.confirm(t("graduate.documents.essays.deleteConfirm"))) return;
    start(async () => {
      const r = await deleteEssayAction(draft.id);
      if (!r.ok) setMessage({ tone: "error", text: r.message });
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-col gap-3"
        aria-label={draft.question || t("graduate.documents.essays.newTitle")}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={f("company")}>
              {t("graduate.documents.essays.company")}
            </Label>
            <Input
              id={f("company")}
              value={draft.company}
              maxLength={ESSAY_LIMITS.company}
              placeholder={t("graduate.documents.essays.companyPlaceholder")}
              onChange={(e) => setDraft({ ...draft, company: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={f("type")}>
              {t("graduate.documents.essays.questionType")}
            </Label>
            <select
              id={f("type")}
              className={`${nativeSelectClass} h-9`}
              value={draft.questionType}
              onChange={(e) =>
                setDraft({ ...draft, questionType: e.target.value })
              }
            >
              {ESSAY_QUESTION_TYPES.map((q) => (
                <option key={q} value={q}>
                  {questionTypeLabel(q)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={f("question")}>
            {t("graduate.documents.essays.question")}
          </Label>
          <Input
            id={f("question")}
            value={draft.question}
            required
            maxLength={ESSAY_LIMITS.question}
            onChange={(e) => setDraft({ ...draft, question: e.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={f("answer")}>
            {t("graduate.documents.essays.answer")}
          </Label>
          <Textarea
            id={f("answer")}
            rows={10}
            value={draft.answer}
            aria-invalid={over}
            aria-describedby={f("count")}
            onChange={(e) => setDraft({ ...draft, answer: e.target.value })}
          />
          <span
            id={f("count")}
            className={
              over
                ? "text-xs text-destructive"
                : "text-xs text-muted-foreground"
            }
          >
            {t("graduate.documents.common.chars", {
              count: draft.answer.length.toLocaleString("ko-KR"),
              max: maxChars.toLocaleString("ko-KR"),
            })}
          </span>
        </div>
        {message ? (
          <FormMessage tone={message.tone}>{message.text}</FormMessage>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            className="h-11"
            disabled={pending || over || (!dirty && exists)}
          >
            {pending
              ? t("graduate.documents.common.saving")
              : t("graduate.documents.common.save")}
          </Button>
          {exists ? (
            <Button
              type="button"
              variant="ghost"
              className="h-11"
              onClick={remove}
              disabled={pending}
            >
              <Trash2 aria-hidden />
              {t("graduate.documents.essays.delete")}
            </Button>
          ) : null}
          {dirty ? (
            <span className="self-center text-xs text-muted-foreground">
              {t("graduate.documents.common.unsaved")}
            </span>
          ) : null}
        </div>
      </form>
      {exists ? (
        <CheckPanel
          kind="essay"
          id={draft.id}
          disabled={dirty}
          disabledReason={t("graduate.documents.check.saveFirst")}
          limit={ai.limit}
          used={ai.used}
          aiEnabled={ai.enabled}
        />
      ) : null}
    </div>
  );
}
