"use client";

/**
 * 상담사 첨삭 신청 (설계서: 문서를 골라 첨삭 요청, 마감일 입력. 동시에 1건, 월 3건).
 * 신청 id는 서버가 화면을 그릴 때 만든다 (두 번 눌러도 한 건 — request_review 멱등).
 */
import { useId, useState, useTransition } from "react";
import { requestReviewAction } from "@/app/(graduate)/(tabs)/documents/actions";
import { FormMessage } from "@/components/support/form-message";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { addDays, isValidDueDate, REVIEW_LIMITS } from "@/lib/documents";
import { t } from "@/lib/i18n";

export function ReviewRequestForm({
  newId,
  today,
  maxDays,
  docs,
  blocked,
}: {
  newId: string;
  today: string;
  maxDays: number;
  docs: { value: string; label: string }[];
  /** 한도에 걸렸으면 그 안내 (폼 대신 보여 줌) */
  blocked: string | null;
}) {
  const uid = useId();
  const [doc, setDoc] = useState(docs[0]?.value ?? "");
  const [due, setDue] = useState(addDays(today, 7));
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(null);
  const [pending, start] = useTransition();

  if (blocked) return <FormMessage tone="info">{blocked}</FormMessage>;
  if (docs.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {t("graduate.documents.review.noDocs")}
      </p>
    );

  const submit = () =>
    start(async () => {
      setMessage(null);
      if (!isValidDueDate(due, today, maxDays)) {
        setMessage({
          tone: "error",
          text: t("graduate.documents.errors.due_date"),
        });
        return;
      }
      const r = await requestReviewAction({
        id: newId,
        doc,
        dueDate: due,
        note,
      });
      setMessage(
        r.ok
          ? { tone: "success", text: r.message ?? "" }
          : { tone: "error", text: r.message },
      );
    });

  return (
    <form
      className="flex flex-col gap-3 rounded-xl border p-4"
      aria-label={t("graduate.documents.review.formLabel")}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${uid}-doc`}>
          {t("graduate.documents.review.doc")}
        </Label>
        <select
          id={`${uid}-doc`}
          className={`${nativeSelectClass} h-10`}
          value={doc}
          onChange={(e) => setDoc(e.target.value)}
        >
          {docs.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${uid}-due`}>
          {t("graduate.documents.review.dueDate")}
        </Label>
        <Input
          id={`${uid}-due`}
          type="date"
          value={due}
          min={today}
          max={addDays(today, maxDays)}
          required
          onChange={(e) => setDue(e.target.value)}
          aria-describedby={`${uid}-due-hint`}
        />
        <span id={`${uid}-due-hint`} className="text-xs text-muted-foreground">
          {t("graduate.documents.review.dueHint")}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${uid}-note`}>
          {t("graduate.documents.review.note")}
        </Label>
        <Textarea
          id={`${uid}-note`}
          rows={2}
          maxLength={REVIEW_LIMITS.note}
          value={note}
          placeholder={t("graduate.documents.review.notePlaceholder")}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      {message ? (
        <FormMessage tone={message.tone}>{message.text}</FormMessage>
      ) : null}
      <Button type="submit" className="h-11 w-fit" disabled={pending}>
        {pending
          ? t("graduate.documents.common.working")
          : t("graduate.documents.review.submit")}
      </Button>
    </form>
  );
}
