import type { Metadata } from "next";
import { Suspense } from "react";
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
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TableWrap,
  nativeSelectClass,
} from "@/components/staff-ops/ui";
import { requireRole } from "@/lib/auth";
import { formatKstDateTime } from "@/lib/datetime";
import { getInstitution } from "@/lib/data/institution";
import { getOutcomePeriodData } from "@/lib/data/outcome-report";
import { t } from "@/lib/i18n";
import { sortByDepartments, type Institution } from "@/lib/institution";
import {
  PROGRAM_REPORT_LIMIT,
  barWidth,
  buildMetricRows,
  delta,
  formatDelta,
  formatMetric,
  meetsTarget,
  periodLabel,
  periodOptions,
  previousPeriod,
  resolvePeriod,
  type MetricRow,
  type PeriodData,
  type ReportPeriod,
} from "@/lib/outcome/report";
import { formatCount, formatRate, shareOfMax } from "@/lib/staff-ops/stats";
import { cn } from "@/lib/utils";
import { OutcomeExportForm } from "./export-form";
import { MASKED_LABEL, baseText, metricName, targetText } from "./labels";
import { PrintButton } from "./print-button";

/**
 * 성과 분석 보고서 (확장 X13 "성과 분석", 관리자). 설계서 성과지표 8개와 확장 지표(취업 유지율, 프로그램 효과)를
 * 학기·학년도 단위로 모아 앞 기간과 견준다. 인쇄용: 사이드바·버튼은 인쇄할 때 숨긴다(print:hidden).
 * 숫자는 기존 통계 RPC(lib/data/outcome-report.ts)에서 오고, 5명 미만 칸은 RPC가 가린 그대로 보여 준다.
 */

const title = t("staff.outcome.title");

export const metadata: Metadata = { title };

const MASKED = MASKED_LABEL;

export default function Page({
  searchParams,
}: PageProps<"/staff/outcome-report">) {
  return (
    <div className="flex flex-col gap-8 print:gap-5">
      <Suspense fallback={<OpsLoading />}>
        <ReportContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

async function ReportContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole(["admin"], "/staff/outcome-report");
  const sp = await searchParams;
  const institution = await getInstitution();
  const starts = institution.semesterStarts;
  const period = resolvePeriod(one(sp.period), starts);
  const prev = previousPeriod(period, starts);

  let current: (PeriodData & { programTotal: number }) | null = null;
  let previous: PeriodData | null = null;
  let loadError: unknown = null;
  try {
    [current, previous] = await Promise.all([
      getOutcomePeriodData(period),
      getOutcomePeriodData(prev),
    ]);
  } catch (error) {
    loadError = error;
  }

  const heading = institution.name
    ? t("staff.outcome.titleWithSchool", { school: institution.name })
    : title;

  return (
    <>
      <ReportHeader
        heading={heading}
        institution={institution}
        period={period}
        prev={prev}
      />
      <PeriodPicker period={period} starts={starts} />
      {period.corrected ? (
        <OpsNotice>{t("staff.outcome.period.corrected")}</OpsNotice>
      ) : null}
      {loadError || !current || !previous ? (
        <LoadError error={loadError} />
      ) : (
        <ReportBody
          current={current}
          previous={previous}
          period={period}
          institution={institution}
        />
      )}
      <OpsSection
        id="outcome-export"
        title={t("staff.outcome.export.title")}
        description={t("staff.outcome.export.description")}
      >
        <div className="print:hidden">
          <OutcomeExportForm period={period.key} />
        </div>
      </OpsSection>
    </>
  );
}

function ReportHeader({
  heading,
  institution,
  period,
  prev,
}: {
  heading: string;
  institution: Institution;
  period: ReportPeriod;
  prev: ReportPeriod;
}) {
  return (
    <OpsPageHeader title={heading} description={t("staff.outcome.description")}>
      <div className="flex items-center gap-3">
        {institution.logoUrl ? (
          // 기관 로고: public 경로 또는 https 주소만 (lib/institution.ts safeLogoUrl)
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={institution.logoUrl}
            alt={institution.name}
            className="h-10 w-auto"
          />
        ) : null}
        <PrintButton label={t("staff.outcome.print")} />
      </div>
      <div className="flex w-full flex-wrap gap-x-6 gap-y-1 text-sm">
        <p>
          <span className="font-semibold">{periodLabel(period)}</span>{" "}
          <span className="text-muted-foreground">
            {t("staff.outcome.period.range", {
              from: period.fromDate,
              to: period.toDate,
            })}
          </span>
        </p>
        <p className="text-muted-foreground">
          {t("staff.outcome.period.previous", { label: periodLabel(prev) })}
        </p>
        <p className="text-muted-foreground">
          {t("staff.outcome.generatedAt", {
            at: formatKstDateTime(new Date()),
          })}
        </p>
      </div>
    </OpsPageHeader>
  );
}

function PeriodPicker({
  period,
  starts,
}: {
  period: ReportPeriod;
  starts: readonly string[];
}) {
  const options = periodOptions(starts);
  if (!options.some((o) => o.key === period.key)) options.unshift(period);
  return (
    <form
      method="get"
      className="flex flex-wrap items-end gap-3 print:hidden"
      aria-label={t("staff.outcome.period.label")}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="outcome-period">
          {t("staff.outcome.period.label")}
        </Label>
        <select
          id="outcome-period"
          name="period"
          defaultValue={period.key}
          className={cn(nativeSelectClass, "h-9 min-w-48")}
        >
          {options.map((o) => (
            <option key={o.key} value={o.key}>
              {periodLabel(o)}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" variant="outline">
        {t("staff.outcome.period.apply")}
      </Button>
      <p className="w-full text-xs text-muted-foreground">
        {t("staff.outcome.period.semesterNote", { starts: starts.join(", ") })}
      </p>
    </form>
  );
}

function ReportBody({
  current,
  previous,
  period,
  institution,
}: {
  current: PeriodData & { programTotal: number };
  previous: PeriodData;
  period: ReportPeriod;
  institution: Institution;
}) {
  const rows = buildMetricRows(current, previous);
  const retentionMonths = current.retention?.months ?? 6;
  return (
    <>
      <OpsNotice>{t("staff.outcome.maskNote")}</OpsNotice>
      <MetricsSection rows={rows} retentionMonths={retentionMonths} />
      <DepartmentsSection data={current} institution={institution} />
      <ProgramsSection data={current} />
      <MonthlySection data={current} period={period} />
      <RetentionSection data={current} />
    </>
  );
}

function MetricsSection({
  rows,
  retentionMonths,
}: {
  rows: MetricRow[];
  retentionMonths: number;
}) {
  const groups: { id: MetricRow["group"]; label: string }[] = [
    { id: "design", label: t("staff.outcome.metrics.designGroup") },
    { id: "extension", label: t("staff.outcome.metrics.extensionGroup") },
  ];
  return (
    <OpsSection
      id="outcome-metrics"
      title={t("staff.outcome.metrics.title")}
      description={t("staff.outcome.metrics.caption")}
    >
      <TableWrap>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("staff.outcome.metrics.metric")}</TableHead>
              <TableHead className="text-right">
                {t("staff.outcome.metrics.current")}
              </TableHead>
              <TableHead className="text-right">
                {t("staff.outcome.metrics.previous")}
              </TableHead>
              <TableHead className="text-right">
                {t("staff.outcome.metrics.delta")}
              </TableHead>
              <TableHead className="min-w-40">
                {t("staff.outcome.metrics.bars")}
              </TableHead>
              <TableHead>{t("staff.outcome.metrics.target")}</TableHead>
            </TableRow>
          </TableHeader>
          {groups.map((g) => (
            <TableBody key={g.id}>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableCell colSpan={6} className="text-xs font-semibold">
                  {g.label}
                </TableCell>
              </TableRow>
              {rows
                .filter((r) => r.group === g.id)
                .map((row) => (
                  <MetricTableRow
                    key={row.id}
                    row={row}
                    name={metricName(row, retentionMonths)}
                  />
                ))}
            </TableBody>
          ))}
        </Table>
      </TableWrap>
    </OpsSection>
  );
}

function MetricTableRow({ row, name }: { row: MetricRow; name: string }) {
  const met = meetsTarget(row);
  const cur = barWidth(row, "current");
  const prv = barWidth(row, "previous");
  const base = baseText(row);
  return (
    <TableRow>
      <TableCell className="whitespace-normal">
        <div className="font-medium">{name}</div>
        {row.notInDb ? (
          <div className="text-xs text-muted-foreground">
            {t("staff.outcome.metrics.notInDb")}
          </div>
        ) : base ? (
          <div className="text-xs text-muted-foreground">{base}</div>
        ) : null}
      </TableCell>
      <TableCell className="text-right font-semibold tabular-nums">
        {formatMetric(row.current, row.unit, MASKED)}
      </TableCell>
      <TableCell className="text-right text-muted-foreground tabular-nums">
        {formatMetric(row.previous, row.unit, MASKED)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {formatDelta(delta(row.current, row.previous), row.unit)}
      </TableCell>
      <TableCell>
        <div className="flex flex-col gap-1" aria-hidden>
          <Bar width={cur} strong />
          <Bar width={prv} />
        </div>
      </TableCell>
      <TableCell className="text-sm whitespace-nowrap">
        {row.target === null ? (
          <span className="text-muted-foreground">
            {t("staff.outcome.summary.noTarget")}
          </span>
        ) : (
          <span>
            {targetText(row)}
            {met === null ? null : (
              <span
                className={cn(
                  "ml-2 rounded px-1.5 py-0.5 text-xs",
                  met
                    ? "bg-primary/10 text-primary"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {met
                  ? t("staff.outcome.summary.metTarget")
                  : t("staff.outcome.summary.missedTarget")}
              </span>
            )}
          </span>
        )}
      </TableCell>
    </TableRow>
  );
}

/** CSS 막대 (외부 차트 패키지 없이). 인쇄에서도 보이게 배경색을 강제한다 */
function Bar({
  width,
  strong = false,
}: {
  width: number | null;
  strong?: boolean;
}) {
  return (
    <div className="h-2.5 w-full rounded-sm bg-muted print:[print-color-adjust:exact]">
      {width === null ? null : (
        <div
          className={cn(
            "h-2.5 rounded-sm print:[print-color-adjust:exact]",
            strong ? "bg-primary" : "bg-primary/35",
          )}
          style={{ width: `${Math.max(width, 1)}%` }}
        />
      )}
    </div>
  );
}

function DepartmentsSection({
  data,
  institution,
}: {
  data: PeriodData;
  institution: Institution;
}) {
  const depts = sortByDepartments(
    data.stats?.departments ?? [],
    (d) => d.dept,
    institution.departments,
  );
  return (
    <OpsSection
      id="outcome-depts"
      title={t("staff.outcome.departments.title")}
      description={
        institution.departments.length > 0
          ? t("staff.outcome.departments.description")
          : undefined
      }
    >
      {depts.length === 0 ? (
        <OpsNotice>{t("staff.outcome.departments.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("staff.outcome.departments.dept")}</TableHead>
                <TableHead className="text-right">
                  {t("staff.outcome.departments.graduates")}
                </TableHead>
                <TableHead className="text-right">
                  {t("staff.outcome.departments.notEmployed")}
                </TableHead>
                <TableHead className="text-right">
                  {t("staff.outcome.departments.checkinRate")}
                </TableHead>
                <TableHead className="text-right">
                  {t("staff.outcome.departments.counselingRate")}
                </TableHead>
                <TableHead className="text-right">
                  {t("staff.outcome.departments.employment")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {depts.map((d) => (
                <TableRow key={d.dept}>
                  <TableCell className="font-medium">{d.dept}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(d.graduates, MASKED)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(d.not_employed, MASKED)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatRate(d.checkin_rate, MASKED)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatRate(d.counseling_rate, MASKED)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(d.employment_confirmed, MASKED)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </OpsSection>
  );
}

function ProgramsSection({
  data,
}: {
  data: PeriodData & { programTotal: number };
}) {
  return (
    <OpsSection
      id="outcome-programs"
      title={t("staff.outcome.programs.title")}
      description={t("staff.outcome.programs.description", {
        limit: PROGRAM_REPORT_LIMIT,
      })}
    >
      {data.programs.length === 0 ? (
        <OpsNotice>{t("staff.outcome.programs.empty")}</OpsNotice>
      ) : (
        <>
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("staff.outcome.programs.program")}</TableHead>
                  <TableHead className="text-right">
                    {t("staff.outcome.programs.completion")}
                  </TableHead>
                  <TableHead className="text-right">
                    {t("staff.outcome.programs.satisfaction")}
                  </TableHead>
                  <TableHead className="text-right">
                    {t("staff.outcome.programs.connect")}
                  </TableHead>
                  <TableHead className="text-right">
                    {t("staff.outcome.programs.others")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.programs.map((p) => (
                  <TableRow key={p.program.id}>
                    <TableCell className="font-medium whitespace-normal">
                      {p.program.title}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatRate(p.completionRate, MASKED)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {p.satisfactionHidden || p.avgScore === null
                        ? t("staff.outcome.programs.hidden")
                        : formatMetric(p.avgScore, "score", MASKED)}
                    </TableCell>
                    {p.connect.complete ? (
                      <>
                        <TableCell className="text-right tabular-nums">
                          {formatRate(p.connect.participantRate, MASKED)}
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground tabular-nums">
                          {formatRate(p.connect.otherRate, MASKED)}
                        </TableCell>
                      </>
                    ) : (
                      <TableCell
                        colSpan={2}
                        className="text-right text-xs text-muted-foreground"
                      >
                        {t("staff.outcome.programs.pending", {
                          months: p.connect.months,
                        })}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
          {data.programTotal > data.programs.length ? (
            <p className="text-xs text-muted-foreground">
              {t("staff.outcome.programs.more", {
                limit: PROGRAM_REPORT_LIMIT,
              })}
            </p>
          ) : null}
        </>
      )}
    </OpsSection>
  );
}

function MonthlySection({
  data,
  period,
}: {
  data: PeriodData;
  period: ReportPeriod;
}) {
  const monthly = data.stats?.monthly_employment ?? [];
  const counts = monthly.map((m) => m.count);
  return (
    <OpsSection
      id={`outcome-monthly-${period.key}`}
      title={t("staff.outcome.monthly.title")}
    >
      {monthly.length === 0 ? (
        <OpsNotice>{t("staff.outcome.monthly.empty")}</OpsNotice>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {monthly.map((m) => (
            <li key={m.month} className="flex items-center gap-3 text-sm">
              <span className="w-20 shrink-0 tabular-nums">{m.month}</span>
              <span className="h-3 flex-1 rounded-sm bg-muted print:[print-color-adjust:exact]">
                <span
                  aria-hidden
                  className="block h-3 rounded-sm bg-primary print:[print-color-adjust:exact]"
                  style={{
                    width: `${Math.max(shareOfMax(m.count, counts), 2)}%`,
                  }}
                />
              </span>
              <span className="w-14 shrink-0 text-right tabular-nums">
                {t("staff.outcome.monthly.count", { count: m.count })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </OpsSection>
  );
}

function RetentionSection({ data }: { data: PeriodData }) {
  const ms = data.retention?.milestones ?? [];
  return (
    <OpsSection
      id="outcome-retention"
      title={t("staff.outcome.retention.title")}
    >
      {ms.length === 0 ? (
        <OpsNotice>{t("staff.outcome.retention.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                <TableHead className="text-right">
                  {t("staff.outcome.retention.due")}
                </TableHead>
                <TableHead className="text-right">
                  {t("staff.outcome.retention.answered")}
                </TableHead>
                <TableHead className="text-right">
                  {t("staff.outcome.retention.responseRate")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ms.map((m) => (
                <TableRow key={m.milestone}>
                  <TableCell>
                    {t("staff.outcome.retention.milestone", { m: m.milestone })}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(m.due, MASKED)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(m.answered, MASKED)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatRate(m.responseRate, MASKED)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </OpsSection>
  );
}
