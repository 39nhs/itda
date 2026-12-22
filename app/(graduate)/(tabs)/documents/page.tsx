import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { Suspense } from "react";
import { FileText, MessagesSquare, NotebookPen, PenLine } from "lucide-react";
import { ReviewList } from "@/components/documents/review-list";
import { ReviewRequestForm } from "@/components/documents/review-request-form";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth";
import { JOB_CATEGORY } from "@/lib/codes";
import {
  getDocumentsOverview,
  getHolidayDates,
  listMyEssays,
  listMyResumes,
  listMyReviews,
} from "@/lib/data/documents";
import { formatKstShort } from "@/lib/datetime";
import { kstToday } from "@/lib/documents";
import { t } from "@/lib/i18n";

const title = t("graduate.documents.title");

export const metadata: Metadata = { title };

/**
 * 서류 준비 (확장 X6, 설계서 "이력서·자기소개서 관리와 첨삭").
 * 이력서 버전(최대 3개) → 자기소개서 → 상담사 첨삭 신청·회신 → 모의면접 바로 가기.
 */
export default function DocumentsPage() {
  return (
    <div className="flex flex-col gap-8">
      <SupportPageHeader title={title} intro={t("graduate.documents.intro")} />
      <Suspense fallback={<SupportSkeleton rows={4} />}>
        <DocumentsContent />
      </Suspense>
    </div>
  );
}

async function DocumentsContent() {
  await connection();
  const user = await requireRole(["graduate"], "/documents");
  let data: [
    Awaited<ReturnType<typeof getDocumentsOverview>>,
    Awaited<ReturnType<typeof listMyResumes>>,
    Awaited<ReturnType<typeof listMyEssays>>,
    Awaited<ReturnType<typeof listMyReviews>>,
    string[],
  ];
  try {
    data = await Promise.all([
      getDocumentsOverview(),
      listMyResumes(user.id),
      listMyEssays(user.id),
      listMyReviews(user.id),
      getHolidayDates(),
    ]);
  } catch {
    return (
      <SupportLoadError messageKey="graduate.documents.common.loadError" />
    );
  }
  const [overview, resumes, essays, reviews, holidays] = data;
  const canCreate = resumes.length < overview.resume_max;
  const today = kstToday();

  return (
    <>
      <SupportSection
        id="documents-resumes"
        title={t("graduate.documents.resume.listTitle", {
          count: resumes.length,
          max: overview.resume_max,
        })}
        description={t("graduate.documents.resume.listLead")}
      >
        {resumes.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("graduate.documents.resume.none")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {resumes.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/documents/resume/${r.id}`}
                  className="flex items-center justify-between gap-3 rounded-xl border p-4 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="flex items-center gap-2 font-medium">
                      <FileText
                        aria-hidden
                        className="size-4 shrink-0 text-primary"
                      />
                      <span className="truncate">{r.title}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {[
                        (r.job_tag && JOB_CATEGORY.label(r.job_tag)) ||
                          t("graduate.documents.resume.jobNone"),
                        t("graduate.documents.resume.updatedShort", {
                          at: formatKstShort(r.updated_at),
                        }),
                      ].join(" · ")}
                    </span>
                  </span>
                  {r.file_path ? (
                    <Badge variant="secondary">
                      {t("graduate.documents.resume.file.badge")}
                    </Badge>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {canCreate ? (
          <Button asChild variant="outline" className="h-11 w-fit">
            <Link href={`/documents/resume/${randomUUID()}`}>
              <PenLine aria-hidden />
              {t("graduate.documents.resume.create")}
            </Link>
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("graduate.documents.errors.resume_limit", {
              limit: overview.resume_max,
            })}
          </p>
        )}
      </SupportSection>

      <SupportSection
        id="documents-essays"
        title={t("graduate.documents.essays.title")}
        description={t("graduate.documents.essays.lead", {
          max: overview.essay_answer_max.toLocaleString("ko-KR"),
        })}
      >
        <p className="text-sm">
          {t("graduate.documents.essays.count", { count: essays.length })}
        </p>
        <Button asChild variant="outline" className="h-11 w-fit">
          <Link href="/documents/essays">
            <NotebookPen aria-hidden />
            {t("graduate.documents.essays.open")}
          </Link>
        </Button>
      </SupportSection>

      <SupportSection
        id="documents-review"
        title={t("graduate.documents.review.title")}
        description={t("graduate.documents.review.lead", {
          days: overview.review_reply_business_days,
        })}
      >
        <p className="text-sm text-muted-foreground">
          {t("graduate.documents.review.usage", {
            month: overview.review_month_count,
            monthly: overview.review_monthly_limit,
            open: overview.review_open_count,
            concurrent: overview.review_concurrent_limit,
          })}
        </p>
        <ReviewRequestForm
          newId={randomUUID()}
          today={today}
          maxDays={overview.review_due_max_days}
          docs={[
            ...resumes.map((r) => ({
              value: `resume:${r.id}`,
              label: t("graduate.documents.review.docResume", {
                title: r.title,
              }),
            })),
            ...essays
              .filter((e) => e.answer.trim() !== "")
              .map((e) => ({
                value: `essay:${e.id}`,
                label: t("graduate.documents.review.docEssay", {
                  title: e.company
                    ? `${e.company} · ${e.question}`
                    : e.question,
                }),
              })),
          ]}
          blocked={
            overview.review_open_count >= overview.review_concurrent_limit
              ? t("graduate.documents.errors.review_open_exists", {
                  limit: overview.review_concurrent_limit,
                })
              : overview.review_month_count >= overview.review_monthly_limit
                ? t("graduate.documents.errors.review_monthly_limit", {
                    limit: overview.review_monthly_limit,
                  })
                : null
          }
        />
        <ReviewList
          reviews={reviews}
          replyBusinessDays={overview.review_reply_business_days}
          holidays={holidays}
        />
      </SupportSection>

      <SupportSection
        id="documents-interview"
        title={t("graduate.documents.interview.homeTitle")}
        description={t("graduate.documents.interview.homeLead")}
      >
        <Button asChild variant="outline" className="h-11 w-fit">
          <Link href="/interview">
            <MessagesSquare aria-hidden />
            {t("graduate.documents.interview.open")}
          </Link>
        </Button>
      </SupportSection>
    </>
  );
}
