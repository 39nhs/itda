import type { Metadata } from "next";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { LoadError } from "@/components/staff-ops/load-error";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TableWrap,
  nativeSelectClass,
} from "@/components/staff-ops/ui";
import { requireRole, REPORT_ROLES } from "@/lib/auth";
import { GRADUATE_STATUS, ITEM_REGION } from "@/lib/codes";
import {
  getReportsPageData,
  type ReportsPageData,
} from "@/lib/data/dept-reports";
import { t } from "@/lib/i18n";
import {
  casesText,
  cellText,
  changeText,
  formatMonth,
  GRADUATE_STATUSES,
  rateText,
  type DeptReport,
  type RecommendationRequest,
} from "@/lib/reports/dept-report";
import { resolveStatsRange } from "@/lib/staff-ops/stats";
import {
  EmploymentExportForm,
  ProfessorForm,
  RecommendForm,
  RegenerateForm,
  ReviewForm,
} from "./forms";

const title = t("staff.reports.title");

export const metadata: Metadata = { title };

export default function Page({ searchParams }: PageProps<"/staff/reports">) {
  return (
    <div className="flex flex-col gap-8">
      <OpsPageHeader
        title={title}
        description={t("staff.reports.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <ReportsContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

async function ReportsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole(REPORT_ROLES, "/staff/reports");
  const sp = await searchParams;

  let data: ReportsPageData | null = null;
  let loadError: unknown = null;
  try {
    data = await getReportsPageData(user, {
      dept: one(sp.dept),
      month: one(sp.month),
    });
  } catch (error) {
    loadError = error;
  }
  if (loadError || !data) return <LoadError error={loadError} />;

  const range = resolveStatsRange(undefined, undefined);

  return (
    <>
      <ReportSection data={data} />

      <OpsSection
        id="recommend"
        title={t("staff.reports.recommend.title")}
        description={t("staff.reports.recommend.description")}
      >
        {!data.isAdmin && data.depts.length > 0 ? (
          <RecommendForm depts={data.depts} defaultDept={data.dept} />
        ) : null}
        <RecommendationList
          rows={data.recommendations}
          isAdmin={data.isAdmin}
        />
      </OpsSection>

      {data.isAdmin ? (
        <>
          <OpsSection
            id="regenerate"
            title={t("staff.reports.regenerate.title")}
            description={t("staff.reports.regenerate.description")}
          >
            <RegenerateForm />
          </OpsSection>
          <OpsSection
            id="professors"
            title={t("staff.reports.professors.title")}
            description={t("staff.reports.professors.description")}
          >
            <ProfessorList rows={data.professors} />
            <ProfessorForm />
          </OpsSection>
          <OpsSection
            id="employment-export"
            title={t("staff.reports.employmentExport.title")}
            description={t("staff.reports.employmentExport.description")}
          >
            <EmploymentExportForm
              fromDate={range.fromDate}
              toDate={range.toDate}
            />
          </OpsSection>
        </>
      ) : null}
    </>
  );
}

// ─────────────── 리포트 ───────────────

function ReportSection({ data }: { data: ReportsPageData }) {
  if (data.depts.length === 0) {
    return (
      <OpsNotice>
        {data.isAdmin
          ? t("staff.reports.noReports")
          : t("staff.reports.noDepts")}
      </OpsNotice>
    );
  }
  const months = data.dept ? (data.monthsByDept[data.dept] ?? []) : [];
  return (
    <div className="flex flex-col gap-6">
      <form
        method="get"
        className="flex flex-wrap items-end gap-3"
        aria-label={t("staff.reports.filter.label")}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="report-dept">{t("staff.reports.filter.dept")}</Label>
          <select
            id="report-dept"
            name="dept"
            defaultValue={data.dept ?? undefined}
            className={nativeSelectClass}
          >
            {data.depts.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="report-month">
            {t("staff.reports.filter.month")}
          </Label>
          <select
            id="report-month"
            name="month"
            defaultValue={data.month ?? undefined}
            className={nativeSelectClass}
          >
            {months.length === 0 && data.month ? (
              <option value={data.month}>{formatMonth(data.month)}</option>
            ) : null}
            {months.map((m) => (
              <option key={m} value={m}>
                {formatMonth(m)}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline">
          {t("staff.reports.filter.apply")}
        </Button>
      </form>

      {!data.report ? (
        <OpsNotice>
          {data.dept && data.month
            ? t("staff.reports.noReport", {
                dept: data.dept,
                month: formatMonth(data.month),
              })
            : t("staff.reports.noReports")}
        </OpsNotice>
      ) : (
        <ReportView report={data.report} />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function ReportView({ report }: { report: DeptReport }) {
  const s = report.summary;
  return (
    <article aria-labelledby="report-heading" className="flex flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h2 id="report-heading" className="text-xl font-semibold">
          {t("staff.reports.heading", {
            dept: report.dept,
            month: formatMonth(report.month),
          })}
        </h2>
        <p className="text-xs text-muted-foreground">
          {t("staff.reports.generatedAt")}:{" "}
          <KstTime value={report.generated_at} />
        </p>
        <p className="text-xs text-muted-foreground">
          {t("staff.reports.maskNote")}
        </p>
      </div>

      <OpsSection id="report-summary" title={t("staff.reports.summary.title")}>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label={t("staff.reports.summary.notEmployed")}
            value={cellText(s.not_employed)}
          />
          <Stat
            label={t("staff.reports.summary.change")}
            value={changeText(s.not_employed_change)}
          />
          <Stat
            label={t("staff.reports.summary.checkinRate")}
            value={rateText(s.checkin_rate)}
          />
          <Stat
            label={t("staff.reports.summary.graduates")}
            value={cellText(s.graduates)}
          />
        </dl>
      </OpsSection>

      <OpsSection
        id="report-status"
        title={t("staff.reports.status.title")}
        description={t("staff.reports.status.description")}
      >
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("staff.reports.status.status")}</TableHead>
                <TableHead className="text-right">
                  {t("staff.reports.status.count")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {GRADUATE_STATUSES.map((code) => (
                <TableRow key={code}>
                  <TableCell>{GRADUATE_STATUS.labels[code]}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {cellText(report.status_distribution[code] ?? 0)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      </OpsSection>

      <OpsSection
        id="report-programs"
        title={t("staff.reports.programs.title")}
      >
        <dl className="grid gap-3 sm:grid-cols-3">
          <Stat
            label={t("staff.reports.programs.applied")}
            value={cellText(report.programs.applied)}
          />
          <Stat
            label={t("staff.reports.programs.selected")}
            value={cellText(report.programs.selected)}
          />
          <Stat
            label={t("staff.reports.programs.completed")}
            value={cellText(report.programs.completed)}
          />
        </dl>
        <h3 className="text-base font-medium">
          {t("staff.reports.programs.top")}
        </h3>
        {report.programs.top.length === 0 ? (
          <OpsNotice>{t("staff.reports.programs.topEmpty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("staff.reports.programs.program")}</TableHead>
                  <TableHead className="text-right">
                    {t("staff.reports.programs.applicants")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.programs.top.map((p) => (
                  <TableRow key={p.program_id}>
                    <TableCell>{p.title}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {cellText(p.applicants)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>

      {report.counseling ? (
        <OpsSection
          id="report-counseling"
          title={t("staff.reports.counseling.title")}
          description={t("staff.reports.counseling.description")}
        >
          <dl className="grid gap-3 sm:grid-cols-3">
            <Stat
              label={t("staff.reports.counseling.sessions")}
              value={casesText(report.counseling.sessions)}
            />
            <Stat
              label={t("staff.reports.counseling.counseled")}
              value={cellText(report.counseling.counseled)}
            />
            <Stat
              label={t("staff.reports.counseling.applyRate")}
              value={rateText(report.counseling.apply_rate_30d)}
            />
          </dl>
        </OpsSection>
      ) : null}

      <OpsSection
        id="report-employment"
        title={t("staff.reports.employment.title")}
      >
        <dl className="grid gap-3 sm:grid-cols-2">
          <Stat
            label={t("staff.reports.employment.confirmed")}
            value={casesText(report.employment.confirmed)}
          />
          <Stat
            label={t("staff.reports.employment.retention")}
            value={
              report.employment.retention_available
                ? rateText(report.employment.retention_6m)
                : t("staff.reports.employment.retentionUnavailable")
            }
          />
        </dl>
      </OpsSection>
    </article>
  );
}

// ─────────────── 추천 요청 ───────────────

function statusVariant(status: string) {
  if (status === "approved") return "default" as const;
  if (status === "rejected") return "outline" as const;
  return "secondary" as const;
}

function RecommendationList({
  rows,
  isAdmin,
}: {
  rows: RecommendationRequest[];
  isAdmin: boolean;
}) {
  const r = "staff.reports.recommend" as const;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-base font-medium">{t(`${r}.listTitle`)}</h3>
      {rows.length === 0 ? (
        <OpsNotice>{t(`${r}.empty`)}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t(`${r}.dept`)}</TableHead>
                <TableHead>{t(`${r}.company`)}</TableHead>
                <TableHead>{t(`${r}.jobTitle`)}</TableHead>
                <TableHead>{t(`${r}.region`)}</TableHead>
                <TableHead>{t(`${r}.deadline`)}</TableHead>
                <TableHead>{t(`${r}.note`)}</TableHead>
                <TableHead>{t(`${r}.requestedAt`)}</TableHead>
                <TableHead>{t(`${r}.statusLabel`)}</TableHead>
                {isAdmin ? <TableHead /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} className="align-top">
                  <TableCell>{row.dept}</TableCell>
                  <TableCell>{row.company}</TableCell>
                  <TableCell className="max-w-56 whitespace-normal">
                    {row.source_url ? (
                      <a
                        href={row.source_url}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="underline underline-offset-2"
                      >
                        {row.title}
                      </a>
                    ) : (
                      row.title
                    )}
                    {row.tags.length > 0 ? (
                      <span className="block text-xs text-muted-foreground">
                        {row.tags.join(", ")}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {(row.region && ITEM_REGION.label(row.region)) ??
                      t("staff.reports.dash")}
                  </TableCell>
                  <TableCell>
                    <KstTime value={row.deadline} short />
                  </TableCell>
                  <TableCell className="max-w-64 text-sm whitespace-normal">
                    {row.note ?? t("staff.reports.dash")}
                  </TableCell>
                  <TableCell>
                    <KstTime value={row.created_at} short />
                  </TableCell>
                  <TableCell className="max-w-48 whitespace-normal">
                    <Badge variant={statusVariant(row.status)}>
                      {t(`${r}.statuses.${row.status}`)}
                    </Badge>
                    {row.review_reason ? (
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {t(`${r}.reviewReason`)}: {row.review_reason}
                      </span>
                    ) : null}
                  </TableCell>
                  {isAdmin ? (
                    <TableCell className="min-w-64">
                      {row.status === "pending" ? (
                        <ReviewForm id={row.id} />
                      ) : null}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </div>
  );
}

// ─────────────── 교수 계정 (관리자) ───────────────

function ProfessorList({ rows }: { rows: ReportsPageData["professors"] }) {
  const p = "staff.reports.professors" as const;
  if (rows.length === 0) return <OpsNotice>{t(`${p}.empty`)}</OpsNotice>;
  return (
    <TableWrap>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t(`${p}.name`)}</TableHead>
            <TableHead>{t(`${p}.email`)}</TableHead>
            <TableHead>{t(`${p}.depts`)}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.user_id}>
              <TableCell>
                {row.name ?? t("staff.reports.dash")}
                {!row.is_active ? (
                  <Badge variant="outline" className="ml-2">
                    {t(`${p}.inactive`)}
                  </Badge>
                ) : null}
              </TableCell>
              <TableCell>{row.email ?? t("staff.reports.dash")}</TableCell>
              <TableCell className="whitespace-normal">
                {row.depts.length > 0
                  ? row.depts.join(", ")
                  : t("staff.reports.dash")}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableWrap>
  );
}
