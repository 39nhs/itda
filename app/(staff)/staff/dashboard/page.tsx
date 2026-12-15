import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  KstTime,
  LoadingNotice,
  Notice,
  PageHeader,
  ReasonTags,
  RiskBadge,
  Section,
  selectClass,
} from "@/components/staff-core/ui";
import {
  CRISIS_SOURCE,
  GRADUATE_STATUS,
  RISK_LEVEL,
  TASK_KIND,
} from "@/lib/codes";
import { formatKstShort } from "@/lib/datetime";
import { loadDashboard, type DashboardData } from "@/lib/data/staff-core";
import { t } from "@/lib/i18n";
import {
  computeKpis,
  daysSince,
  filterGraduates,
  filterOptions,
  gradYearOf,
  isRecentCheckin,
  lastResponseAt,
  NO_RESPONSE_OPTIONS,
  parseDashboardFilter,
  sortByRisk,
  type DashboardFilter,
} from "@/lib/staff-core/dashboard";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { cn } from "@/lib/utils";
import { TaskCompleteButton } from "./task-complete-button";

const title = t("staff.pages.dashboard.title");

export const metadata: Metadata = { title };

type SearchParams = Record<string, string | string[] | undefined>;

export default function Page({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-6">
      <PageHeader
        title={title}
        description={t("staff.core.dashboard.description")}
        actions={
          <Button asChild variant="outline">
            <Link href="/staff/counseling/schedule">
              {t("staff.core.dashboard.schedule")}
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<LoadingNotice />}>
        <DashboardContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function DashboardContent({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await connection();
  if (!isSupabaseConfigured())
    return <Notice>{t("staff.core.common.notConfigured")}</Notice>;
  const sp = await searchParams;
  const now = new Date();
  let data: DashboardData;
  try {
    data = await loadDashboard(now);
  } catch (e) {
    unstable_rethrow(e);
    return <Notice tone="error">{t("staff.core.common.loadFailed")}</Notice>;
  }

  const filter = parseDashboardFilter(sp);
  const rows = sortByRisk(filterGraduates(data.graduates, filter, now), now);
  const kpis = computeKpis(data.graduates, data.contacts, now, {
    noResponseDays: data.noResponseDays,
    urgentResponseDays: data.display.urgentResponseDays,
  });
  const options = filterOptions(data.graduates);

  return (
    <div className="flex flex-col gap-6">
      {data.user.role === "admin" && (
        <Notice>{t("staff.core.dashboard.adminNote")}</Notice>
      )}

      <CrisisSection data={data} />

      <section aria-labelledby="kpi-title" className="flex flex-col gap-2">
        <h2 id="kpi-title" className="sr-only">
          {t("staff.core.dashboard.kpi.title")}
        </h2>
        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi
            label={t("staff.core.dashboard.kpi.urgent")}
            value={t("staff.core.common.people", { count: kpis.urgent })}
            tone="urgent"
          />
          <Kpi
            label={t("staff.core.dashboard.kpi.caution")}
            value={t("staff.core.common.people", { count: kpis.caution })}
          />
          <Kpi
            label={t("staff.core.dashboard.kpi.noResponse", {
              days: data.noResponseDays,
            })}
            value={t("staff.core.common.people", { count: kpis.noResponse })}
          />
          <Kpi
            label={t("staff.core.dashboard.kpi.urgentResponse")}
            value={
              kpis.urgentResponseRate === null
                ? "-"
                : `${Math.round(kpis.urgentResponseRate * 100)}%`
            }
            hint={
              kpis.urgentResponseRate === null
                ? t("staff.core.dashboard.kpi.urgentResponseNone")
                : t("staff.core.dashboard.kpi.urgentResponseHint", {
                    total: kpis.urgent,
                    days: data.display.urgentResponseDays,
                    contacted: kpis.urgentContacted,
                  })
            }
          />
        </ul>
        <p className="text-xs text-muted-foreground">
          {t("staff.core.dashboard.kpi.note")}
        </p>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          <FilterForm
            filter={filter}
            depts={options.depts}
            years={options.years}
          />
          <Table>
            <TableCaption>
              {t("staff.core.dashboard.table.caption", { count: rows.length })}{" "}
              {t("staff.core.dashboard.table.recentLegend", {
                hours: data.display.recentCheckinHours,
              })}
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.core.dashboard.table.level")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.dashboard.table.name")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.dashboard.table.reasons")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.dashboard.table.dept")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.dashboard.table.status")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.dashboard.table.lastResponse")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-6 text-center text-muted-foreground"
                  >
                    {t("staff.core.dashboard.table.empty")}
                  </TableCell>
                </TableRow>
              )}
              {rows.map((g) => {
                const recent = isRecentCheckin(
                  g,
                  now,
                  data.display.recentCheckinHours,
                );
                const days = daysSince(lastResponseAt(g), now);
                const year = gradYearOf(g.gradDate);
                return (
                  <TableRow
                    key={g.id}
                    className={cn(
                      recent &&
                        "bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40",
                    )}
                  >
                    <TableCell>
                      <RiskBadge level={g.level} />
                      {g.score !== null && (
                        <span className="ml-1 text-xs text-muted-foreground">
                          {g.score}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-col gap-1">
                        <Link
                          href={`/staff/graduates/${g.id}`}
                          className="font-medium text-primary underline-offset-4 hover:underline"
                        >
                          {g.name ?? t("staff.core.dashboard.table.noName")}
                        </Link>
                        <div className="flex flex-wrap gap-1">
                          {recent && (
                            <Badge className="bg-emerald-600 text-white">
                              {t("staff.core.dashboard.table.recentCheckin")}
                            </Badge>
                          )}
                          {g.contactCheck && (
                            <Badge variant="destructive">
                              {t("staff.core.dashboard.table.contactCheck")}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="min-w-48 whitespace-normal">
                      <ReasonTags reasons={g.reasons} />
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {g.dept ?? "-"}
                      {year
                        ? ` · ${t("staff.core.dashboard.filters.yearOption", { year })}`
                        : ""}
                    </TableCell>
                    <TableCell>
                      {GRADUATE_STATUS.label(g.status) ?? g.status}
                    </TableCell>
                    <TableCell>
                      {days === null
                        ? t("staff.core.dashboard.table.neverResponded")
                        : days === 0
                          ? t("staff.core.common.today")
                          : t("staff.core.common.daysAgo", { days })}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        <TasksSection data={data} now={now} />
      </div>
      <p className="text-xs text-muted-foreground">
        {t("staff.core.common.kst")}
      </p>
    </div>
  );
}

function Kpi({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "urgent";
}) {
  return (
    <li
      className={cn(
        "flex flex-col gap-1 rounded-xl bg-card p-4 ring-1 ring-foreground/10",
        tone === "urgent" &&
          "bg-red-50 ring-red-200 dark:bg-red-950/30 dark:ring-red-800",
      )}
    >
      <span className="text-sm text-muted-foreground">{label}</span>
      <span
        className={cn(
          "text-3xl font-extrabold tracking-tight tabular-nums",
          tone === "urgent" && "text-red-700 dark:text-red-400",
        )}
      >
        {value}
      </span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </li>
  );
}

function CrisisSection({ data }: { data: DashboardData }) {
  if (data.crisis.length === 0) return null;
  return (
    <Section
      id="crisis-title"
      title={t("staff.core.dashboard.crisis.title")}
      description={t("staff.core.dashboard.crisis.description")}
      className="bg-red-50 ring-red-300 dark:bg-red-950/30 dark:ring-red-800"
    >
      <ul className="flex flex-col gap-3">
        {data.crisis.map((c) => (
          <li
            key={c.id}
            className="flex flex-col gap-1 rounded-lg bg-background p-3 ring-1 ring-red-200 dark:ring-red-900"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/staff/graduates/${c.graduateId}#crisis`}
                className="font-semibold text-primary underline-offset-4 hover:underline"
              >
                {c.graduateName ?? t("staff.core.dashboard.table.noName")}
              </Link>
              {c.sources.map((s) => (
                <Badge key={s} variant="destructive">
                  {CRISIS_SOURCE.label(s) ?? s}
                </Badge>
              ))}
              {c.afterHours && (
                <Badge variant="outline">
                  {t("staff.core.dashboard.crisis.afterHours")}
                </Badge>
              )}
              <KstTime
                value={c.createdAt}
                format={formatKstShort}
                className="text-xs text-muted-foreground"
              />
            </div>
            {c.dueAt && (
              <p className="text-sm font-medium">
                {t("staff.core.dashboard.crisis.due", {
                  at: formatKstShort(c.dueAt),
                })}
              </p>
            )}
            {c.excerpt && (
              <blockquote className="border-l-2 border-red-300 pl-2 text-sm">
                <span className="sr-only">
                  {t("staff.core.dashboard.crisis.excerpt")}:{" "}
                </span>
                {c.excerpt}
              </blockquote>
            )}
            <div>
              <Link
                href={`/staff/graduates/${c.graduateId}#crisis`}
                className="text-sm text-primary underline underline-offset-4"
              >
                {t("staff.core.dashboard.crisis.open")}
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function TasksSection({ data, now }: { data: DashboardData; now: Date }) {
  return (
    <Section
      id="tasks-title"
      title={t("staff.core.dashboard.tasks.title")}
      className="h-fit"
    >
      {data.tasks.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("staff.core.dashboard.tasks.empty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.tasks.map((task) => {
            const kind = TASK_KIND.label(task.kind) ?? task.kind;
            const overdue = task.dueAt
              ? Date.parse(task.dueAt) < now.getTime()
              : false;
            const name =
              task.graduateName ?? t("staff.core.dashboard.table.noName");
            return (
              <li
                key={task.id}
                className="flex flex-col gap-1 border-b pb-3 last:border-b-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={
                      task.kind === "crisis_contact"
                        ? "destructive"
                        : "secondary"
                    }
                  >
                    {kind}
                  </Badge>
                  {task.graduateId ? (
                    <Link
                      href={`/staff/graduates/${task.graduateId}`}
                      className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                    >
                      {name}
                    </Link>
                  ) : null}
                </div>
                {task.dueAt && (
                  <p
                    className={cn(
                      "text-xs",
                      overdue
                        ? "font-semibold text-destructive"
                        : "text-muted-foreground",
                    )}
                  >
                    {t("staff.core.dashboard.tasks.due", {
                      at: formatKstShort(task.dueAt),
                    })}
                    {overdue
                      ? ` · ${t("staff.core.dashboard.tasks.overdue")}`
                      : ""}
                  </p>
                )}
                <TaskCompleteButton
                  taskId={task.id}
                  label={t("staff.core.dashboard.tasks.completeLabel", {
                    kind,
                    name,
                  })}
                />
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function FilterForm({
  filter,
  depts,
  years,
}: {
  filter: DashboardFilter;
  depts: string[];
  years: number[];
}) {
  return (
    <form
      method="get"
      action="/staff/dashboard"
      aria-label={t("staff.core.dashboard.filters.title")}
      className="grid grid-cols-2 items-end gap-3 md:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
    >
      <label className="flex flex-col gap-1 text-sm">
        {t("staff.core.dashboard.filters.dept")}
        <select
          name="dept"
          defaultValue={filter.dept ?? ""}
          className={selectClass}
        >
          <option value="">{t("staff.core.common.all")}</option>
          {depts.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("staff.core.dashboard.filters.year")}
        <select
          name="year"
          defaultValue={filter.gradYear ? String(filter.gradYear) : ""}
          className={selectClass}
        >
          <option value="">{t("staff.core.common.all")}</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {t("staff.core.dashboard.filters.yearOption", { year: y })}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("staff.core.dashboard.filters.noResponse")}
        <select
          name="noResponse"
          defaultValue={
            filter.noResponseDays ? String(filter.noResponseDays) : ""
          }
          className={selectClass}
        >
          <option value="">{t("staff.core.common.all")}</option>
          {NO_RESPONSE_OPTIONS.map((d) => (
            <option key={d} value={d}>
              {t("staff.core.dashboard.filters.noResponseOption", { days: d })}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("staff.core.dashboard.filters.level")}
        <select
          name="level"
          defaultValue={filter.level ?? ""}
          className={selectClass}
        >
          <option value="">{t("staff.core.common.all")}</option>
          {RISK_LEVEL.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <div className="col-span-2 flex gap-2 md:col-span-1">
        <Button type="submit">{t("staff.core.common.apply")}</Button>
        <Button asChild variant="ghost">
          <Link href="/staff/dashboard">{t("staff.core.common.reset")}</Link>
        </Button>
      </div>
    </form>
  );
}
