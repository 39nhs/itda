import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LoadError } from "@/components/staff-ops/load-error";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TableWrap,
} from "@/components/staff-ops/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import { PROGRAM_TYPE, SELECTION_TYPE } from "@/lib/codes";
import { StaffOpsDataError } from "@/lib/data/staff-ops";
import { getSurveyReport } from "@/lib/data/surveys";
import { formatKstDate } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/i18n";
import { isUuid } from "@/lib/security/validation";
import {
  formatCount,
  formatRate,
  formatRatio,
  type StatCell,
} from "@/lib/staff-ops/stats";
import { formatScore, type SurveyReport } from "@/lib/surveys/parse";

const title = t("staff.surveys.title");

export const metadata: Metadata = { title };

const UNDER5 = t("staff.surveys.under5");
const DASH = t("staff.surveys.dash");

/**
 * 회차 리포트 (설계서 "프로그램 만족도와 효과 평가": 신청 수, 경쟁률, 출석률, 수료율, 만족도, 3개월 안 취업 연결률).
 * 응답자 5명 미만이면 만족도를 숨기고, 비참여자 비율은 옆에 두되 프로그램 덕분이라고 단정하지 않는다.
 */
export default function Page({
  params,
}: PageProps<"/staff/surveys/[programId]">) {
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/staff/surveys"
        className="inline-flex h-10 w-fit items-center gap-1 rounded-md pr-3 text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ChevronLeft aria-hidden className="size-4" />
        {t("staff.surveys.report.back")}
      </Link>
      <Suspense fallback={<OpsLoading />}>
        <ReportContent params={params} />
      </Suspense>
    </div>
  );
}

async function ReportContent({
  params,
}: {
  params: Promise<{ programId: string }>;
}) {
  const { programId } = await params;
  await requireRole(
    STAFF_ROLES,
    `/staff/surveys/${encodeURIComponent(programId)}`,
  );
  if (!isUuid(programId)) notFound();
  let report: SurveyReport | null = null;
  let error: unknown = null;
  try {
    report = await getSurveyReport(programId);
  } catch (e) {
    if (e instanceof StaffOpsDataError && e.code === "not_found") notFound();
    error = e;
  }
  if (error || !report) return <LoadError error={error} />;
  const p = report.program;

  return (
    <>
      <OpsPageHeader
        title={p.title}
        description={`${PROGRAM_TYPE.label(p.type) ?? p.type} · ${
          SELECTION_TYPE.label(p.selectionType) ?? p.selectionType
        }${
          p.startsAt
            ? ` · ${t("staff.surveys.report.period", {
                start: formatKstDate(p.startsAt),
                end: formatKstDate(p.endsAt ?? p.startsAt),
              })}`
            : ""
        }`}
      >
        <p className="text-xs text-muted-foreground">
          <KstTime value={report.generatedAt} />
        </p>
      </OpsPageHeader>
      <SummarySection report={report} />
      <SatisfactionSection report={report} />
      <ConnectSection report={report} />
      <OutcomeSection report={report} />
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex flex-col gap-1 rounded-lg border p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-2xl font-bold tabular-nums">{value}</span>
    </li>
  );
}

function SummarySection({ report }: { report: SurveyReport }) {
  return (
    <OpsSection
      id="report-summary"
      title={t("staff.surveys.report.summary")}
      description={t("staff.surveys.report.summaryNote")}
    >
      <ul className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <Stat
          label={t("staff.surveys.report.applied")}
          value={String(report.applied)}
        />
        <Stat
          label={t("staff.surveys.report.ratio")}
          value={formatRatio(report.ratio)}
        />
        <Stat
          label={t("staff.surveys.report.seats")}
          value={formatCount(report.seats, UNDER5)}
        />
        <Stat
          label={t("staff.surveys.report.attendanceRate")}
          value={formatRate(report.attendanceRate, UNDER5)}
        />
        <Stat
          label={t("staff.surveys.report.completionRate")}
          value={formatRate(report.completionRate, UNDER5)}
        />
      </ul>
    </OpsSection>
  );
}

function SatisfactionSection({ report }: { report: SurveyReport }) {
  return (
    <OpsSection
      id="report-satisfaction"
      title={t("staff.surveys.report.satisfaction")}
    >
      <ul className="grid gap-3 sm:grid-cols-3">
        <Stat
          label={t("staff.surveys.report.respondents")}
          value={formatCount(report.respondents, UNDER5)}
        />
        <Stat
          label={t("staff.surveys.report.responseRate")}
          value={formatRate(report.responseRate, UNDER5)}
        />
        <Stat
          label={t("staff.surveys.report.avgScore")}
          value={formatScore(report.avgScore) ?? DASH}
        />
      </ul>
      {report.satisfactionHidden ? (
        <OpsNotice>{t("staff.surveys.report.hidden")}</OpsNotice>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="flex flex-col gap-2">
            <h3 className="font-medium">
              {t("staff.surveys.report.choicesTitle")}
            </h3>
            <ul className="flex flex-col gap-1 text-sm">
              {report.choices.map((c) => (
                <li key={c.code} className="flex justify-between gap-3">
                  <span>
                    {t(`graduate.surveys.choices.${c.code}` as MessageKey)}
                  </span>
                  <span className="tabular-nums">
                    {formatCount(c.count, UNDER5)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="font-medium">
              {t("staff.surveys.report.commentsTitle")}
            </h3>
            {report.comments.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("staff.surveys.report.commentsNone")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {report.comments.map((c, i) => (
                  <li key={i} className="rounded-md bg-muted px-3 py-2">
                    {c.comment}
                    {c.score !== null ? (
                      <span className="ml-2 text-xs text-muted-foreground">
                        {t("staff.surveys.report.commentScore", {
                          score: c.score,
                        })}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </OpsSection>
  );
}

function ConnectRow({
  label,
  people,
  employed,
  rate,
}: {
  label: string;
  people: StatCell;
  employed: StatCell;
  rate: StatCell;
}) {
  return (
    <TableRow>
      <TableHead scope="row" className="font-medium">
        {label}
      </TableHead>
      <TableCell className="text-right tabular-nums">
        {formatCount(people, UNDER5)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {formatCount(employed, UNDER5)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {formatRate(rate, UNDER5)}
      </TableCell>
    </TableRow>
  );
}

function ConnectSection({ report }: { report: SurveyReport }) {
  const c = report.connect;
  return (
    <OpsSection
      id="report-connect"
      title={t("staff.surveys.report.connectTitle", { months: c.months })}
      description={
        c.windowStart && c.windowEnd
          ? t("staff.surveys.report.connectWindow", {
              start: c.windowStart,
              end: c.windowEnd,
            })
          : undefined
      }
    >
      {c.complete ? null : (
        <OpsNotice>{t("staff.surveys.report.connectPending")}</OpsNotice>
      )}
      <TableWrap>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">
                {t("staff.surveys.report.group")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("staff.surveys.report.people")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("staff.surveys.report.employed")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("staff.surveys.report.rate")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <ConnectRow
              label={t("staff.surveys.report.participants")}
              people={c.participants}
              employed={c.participantsEmployed}
              rate={c.participantRate}
            />
            <ConnectRow
              label={t("staff.surveys.report.others")}
              people={c.others}
              employed={c.othersEmployed}
              rate={c.otherRate}
            />
          </TableBody>
        </Table>
      </TableWrap>
      <p className="text-xs text-muted-foreground">
        {t("staff.surveys.report.connectNote")}
      </p>
    </OpsSection>
  );
}

function OutcomeSection({ report }: { report: SurveyReport }) {
  const o = report.outcome;
  return (
    <OpsSection
      id="report-outcome"
      title={t("staff.surveys.report.outcomeTitle")}
      description={t("staff.surveys.report.outcomeNote")}
    >
      <ul className="grid gap-3 sm:grid-cols-4">
        <Stat
          label={t("staff.surveys.report.outcomeAnswered")}
          value={formatCount(o.answered, UNDER5)}
        />
        <Stat
          label={t("staff.surveys.report.outcomeDocuments")}
          value={formatRate(o.documentsRate, UNDER5)}
        />
        <Stat
          label={t("staff.surveys.report.outcomeInterview")}
          value={formatRate(o.interviewRate, UNDER5)}
        />
        <Stat
          label={t("staff.surveys.report.outcomeEmployed")}
          value={formatRate(o.employedRate, UNDER5)}
        />
      </ul>
    </OpsSection>
  );
}
