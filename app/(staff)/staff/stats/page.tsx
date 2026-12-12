import type { Metadata } from "next";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { RetentionSection } from "@/components/surveys/retention-section";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TableWrap,
} from "@/components/staff-ops/ui";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import { PROGRAM_TYPE, SELECTION_TYPE } from "@/lib/codes";
import { getStatsOverview } from "@/lib/data/staff-ops";
import { t } from "@/lib/i18n";
import {
  formatCount,
  formatRate,
  formatRatio,
  resolveStatsRange,
  shareOfMax,
  type StatCell,
  type StatsKpis,
  type StatsOverview,
} from "@/lib/staff-ops/stats";
import { ExportForm } from "./export-form";

const title = t("staff.pages.stats.title");

export const metadata: Metadata = { title };

const UNDER5 = t("staff.ops.common.under5");

export default function Page({ searchParams }: PageProps<"/staff/stats">) {
  return (
    <div className="flex flex-col gap-8">
      <OpsPageHeader
        title={title}
        description={t("staff.ops.stats.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <StatsContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

async function StatsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole(STAFF_ROLES, "/staff/stats");
  const sp = await searchParams;
  const range = resolveStatsRange(one(sp.from), one(sp.to));

  let stats: StatsOverview | null = null;
  let loadError: unknown = null;
  try {
    stats = await getStatsOverview(range.fromIso, range.toIso);
  } catch (error) {
    loadError = error;
  }

  return (
    <>
      <form
        method="get"
        className="flex flex-wrap items-end gap-3"
        aria-label={t("staff.ops.stats.range")}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="stats-from">{t("staff.ops.stats.from")}</Label>
          <Input
            id="stats-from"
            name="from"
            type="date"
            defaultValue={range.fromDate}
            className="w-40"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="stats-to">{t("staff.ops.stats.to")}</Label>
          <Input
            id="stats-to"
            name="to"
            type="date"
            defaultValue={range.toDate}
            className="w-40"
          />
        </div>
        <Button type="submit" variant="outline">
          {t("staff.ops.stats.apply")}
        </Button>
        {stats ? (
          <p className="text-xs text-muted-foreground">
            <KstTime value={stats.generated_at} />{" "}
            {t("staff.ops.stats.generatedAt")}
          </p>
        ) : null}
      </form>
      {range.corrected ? (
        <OpsNotice>{t("staff.ops.stats.rangeCorrected")}</OpsNotice>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {t("staff.ops.stats.maskNote")}
      </p>

      {loadError || !stats ? (
        <LoadError error={loadError} />
      ) : (
        <>
          <KpiSection kpis={stats.kpis} />
          <DeptSection stats={stats} />
          <ProgramSection stats={stats} />
          <MonthlySection stats={stats} />
          <RetentionSection fromIso={range.fromIso} toIso={range.toIso} />
        </>
      )}

      {user.role === "admin" ? (
        <OpsSection
          id="export"
          title={t("staff.ops.stats.export.title")}
          description={t("staff.ops.stats.export.description")}
        >
          <ExportForm fromDate={range.fromDate} toDate={range.toDate} />
        </OpsSection>
      ) : null}
    </>
  );
}

// ─────────────── 성과지표 ───────────────

function KpiCard({
  label,
  value,
  note,
  target,
}: {
  label: string;
  value: string;
  note?: string;
  target: string;
}) {
  return (
    <li className="flex flex-col gap-1 rounded-lg border p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-2xl font-bold tabular-nums">{value}</span>
      <span className="text-xs font-medium">{target}</span>
      {note ? (
        <span className="text-xs text-muted-foreground">{note}</span>
      ) : null}
    </li>
  );
}

function seconds(v: StatCell): string {
  if (v === null) return t("staff.ops.stats.kpis.noData");
  if (v === "<5") return UNDER5;
  return t("staff.ops.stats.kpis.checkinSecondsValue", {
    minutes: Math.floor(v / 60),
    seconds: v % 60,
  });
}

function rateOrNoData(v: StatCell): string {
  return v === null ? t("staff.ops.stats.kpis.noData") : formatRate(v, UNDER5);
}

function KpiSection({ kpis }: { kpis: StatsKpis }) {
  const service = t("staff.ops.stats.kpis.serviceMetric");
  const target = (v: string) => t("staff.ops.stats.kpis.target", { target: v });
  return (
    <OpsSection
      id="kpis"
      title={t("staff.ops.stats.kpis.title")}
      description={t("staff.ops.stats.kpis.caption")}
    >
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label={t("staff.ops.stats.kpis.checkinSeconds")}
          value={seconds(kpis.checkin_seconds_median)}
          target={target(t("staff.ops.stats.kpis.checkinSecondsTarget"))}
          note={t("staff.ops.stats.kpis.checkinSecondsNote", {
            n: kpis.checkin_seconds_n,
          })}
        />
        <KpiCard
          label={t("staff.ops.stats.kpis.checkinCompletion")}
          value={rateOrNoData(kpis.checkin_completion_rate)}
          target={target(t("staff.ops.stats.kpis.checkinCompletionTarget"))}
          note={t("staff.ops.stats.kpis.checkinCompletionNote", {
            started: kpis.checkin_started,
            completed: kpis.checkin_completed,
          })}
        />
        <KpiCard
          label={t("staff.ops.stats.kpis.overbooked")}
          value={t("staff.ops.stats.kpis.overbookedValue", {
            count: kpis.overbooked_seats,
          })}
          target={target(t("staff.ops.stats.kpis.overbookedTarget"))}
          note={t("staff.ops.stats.kpis.overbookedNote")}
        />
        <KpiCard
          label={t("staff.ops.stats.kpis.responseTime")}
          value={t("staff.ops.common.dash")}
          target={target(t("staff.ops.stats.kpis.responseTimeTarget"))}
          note={t("staff.ops.stats.kpis.responseTimeNote")}
        />
        <KpiCard
          label={t("staff.ops.stats.kpis.urgentResponse")}
          value={rateOrNoData(kpis.urgent_response_rate)}
          target={t("staff.ops.stats.kpis.urgentResponseTarget")}
          note={t("staff.ops.stats.kpis.urgentResponseNote", {
            urgent: kpis.urgent_total,
            contacted: kpis.urgent_contacted,
          })}
        />
        <KpiCard
          label={t("staff.ops.stats.kpis.confirmRate")}
          value={rateOrNoData(kpis.confirm_rate)}
          target={service}
          note={t("staff.ops.stats.kpis.confirmRateNote", {
            selected: kpis.selected_total,
            confirmed: kpis.confirmed_total,
          })}
        />
        <KpiCard
          label={t("staff.ops.stats.kpis.recheckin")}
          value={rateOrNoData(kpis.recheckin_rate)}
          target={service}
          note={t("staff.ops.stats.kpis.recheckinNote", {
            reminded: kpis.reminded_total,
            rechecked: kpis.rechecked_total,
          })}
        />
        <KpiCard
          label={t("staff.ops.stats.kpis.employment")}
          value={t("staff.ops.common.count", {
            count: kpis.employment_confirmed,
          })}
          target={service}
        />
      </ul>
    </OpsSection>
  );
}

// ─────────────── 학과별 ───────────────

function DeptSection({ stats }: { stats: StatsOverview }) {
  return (
    <OpsSection
      id="depts"
      title={t("staff.ops.stats.depts.title")}
      description={t("staff.ops.stats.depts.definitions")}
    >
      {stats.departments.length === 0 ? (
        <OpsNotice>{t("staff.ops.stats.depts.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.ops.stats.depts.col.dept")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.depts.col.graduates")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.depts.col.notEmployed")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.depts.col.checkinRate")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.depts.col.counselingRate")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.depts.col.employment")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stats.departments.map((d) => (
                <TableRow key={d.dept}>
                  <TableHead scope="row" className="font-medium">
                    {d.dept}
                  </TableHead>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(d.graduates, UNDER5)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(d.not_employed, UNDER5)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatRate(d.checkin_rate, UNDER5)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatRate(d.counseling_rate, UNDER5)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(d.employment_confirmed, UNDER5)}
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

// ─────────────── 프로그램별 ───────────────

function ProgramSection({ stats }: { stats: StatsOverview }) {
  return (
    <OpsSection
      id="program-stats"
      title={t("staff.ops.stats.programs.title")}
      description={t("staff.ops.stats.programs.definitions")}
    >
      {stats.programs.length === 0 ? (
        <OpsNotice>{t("staff.ops.stats.programs.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.ops.stats.programs.col.title")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.stats.programs.col.opensAt")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.programs.col.capacity")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.programs.col.applied")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.programs.col.ratio")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.programs.col.confirmed")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.programs.col.completed")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.ops.stats.programs.col.completionRate")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stats.programs.map((p) => (
                <TableRow key={p.program_id}>
                  <TableHead
                    scope="row"
                    className="font-normal whitespace-normal"
                  >
                    <span className="font-medium">{p.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {PROGRAM_TYPE.label(p.type) ?? p.type} ·{" "}
                      {SELECTION_TYPE.label(p.selection_type) ??
                        p.selection_type}
                    </span>
                  </TableHead>
                  <TableCell className="text-xs">
                    <KstTime value={p.apply_opens_at} short />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.capacity}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.applied}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatRatio(Number(p.ratio))}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(p.confirmed, UNDER5)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(p.completed, UNDER5)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatRate(p.completion_rate, UNDER5)}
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

// ─────────────── 월별 취업 확인 ───────────────

function MonthlySection({ stats }: { stats: StatsOverview }) {
  const counts = stats.monthly_employment.map((m) => m.count);
  return (
    <OpsSection id="monthly" title={t("staff.ops.stats.monthly.title")}>
      {stats.monthly_employment.length === 0 ? (
        <OpsNotice>{t("staff.ops.stats.monthly.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="w-32">
                  {t("staff.ops.stats.monthly.col.month")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.stats.monthly.col.count")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stats.monthly_employment.map((m) => {
                const [year, month] = m.month.split("-");
                return (
                  <TableRow key={m.month}>
                    <TableHead scope="row" className="font-medium">
                      {t("staff.ops.stats.monthly.monthLabel", {
                        year,
                        month: Number(month),
                      })}
                    </TableHead>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div
                          aria-hidden
                          className="h-3 rounded-sm bg-primary"
                          style={{
                            width: `${Math.max(shareOfMax(m.count, counts), 2)}%`,
                            maxWidth: "70%",
                          }}
                        />
                        <span className="tabular-nums">{m.count}</span>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </OpsSection>
  );
}
