import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { PartnerLoadError, PostingStatusBadge } from "@/components/partners/ui";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
} from "@/components/staff-ops/ui";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import {
  isResultOverdue,
  ratioText,
  type PartnerOverview,
  type PostingSummary,
} from "@/lib/partners";
import { getPartnerOverview } from "@/lib/partners/data";

const title = t("partner.dashboard.title");

export const metadata: Metadata = { title };

/** 기업 대시보드 (설계서 파트너 포털 2단계 "지원자 수와 경쟁률을 실시간으로 확인") */
export default function PartnerDashboardPage() {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("partner.dashboard.description")}
      >
        <Link
          href="/partner/postings"
          className="inline-flex h-9 items-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t("partner.dashboard.newPosting")}
        </Link>
      </OpsPageHeader>
      <Suspense fallback={<OpsLoading />}>
        <DashboardContent />
      </Suspense>
    </div>
  );
}

async function DashboardContent() {
  await connection();
  let data: PartnerOverview;
  try {
    data = await getPartnerOverview();
  } catch (error) {
    return <PartnerLoadError error={error} />;
  }
  const now = new Date();
  const { partner, postings } = data;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{partner.name}</span> ·{" "}
        {t("partner.dashboard.agreement", {
          start: formatKstDate(`${partner.agreement_starts_on}T00:00:00+09:00`),
          end: formatKstDate(`${partner.agreement_ends_on}T00:00:00+09:00`),
        })}
      </p>
      {!partner.agreement_active ? (
        <OpsNotice tone="error">
          {t("partner.dashboard.agreementInactive")}
        </OpsNotice>
      ) : null}
      {postings.length === 0 ? (
        <OpsNotice>{t("partner.dashboard.empty")}</OpsNotice>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {postings.map((p) => (
            <li key={p.id}>
              <PostingCard posting={p} now={now} />
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {t("partner.dashboard.consentNote")}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("partner.common.timezone")}
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function PostingCard({
  posting: p,
  now,
}: {
  posting: PostingSummary;
  now: Date;
}) {
  const prog = p.program;
  const stats = p.stats;
  const overdue = isResultOverdue(p, now);
  const opened = prog
    ? new Date(prog.apply_opens_at).getTime() <= now.getTime()
    : false;
  return (
    <article
      aria-labelledby={`posting-${p.id}`}
      className="flex h-full flex-col gap-3 rounded-lg border p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 id={`posting-${p.id}`} className="font-semibold">
            {p.job_title}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t(`partner.employmentType.${p.employment_type}`)} ·{" "}
            {t(`partner.selectionMethod.${p.selection_method}`)}
          </p>
        </div>
        <PostingStatusBadge status={p.status} />
      </header>

      {p.status === "changes_requested" && p.review_reason ? (
        <p className="rounded-md bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {t("partner.dashboard.reviewReason", { reason: p.review_reason })}
        </p>
      ) : null}

      {prog && stats ? (
        <>
          <p className="text-sm">
            {!opened ? (
              <>
                {t("partner.dashboard.beforeOpen", { at: "" })}
                <KstTime value={prog.apply_opens_at} short />
              </>
            ) : !prog.closed ? (
              <>
                {t("partner.dashboard.open", { at: "" })}
                <KstTime value={prog.apply_closes_at} short />
              </>
            ) : (
              t("partner.dashboard.closed")
            )}
          </p>
          <dl className="grid grid-cols-4 gap-2">
            <Stat
              label={t("partner.dashboard.applied")}
              value={t("partner.common.people", { count: stats.applied })}
            />
            <Stat
              label={t("partner.dashboard.capacity")}
              value={t("partner.common.people", { count: stats.capacity })}
            />
            <Stat
              label={t("partner.dashboard.ratio")}
              value={t("partner.common.ratio", {
                ratio: ratioText(stats.ratio),
              })}
            />
            <Stat
              label={t("partner.dashboard.consented")}
              value={t("partner.common.people", { count: stats.consented })}
            />
          </dl>
          {prog.closed ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {stats.doc_pending > 0 ? (
                <li>
                  {t("partner.dashboard.next.doc_pending", {
                    count: stats.doc_pending,
                  })}
                </li>
              ) : null}
              {stats.results_missing > 0 ? (
                <li>
                  {t("partner.dashboard.next.results_missing", {
                    count: stats.results_missing,
                  })}
                </li>
              ) : null}
              <li className="text-muted-foreground">
                {t("partner.dashboard.resultDue", { at: "" })}
                <KstTime value={prog.result_due_at} short />
              </li>
            </ul>
          ) : null}
          {overdue ? (
            <OpsNotice tone="error">
              {t("partner.dashboard.overdue", { count: stats.results_missing })}
            </OpsNotice>
          ) : null}
          <div className="mt-auto flex flex-wrap gap-3 text-sm">
            <Link
              href={`/partner/applicants?posting=${p.id}`}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {t("partner.dashboard.viewApplicants")}
            </Link>
            {p.selection_method === "documents_interview" ? (
              <Link
                href={`/partner/interviews?posting=${p.id}`}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                {t("partner.dashboard.viewInterviews")}
              </Link>
            ) : null}
          </div>
        </>
      ) : p.status === "pending" || p.status === "changes_requested" ? (
        <div className="mt-auto text-sm">
          <Link
            href={`/partner/postings?edit=${p.id}`}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("partner.dashboard.edit")}
          </Link>
        </div>
      ) : null}
    </article>
  );
}
