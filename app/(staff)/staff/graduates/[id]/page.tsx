import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CheerMessageSection } from "@/components/community/cheer-section";
import { Badge } from "@/components/ui/badge";
import {
  KstTime,
  LoadingNotice,
  Notice,
  PageHeader,
  ReasonTags,
  RiskBadge,
  Section,
} from "@/components/staff-core/ui";
import {
  APPLICATION_STATUS,
  APPROVAL_STATUS,
  CHECKIN_STAGE,
  CHECKIN_STATUS,
  CONTACT_CHANNEL,
  CONTACT_RESULT,
  COUNSELING_CHANNEL,
  COUNSELING_KIND,
  COUNSELING_STATUS,
  CRISIS_SOURCE,
  DEGREE,
  GRADUATE_STATUS,
  JOB_CATEGORY,
} from "@/lib/codes";
import { formatKstDate, formatKstShort } from "@/lib/datetime";
import { loadGraduateDetail, type GraduateDetail } from "@/lib/data/staff-core";
import { t } from "@/lib/i18n";
import { buildTimeline, type TimelineEntry } from "@/lib/staff-core/timeline";
import { isUuid } from "@/lib/security/validation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
  ContactReveal,
  CrisisContactForm,
  EmploymentActions,
  NewCounselingForm,
  QuickContactForm,
  SensitivePanel,
} from "./client";

const title = t("staff.pages.graduateDetail.title");

export const metadata: Metadata = { title };

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-6">
      <Suspense
        fallback={
          <>
            <PageHeader title={title} />
            <LoadingNotice />
          </>
        }
      >
        <GraduateContent params={params} />
      </Suspense>
    </section>
  );
}

async function GraduateContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  const { id } = await params;
  if (!isSupabaseConfigured()) {
    return (
      <>
        <PageHeader title={title} />
        <Notice>{t("staff.core.common.notConfigured")}</Notice>
      </>
    );
  }
  let data: GraduateDetail | null = null;
  try {
    data = isUuid(id) ? await loadGraduateDetail(id) : null;
  } catch (e) {
    unstable_rethrow(e);
    return (
      <>
        <PageHeader title={title} />
        <Notice tone="error">{t("staff.core.common.loadFailed")}</Notice>
      </>
    );
  }
  if (!data) {
    return (
      <>
        <PageHeader title={title} />
        <Notice>{t("staff.core.graduate.notFound")}</Notice>
        <BackLink />
      </>
    );
  }

  const p = data.profile;
  const canAct = p.isAssigned;
  const openCrisis = data.crisis.filter((c) => c.open);

  return (
    <>
      <PageHeader
        title={`${p.name ?? t("staff.core.dashboard.table.noName")} · ${title}`}
        actions={<BackLink />}
      />

      {data.crisis.length > 0 && (
        <Section
          id="crisis"
          title={t("staff.core.graduate.crisis.title")}
          description={t("staff.core.graduate.crisis.protocol")}
          className={
            openCrisis.length > 0
              ? "bg-red-50 ring-red-300 dark:bg-red-950/30 dark:ring-red-800"
              : undefined
          }
        >
          <ul className="flex flex-col gap-3">
            {data.crisis.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-2 rounded-lg bg-background p-3 ring-1 ring-foreground/10"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={c.open ? "destructive" : "secondary"}>
                    {t(
                      c.open
                        ? "staff.core.graduate.crisis.open"
                        : "staff.core.graduate.crisis.closed",
                    )}
                  </Badge>
                  {c.sources.map((s) => (
                    <Badge key={s} variant="outline">
                      {CRISIS_SOURCE.label(s) ?? s}
                    </Badge>
                  ))}
                  <KstTime
                    value={c.createdAt}
                    format={formatKstShort}
                    className="text-xs text-muted-foreground"
                  />
                  {c.open && c.dueAt && (
                    <span className="text-sm font-medium">
                      {t("staff.core.dashboard.crisis.due", {
                        at: formatKstShort(c.dueAt),
                      })}
                    </span>
                  )}
                </div>
                {c.excerpt && (
                  <blockquote className="border-l-2 border-red-300 pl-2 text-sm">
                    <span className="sr-only">
                      {t("staff.core.dashboard.crisis.excerpt")}:{" "}
                    </span>
                    {c.excerpt}
                  </blockquote>
                )}
                {c.contactResult && c.contactedAt && (
                  <p className="text-sm">
                    {t("staff.core.graduate.crisis.result", {
                      result:
                        CONTACT_RESULT.label(c.contactResult) ??
                        c.contactResult,
                      at: formatKstShort(c.contactedAt),
                    })}
                  </p>
                )}
                {c.open && canAct && <CrisisContactForm signalId={c.id} />}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <div className="grid gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <Section
            id="profile-title"
            title={t("staff.core.graduate.profile.title")}
          >
            <div className="flex flex-wrap gap-2">
              {p.contactCheck && (
                <Badge variant="destructive">
                  {t("staff.core.dashboard.table.contactCheck")}
                </Badge>
              )}
            </div>
            <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted-foreground">
                {t("staff.core.graduate.profile.studentNo")}
              </dt>
              <dd>{p.studentNo}</dd>
              <dt className="text-muted-foreground">
                {t("staff.core.graduate.profile.dept")}
              </dt>
              <dd>{p.dept ?? "-"}</dd>
              <dt className="text-muted-foreground">
                {t("staff.core.graduate.profile.degree")}
              </dt>
              <dd>{(p.degree && DEGREE.label(p.degree)) ?? "-"}</dd>
              <dt className="text-muted-foreground">
                {t("staff.core.graduate.profile.gradDate")}
              </dt>
              <dd>{p.gradDate ?? "-"}</dd>
              <dt className="text-muted-foreground">
                {t("staff.core.graduate.profile.status")}
              </dt>
              <dd>{GRADUATE_STATUS.label(p.status) ?? p.status}</dd>
              {p.approvalStatus !== "approved" && (
                <>
                  <dt className="text-muted-foreground">
                    {t("staff.core.graduate.profile.approval")}
                  </dt>
                  <dd>
                    {APPROVAL_STATUS.label(p.approvalStatus) ??
                      p.approvalStatus}
                  </dd>
                </>
              )}
              {data.latestCheckin && (
                <>
                  <dt className="text-muted-foreground">
                    {t("staff.core.graduate.profile.lastCheckin")}
                  </dt>
                  <dd>
                    <KstTime
                      value={data.latestCheckin.createdAt}
                      format={formatKstDate}
                    />
                  </dd>
                  <dt className="text-muted-foreground">
                    {t("staff.core.graduate.profile.desiredJobs")}
                  </dt>
                  <dd>
                    {data.latestCheckin.desiredJobs.length > 0
                      ? data.latestCheckin.desiredJobs
                          .map((j) => JOB_CATEGORY.label(j) ?? j)
                          .join(", ")
                      : "-"}
                  </dd>
                  <dt className="text-muted-foreground">
                    {t("staff.core.graduate.profile.stage")}
                  </dt>
                  <dd>
                    {(data.latestCheckin.stage &&
                      CHECKIN_STAGE.label(data.latestCheckin.stage)) ??
                      "-"}
                  </dd>
                </>
              )}
            </dl>
            <ContactReveal
              graduateId={p.id}
              maskedPhone={p.maskedPhone}
              maskedEmail={p.maskedEmail}
            />
          </Section>

          <Section id="risk-title" title={t("staff.core.risk.reasonsTitle")}>
            {data.risk ? (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <RiskBadge level={data.risk.level} />
                  {data.risk.score !== null && (
                    <span className="text-sm">
                      {t("staff.core.risk.score", { score: data.risk.score })}
                    </span>
                  )}
                  {data.risk.computedAt && (
                    <span className="text-xs text-muted-foreground">
                      {t("staff.core.risk.computedAt", {
                        at: formatKstShort(data.risk.computedAt),
                      })}
                    </span>
                  )}
                </div>
                <ReasonTags reasons={data.risk.reasons} />
              </div>
            ) : (
              <RiskBadge level={null} />
            )}
          </Section>

          {canAct && (
            <Section
              id="sensitive-title"
              title={t("staff.core.graduate.sensitive.title")}
            >
              <SensitivePanel graduateId={p.id} />
            </Section>
          )}

          {canAct && (
            <Section
              id="contact-title"
              title={t("staff.core.graduate.contact.title")}
            >
              <QuickContactForm graduateId={p.id} />
            </Section>
          )}
          {canAct && <CheerMessageSection graduateId={p.id} />}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {(data.pendingEmployments.length > 0 || canAct) && (
            <Section
              id="employment-title"
              title={t("staff.core.graduate.employment.title")}
            >
              {data.pendingEmployments.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("staff.core.graduate.employment.empty")}
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {data.pendingEmployments.map((e) => (
                    <li
                      key={e.id}
                      className="flex flex-col gap-2 rounded-lg p-3 ring-1 ring-foreground/10"
                    >
                      <p className="font-medium">
                        {t("staff.core.graduate.employment.item", {
                          company: e.company,
                          job: e.jobTitle ?? "-",
                        })}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {e.startDate
                          ? t("staff.core.graduate.employment.startDate", {
                              date: e.startDate,
                            })
                          : null}
                        {e.hasProof
                          ? ` · ${t("staff.core.graduate.employment.proof")}`
                          : ""}
                      </p>
                      {canAct && <EmploymentActions employmentId={e.id} />}
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}

          <Section
            id="counseling-title"
            title={t("staff.core.graduate.counseling.title")}
          >
            {data.sessions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("staff.core.graduate.counseling.empty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.sessions.slice(0, 10).map((s) => (
                  <li
                    key={s.id}
                    className="flex flex-wrap items-center gap-2 text-sm"
                  >
                    <Link
                      href={`/staff/counseling/${s.id}`}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {s.scheduledAt ? formatKstShort(s.scheduledAt) : "-"}
                    </Link>
                    <Badge variant="secondary">
                      {COUNSELING_STATUS.label(s.status) ?? s.status}
                    </Badge>
                    {s.approvalPending && (
                      <Badge variant="outline">
                        {t("staff.core.counseling.info.approvalPending")}
                      </Badge>
                    )}
                    {s.channel && (
                      <span>{COUNSELING_CHANNEL.label(s.channel)}</span>
                    )}
                    {s.kind && (
                      <span className="text-muted-foreground">
                        {COUNSELING_KIND.label(s.kind)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canAct && <NewCounselingForm graduateId={p.id} />}
          </Section>

          <Section
            id="timeline-title"
            title={t("staff.core.graduate.timeline.title")}
          >
            <Timeline entries={buildTimeline(data.timeline)} />
          </Section>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("staff.core.common.kst")}
      </p>
    </>
  );
}

function BackLink() {
  return (
    <Link
      href="/staff/dashboard"
      className="text-sm text-primary underline underline-offset-4"
    >
      {t("staff.core.common.backToDashboard")}
    </Link>
  );
}

function entryText(e: TimelineEntry): string {
  switch (e.kind) {
    case "checkin":
      return t("staff.core.graduate.timeline.checkin", {
        status: CHECKIN_STATUS.label(e.status) ?? e.status,
      });
    case "contact":
      return t("staff.core.graduate.timeline.contact", {
        channel: CONTACT_CHANNEL.label(e.channel) ?? e.channel,
        result: CONTACT_RESULT.label(e.result) ?? e.result,
      });
    case "counseling":
      return t("staff.core.graduate.timeline.counseling", {
        status: COUNSELING_STATUS.label(e.status) ?? e.status,
      });
    case "application":
      return t("staff.core.graduate.timeline.application", {
        program: e.programTitle || "-",
        status: APPLICATION_STATUS.label(e.status) ?? e.status,
      });
    case "participation":
      return t("staff.core.graduate.timeline.participation", {
        program: e.programTitle || "-",
        status: APPLICATION_STATUS.label(e.status) ?? e.status,
      });
    case "employment": {
      const key = {
        reported: "staff.core.graduate.timeline.employmentReported",
        verified: "staff.core.graduate.timeline.employmentVerified",
        rejected: "staff.core.graduate.timeline.employmentRejected",
        ended: "staff.core.graduate.timeline.employmentEnded",
      } as const;
      return t(key[e.event], { company: e.company });
    }
    case "crisis":
      return t("staff.core.graduate.timeline.crisis", {
        sources: e.sources.map((s) => CRISIS_SOURCE.label(s) ?? s).join(", "),
      });
  }
}

function Timeline({ entries }: { entries: TimelineEntry[] }) {
  if (entries.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("staff.core.graduate.timeline.empty")}
      </p>
    );
  }
  return (
    <ol className="flex flex-col gap-3 border-l pl-4">
      {entries.map((e) => (
        <li key={e.key} className="relative flex flex-col gap-0.5 text-sm">
          <span
            aria-hidden
            className="absolute top-1.5 -left-[1.3rem] size-2 rounded-full bg-primary"
          />
          <KstTime
            value={e.at}
            format={formatKstShort}
            className="text-xs text-muted-foreground"
          />
          <span
            className={
              e.kind === "crisis" ? "font-medium text-destructive" : undefined
            }
          >
            {entryText(e)}
          </span>
          {e.kind === "counseling" && (
            <Link
              href={`/staff/counseling/${e.sessionId}`}
              className="text-xs text-primary underline underline-offset-4"
            >
              {t("staff.core.graduate.timeline.counselingOpen")}
            </Link>
          )}
        </li>
      ))}
    </ol>
  );
}
