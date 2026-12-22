"use client";

/**
 * 내 첨삭 신청 목록과 회신 보기 (문단별 코멘트·총평). 대기·배정 상태는 취소할 수 있다.
 */
import { useState, useTransition } from "react";
import { cancelReviewAction } from "@/app/(graduate)/(tabs)/documents/actions";
import { ParagraphList } from "@/components/documents/document-view";
import { FormMessage } from "@/components/support/form-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ReviewRow } from "@/lib/data/documents";
import {
  addBusinessDays,
  commentsByParagraph,
  kstToday,
  snapshotParagraphs,
} from "@/lib/documents";
import { reviewStatusLabel } from "@/lib/documents/labels";
import { formatKstDate, formatKstShort } from "@/lib/datetime";
import { t } from "@/lib/i18n";

export function ReviewList({
  reviews,
  replyBusinessDays,
  holidays,
}: {
  reviews: ReviewRow[];
  replyBusinessDays: number;
  holidays: readonly string[];
}) {
  if (reviews.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {t("graduate.documents.review.none")}
      </p>
    );
  return (
    <ul
      className="flex flex-col gap-3"
      aria-label={t("graduate.documents.review.listLabel")}
    >
      {reviews.map((r) => (
        <li key={r.id}>
          <ReviewItem
            review={r}
            replyBusinessDays={replyBusinessDays}
            holidays={holidays}
          />
        </li>
      ))}
    </ul>
  );
}

function ReviewItem({
  review: r,
  replyBusinessDays,
  holidays,
}: {
  review: ReviewRow;
  replyBusinessDays: number;
  holidays: readonly string[];
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const open = r.status === "pending" || r.status === "assigned";
  const requestedDay = kstToday(new Date(r.created_at));
  const target = addBusinessDays(requestedDay, replyBusinessDays, holidays);
  const paragraphs = r.snapshot ? snapshotParagraphs(r.snapshot) : [];

  const cancel = () => {
    if (!window.confirm(t("graduate.documents.review.cancelConfirm"))) return;
    start(async () => {
      const res = await cancelReviewAction(r.id);
      if (!res.ok) setError(res.message);
    });
  };

  return (
    <article className="flex flex-col gap-2 rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={r.status === "replied" ? "default" : "secondary"}>
          {reviewStatusLabel(r.status)}
        </Badge>
        <span className="text-sm font-medium">
          {r.doc_type === "resume"
            ? t("graduate.documents.review.docResume", {
                title: r.snapshot?.title ?? "-",
              })
            : t("graduate.documents.review.docEssay", {
                title: r.snapshot?.title ?? "-",
              })}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("graduate.documents.review.dates", {
          requested: formatKstShort(r.created_at),
          due: formatKstDate(`${r.due_date}T00:00:00+09:00`),
          target: formatKstDate(`${target}T00:00:00+09:00`),
        })}
      </p>
      {open ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-fit"
          onClick={cancel}
          disabled={pending}
        >
          {t("graduate.documents.review.cancel")}
        </Button>
      ) : null}
      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      {r.status === "replied" && r.reply ? (
        <details className="group flex flex-col gap-3">
          <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold text-primary">
            {t("graduate.documents.review.showReply")}
          </summary>
          <div className="mt-2 flex flex-col gap-3">
            <div className="rounded-lg bg-muted p-3">
              <h3 className="text-sm font-semibold">
                {t("graduate.documents.review.summary")}
              </h3>
              <p className="mt-1 text-sm whitespace-pre-wrap">
                {r.reply.summary}
              </p>
              {r.replied_at ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("graduate.documents.review.repliedAt", {
                    at: formatKstShort(r.replied_at),
                  })}
                </p>
              ) : null}
            </div>
            <ParagraphList
              paragraphs={paragraphs}
              comments={commentsByParagraph(r.reply)}
            />
          </div>
        </details>
      ) : null}
    </article>
  );
}
