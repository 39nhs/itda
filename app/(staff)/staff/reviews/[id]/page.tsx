import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import {
  ParagraphList,
  ResumeSheet,
} from "@/components/documents/document-view";
import {
  AssignReviewForm,
  ClaimReviewButton,
  ReviewReplyForm,
} from "@/components/documents/staff-forms";
import { LoadError } from "@/components/staff-ops/load-error";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
} from "@/components/staff-ops/ui";
import { Badge } from "@/components/ui/badge";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import { JOB_CATEGORY } from "@/lib/codes";
import {
  getDocumentsStaffSettings,
  getHolidayDates,
  getReviewDetail,
  listActiveCounselors,
  type ReviewDetail,
} from "@/lib/data/documents";
import { formatKstDate } from "@/lib/datetime";
import {
  addBusinessDays,
  commentsByParagraph,
  kstToday,
  snapshotParagraphs,
} from "@/lib/documents";
import { questionTypeLabel, reviewStatusLabel } from "@/lib/documents/labels";
import { t } from "@/lib/i18n";
import { createEvidenceSignedUrl } from "@/lib/security/evidence";
import { isUuid } from "@/lib/security/validation";

const title = t("staff.documents.detail.title");

export const metadata: Metadata = { title };

/**
 * 첨삭 (확장 X6): 신청 때 사본을 문단별로 보여 주고, 문단마다 코멘트와 총평을 단다.
 * 회신하면 졸업생에게 review_replied 알림. 관리자는 맡을 상담사를 정한다.
 */
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/staff/reviews"
        className="w-fit text-sm text-primary underline-offset-4 hover:underline"
      >
        {t("staff.documents.detail.back")}
      </Link>
      <OpsPageHeader title={title} />
      <Suspense fallback={<OpsLoading />}>
        <DetailContent params={params} />
      </Suspense>
    </div>
  );
}

async function DetailContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const user = await requireRole(STAFF_ROLES, `/staff/reviews/${id}`);
  let r: ReviewDetail | null;
  let settings: Awaited<ReturnType<typeof getDocumentsStaffSettings>>;
  let holidays: string[];
  try {
    [r, settings, holidays] = await Promise.all([
      getReviewDetail(id),
      getDocumentsStaffSettings(),
      getHolidayDates(),
    ]);
  } catch (error) {
    return <LoadError error={error} />;
  }
  if (!r || !r.snapshot)
    return <OpsNotice>{t("staff.documents.errors.not_found")}</OpsNotice>;

  const s = r.snapshot;
  const paragraphs = snapshotParagraphs(s);
  const target = addBusinessDays(
    kstToday(new Date(r.created_at)),
    settings.replyBusinessDays,
    holidays,
  );
  const counselors = r.is_admin
    ? await listActiveCounselors().catch(() => [])
    : [];
  const fileUrl =
    s.kind === "resume" && s.file_path
      ? await createEvidenceSignedUrl(s.file_path)
      : null;

  return (
    <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
      <OpsSection
        id="review-info"
        title={r.graduate_name ?? t("staff.documents.common.noName")}
      >
        <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">
            {t("staff.documents.col.graduate")}
          </dt>
          <dd>
            {user.role === "counselor" ? (
              <Link
                href={`/staff/graduates/${r.graduate_id}`}
                className="text-primary underline-offset-4 hover:underline"
              >
                {r.graduate_name ?? "-"}
              </Link>
            ) : (
              (r.graduate_name ?? "-")
            )}
            <span className="block text-xs text-muted-foreground">
              {r.dept ?? "-"}
            </span>
          </dd>
          <dt className="text-muted-foreground">
            {t("staff.documents.col.doc")}
          </dt>
          <dd>
            {t(
              s.kind === "resume"
                ? "staff.documents.docType.resume"
                : "staff.documents.docType.essay",
            )}
            {" · "}
            {s.title}
          </dd>
          <dt className="text-muted-foreground">
            {t("staff.documents.col.status")}
          </dt>
          <dd>
            <Badge variant="secondary">
              {reviewStatusLabel(r.status, "staff")}
            </Badge>
          </dd>
          <dt className="text-muted-foreground">
            {t("staff.documents.col.due")}
          </dt>
          <dd>{formatKstDate(`${r.due_date}T00:00:00+09:00`)}</dd>
          <dt className="text-muted-foreground">
            {t("staff.documents.detail.target")}
          </dt>
          <dd>
            {formatKstDate(`${target}T00:00:00+09:00`)}
            <span className="block text-xs text-muted-foreground">
              {t("staff.documents.detail.targetHint", {
                days: settings.replyBusinessDays,
              })}
            </span>
          </dd>
          <dt className="text-muted-foreground">
            {t("staff.documents.detail.requestedAt")}
          </dt>
          <dd>
            <KstTime value={r.created_at} short />
          </dd>
          <dt className="text-muted-foreground">
            {t("staff.documents.col.counselor")}
          </dt>
          <dd>{r.counselor_name ?? t("staff.documents.queue.nobody")}</dd>
          {r.note ? (
            <>
              <dt className="text-muted-foreground">
                {t("staff.documents.detail.note")}
              </dt>
              <dd className="whitespace-pre-wrap">{r.note}</dd>
            </>
          ) : null}
        </dl>
        {r.can_claim && user.role === "counselor" ? (
          <ClaimReviewButton id={r.id} />
        ) : null}
        {r.is_admin && (r.status === "pending" || r.status === "assigned") ? (
          <AssignReviewForm
            id={r.id}
            current={r.counselor_id}
            counselors={counselors}
          />
        ) : null}
      </OpsSection>

      <div className="flex flex-col gap-6">
        <OpsSection
          id="review-doc"
          title={t("staff.documents.detail.docTitle")}
        >
          {s.kind === "essay" ? (
            <p className="text-sm">
              <span className="text-muted-foreground">
                {[
                  s.company || t("staff.documents.detail.noCompany"),
                  questionTypeLabel(s.question_type),
                ].join(" · ")}
              </span>
              <span className="mt-1 block font-medium">{s.question}</span>
            </p>
          ) : (
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer text-sm font-medium">
                {t("staff.documents.detail.wholeResume")}
                {s.job_tag
                  ? ` · ${JOB_CATEGORY.label(s.job_tag) ?? s.job_tag}`
                  : ""}
              </summary>
              <ResumeSheet
                className="mt-3"
                title={s.title}
                jobTag={s.job_tag}
                content={s.content}
              />
            </details>
          )}
          {fileUrl ? (
            <a
              href={fileUrl}
              className="w-fit text-sm text-primary underline-offset-4 hover:underline"
              rel="noopener noreferrer"
            >
              {t("staff.documents.detail.openFile")}
            </a>
          ) : null}
          {r.can_reply ? null : (
            <ParagraphList
              paragraphs={paragraphs}
              comments={commentsByParagraph(r.reply)}
              audience="staff"
            />
          )}
        </OpsSection>

        {r.status === "replied" && r.reply ? (
          <OpsSection
            id="review-reply"
            title={t("staff.documents.detail.replyDone")}
          >
            <p className="rounded-lg bg-muted p-3 text-sm whitespace-pre-wrap">
              {r.reply.summary}
            </p>
            <p className="text-xs text-muted-foreground">
              <KstTime value={r.replied_at} />
            </p>
          </OpsSection>
        ) : r.can_reply ? (
          <OpsSection
            id="review-reply"
            title={t("staff.documents.detail.replyTitle")}
            description={t("staff.documents.detail.replyLead")}
          >
            <ReviewReplyForm id={r.id} paragraphs={paragraphs} />
          </OpsSection>
        ) : r.status === "cancelled" ? (
          <OpsNotice>{t("staff.documents.detail.cancelled")}</OpsNotice>
        ) : (
          <OpsNotice>{t("staff.documents.detail.notMine")}</OpsNotice>
        )}
      </div>
    </div>
  );
}
