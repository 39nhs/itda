import type { Metadata } from "next";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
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
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TabLinks,
  TableWrap,
  checkboxClass,
  nativeSelectClass,
} from "@/components/staff-ops/ui";
import { requireRole } from "@/lib/auth";
import { kstLocalToUtc } from "@/lib/datetime";
import {
  AUDIT_LIMIT,
  listDepartments,
  listFeatureFlags,
  listInviteNoResponse,
  listJobRuns,
  listPendingRegistrations,
  listReassignmentQueue,
  listRosterStatus,
  listSettings,
  listStaffUsers,
  searchAuditLogs,
} from "@/lib/data/staff-ops";
import { t, type MessageKey } from "@/lib/i18n";
import { JOB_NAMES, isJobName } from "@/lib/jobs/registry";
import { ExtOpsTab } from "./ext-ops/ext-ops-tab";
import {
  CounselorsPanel,
  FlagToggle,
  InviteTargetsPanel,
  RegistrationRow,
  ReassignPanel,
  RerunJobButton,
  RosterUploadForm,
  SettingForm,
} from "./system-client";

const title = t("staff.pages.system.title");

export const metadata: Metadata = { title };

type SearchParams = Record<string, string | string[] | undefined>;
type Tab = "jobs" | "flags" | "audit" | "ops" | "advanced";
type OpsSectionName = "roster" | "registrations" | "counselors" | "settings";

// advanced: X14 운영 고도화 (./ext-ops)
const TABS: Tab[] = ["jobs", "flags", "audit", "ops", "advanced"];
const OPS_SECTIONS: OpsSectionName[] = [
  "roster",
  "registrations",
  "counselors",
  "settings",
];

function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
}

export default function Page({ searchParams }: PageProps<"/staff/system">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("staff.ops.system.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <SystemContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function SystemContent({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireRole(["admin"], "/staff/system");
  const sp = await searchParams;
  const tabParam = one(sp.tab);
  const tab: Tab = (TABS as string[]).includes(tabParam)
    ? (tabParam as Tab)
    : "jobs";
  const sectionParam = one(sp.section);
  const section: OpsSectionName = (OPS_SECTIONS as string[]).includes(
    sectionParam,
  )
    ? (sectionParam as OpsSectionName)
    : "roster";

  return (
    <>
      <TabLinks
        label={t("staff.ops.system.tabs.label")}
        current={tab}
        items={TABS.map((value) => ({
          value,
          href:
            value === "jobs" ? "/staff/system" : `/staff/system?tab=${value}`,
          label:
            value === "advanced"
              ? t("staff.extops.tabLabel")
              : t(`staff.ops.system.tabs.${value}`),
        }))}
      />
      {tab === "ops" ? (
        <TabLinks
          label={t("staff.ops.system.opsTabs.label")}
          current={section}
          size="sm"
          items={OPS_SECTIONS.map((value) => ({
            value,
            href: `/staff/system?tab=ops&section=${value}`,
            label: t(`staff.ops.system.opsTabs.${value}`),
          }))}
        />
      ) : null}
      <div className="flex flex-col gap-8">
        {tab === "jobs" ? <JobsTab sp={sp} /> : null}
        {tab === "flags" ? <FlagsTab /> : null}
        {tab === "audit" ? <AuditTab sp={sp} /> : null}
        {tab === "ops" && section === "roster" ? <RosterTab sp={sp} /> : null}
        {tab === "ops" && section === "registrations" ? (
          <RegistrationsTab />
        ) : null}
        {tab === "ops" && section === "counselors" ? <CounselorsTab /> : null}
        {tab === "ops" && section === "settings" ? <SettingsTab /> : null}
        {tab === "advanced" ? <ExtOpsTab sp={sp} /> : null}
      </div>
    </>
  );
}

async function load<T>(
  read: () => Promise<T>,
): Promise<{ ok: true; data: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    return { ok: false, error };
  }
}

// ─────────────── 예약 작업 ───────────────

function durationSeconds(start: string, end: string | null): number | null {
  if (!end) return null;
  return Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 1000));
}

async function JobsTab({ sp }: { sp: SearchParams }) {
  const job = one(sp.job);
  const jobName = isJobName(job) ? job : null;
  const failedOnly = one(sp.failed) === "1";
  const res = await load(() => listJobRuns(jobName, failedOnly));
  return (
    <>
      <OpsSection
        id="jobs"
        title={t("staff.ops.system.jobs.title")}
        description={t("staff.ops.common.kstNote")}
      >
        <form method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="tab" value="jobs" />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="job-filter">
              {t("staff.ops.system.jobs.filterJob")}
            </Label>
            <select
              id="job-filter"
              name="job"
              defaultValue={jobName ?? ""}
              className={nativeSelectClass}
            >
              <option value="">{t("staff.ops.system.jobs.allJobs")}</option>
              {JOB_NAMES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <label className="flex h-8 items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="failed"
              value="1"
              defaultChecked={failedOnly}
              className={checkboxClass}
            />
            {t("staff.ops.system.jobs.failedOnly")}
          </label>
          <Button type="submit" variant="outline">
            {t("staff.ops.common.search")}
          </Button>
        </form>
        {!res.ok ? (
          <LoadError error={res.error} />
        ) : res.data.length === 0 ? (
          <OpsNotice>{t("staff.ops.system.jobs.empty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("staff.ops.system.jobs.col.job")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.jobs.col.startedAt")}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t("staff.ops.system.jobs.col.duration")}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t("staff.ops.system.jobs.col.processed")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.jobs.col.result")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.jobs.col.trigger")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {res.data.map((r) => {
                  const secs = durationSeconds(r.started_at, r.finished_at);
                  return (
                    <TableRow key={r.id}>
                      <TableHead
                        scope="row"
                        className="font-mono text-xs font-normal"
                      >
                        {r.job_name}
                      </TableHead>
                      <TableCell className="text-xs">
                        <KstTime value={r.started_at} short />
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums">
                        {secs === null
                          ? t("staff.ops.common.dash")
                          : t("staff.ops.system.jobs.seconds", {
                              seconds: secs,
                            })}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {r.processed_count}
                      </TableCell>
                      <TableCell className="max-w-80">
                        {!r.finished_at ? (
                          <Badge variant="secondary">
                            {t("staff.ops.system.jobs.running")}
                          </Badge>
                        ) : r.error ? (
                          <div className="flex flex-col items-start gap-1">
                            <Badge variant="destructive">
                              {t("staff.ops.system.jobs.failed")}
                            </Badge>
                            <span className="text-xs break-all text-destructive">
                              {r.error}
                            </span>
                          </div>
                        ) : (
                          <Badge variant="outline">
                            {t("staff.ops.system.jobs.success")}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        {r.triggered_by
                          ? t("staff.ops.system.jobs.manual", {
                              name:
                                r.triggered_by_name ??
                                t("staff.ops.common.dash"),
                            })
                          : t("staff.ops.system.jobs.scheduled")}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>
      <OpsSection
        id="rerun"
        title={t("staff.ops.system.jobs.rerunTitle")}
        description={t("staff.ops.system.jobs.rerunHint")}
      >
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {JOB_NAMES.map((n) => (
            <li
              key={n}
              className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
            >
              <span className="font-mono text-xs">{n}</span>
              <RerunJobButton jobName={n} />
            </li>
          ))}
        </ul>
      </OpsSection>
    </>
  );
}

// ─────────────── 기능 스위치 ───────────────

function flagLabel(name: string): string {
  const key = `staff.ops.system.flags.names.${name}` as MessageKey;
  const label = t(key);
  return label === key ? name : label;
}

async function FlagsTab() {
  const res = await load(listFeatureFlags);
  return (
    <OpsSection
      id="flags"
      title={t("staff.ops.system.flags.title")}
      description={t("staff.ops.system.flags.description")}
    >
      {!res.ok ? (
        <LoadError error={res.error} />
      ) : res.data.length === 0 ? (
        <OpsNotice>{t("staff.ops.system.flags.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.ops.system.flags.col.name")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.system.flags.col.state")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.system.flags.col.updated")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {res.data.map((f) => (
                <TableRow key={f.name}>
                  <TableHead scope="row" className="font-normal">
                    <span className="font-medium">{flagLabel(f.name)}</span>
                    {flagLabel(f.name) !== f.name ? (
                      <span className="block font-mono text-xs text-muted-foreground">
                        {f.name}
                      </span>
                    ) : null}
                  </TableHead>
                  <TableCell>
                    <FlagToggle
                      name={f.name}
                      label={flagLabel(f.name)}
                      enabled={f.enabled}
                    />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {f.updated_by_name ?? t("staff.ops.common.dash")} ·{" "}
                    <KstTime value={f.updated_at} short />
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

// ─────────────── 감사 로그 ───────────────

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateToIso(date: string, addDay = false): string | undefined {
  if (!DATE.test(date)) return undefined;
  try {
    const d = kstLocalToUtc(`${date}T00:00`);
    if (addDay) d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString();
  } catch {
    return undefined;
  }
}

function detailText(detail: unknown): string {
  if (detail === null || detail === undefined) return "";
  const s = JSON.stringify(detail);
  return s === "{}" ? "" : s.length > 300 ? `${s.slice(0, 300)}…` : s;
}

async function AuditTab({ sp }: { sp: SearchParams }) {
  const action = one(sp.action).slice(0, 100);
  const target = one(sp.target).slice(0, 200);
  const actor = one(sp.actor);
  const from = one(sp.from);
  const to = one(sp.to);
  const [res, staff] = await Promise.all([
    load(() =>
      searchAuditLogs({
        action: action || undefined,
        target: target || undefined,
        actorId: /^[0-9a-f-]{36}$/i.test(actor) ? actor : undefined,
        fromIso: dateToIso(from),
        toIso: dateToIso(to, true),
      }),
    ),
    load(listStaffUsers),
  ]);
  return (
    <OpsSection
      id="audit"
      title={t("staff.ops.system.audit.title")}
      description={t("staff.ops.system.audit.description")}
    >
      <form
        method="get"
        className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end"
      >
        <input type="hidden" name="tab" value="audit" />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="audit-action">
            {t("staff.ops.system.audit.action")}
          </Label>
          <Input
            id="audit-action"
            name="action"
            defaultValue={action}
            placeholder={t("staff.ops.system.audit.actionPlaceholder")}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="audit-target">
            {t("staff.ops.system.audit.target")}
          </Label>
          <Input id="audit-target" name="target" defaultValue={target} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="audit-actor">
            {t("staff.ops.system.audit.actor")}
          </Label>
          <select
            id="audit-actor"
            name="actor"
            defaultValue={actor}
            className={nativeSelectClass}
          >
            <option value="">{t("staff.ops.system.audit.anyActor")}</option>
            {(staff.ok ? staff.data : []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name ?? u.email ?? u.id}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="audit-from">{t("staff.ops.system.audit.from")}</Label>
          <Input id="audit-from" name="from" type="date" defaultValue={from} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="audit-to">{t("staff.ops.system.audit.to")}</Label>
          <Input id="audit-to" name="to" type="date" defaultValue={to} />
        </div>
        <Button type="submit" variant="outline">
          {t("staff.ops.common.search")}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">
        {t("staff.ops.system.audit.limitNote", { limit: AUDIT_LIMIT })}{" "}
        {t("staff.ops.common.kstNote")}
      </p>
      {!res.ok ? (
        <LoadError error={res.error} />
      ) : res.data.length === 0 ? (
        <OpsNotice>{t("staff.ops.system.audit.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.ops.system.audit.col.at")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.system.audit.col.actor")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.system.audit.col.action")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.system.audit.col.target")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.system.audit.col.detail")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {res.data.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="text-xs">
                    <KstTime value={r.created_at} short />
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.actor_id
                      ? (r.actor_name ?? r.actor_id)
                      : t("staff.ops.system.audit.system")}
                  </TableCell>
                  <TableHead
                    scope="row"
                    className="font-mono text-xs font-normal"
                  >
                    {r.action}
                  </TableHead>
                  <TableCell className="max-w-48 font-mono text-xs break-all whitespace-normal">
                    {r.target_id ?? t("staff.ops.common.dash")}
                  </TableCell>
                  <TableCell className="max-w-96 font-mono text-xs break-all whitespace-normal text-muted-foreground">
                    {detailText(r.detail)}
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

// ─────────────── 운영: 명단·초대 ───────────────

async function RosterTab({ sp }: { sp: SearchParams }) {
  const q = one(sp.q).slice(0, 100);
  const statusParam = one(sp.status);
  const status =
    statusParam === "registered" || statusParam === "unregistered"
      ? statusParam
      : null;
  const [roster, noResponse] = await Promise.all([
    load(() => listRosterStatus(q || null, status)),
    load(listInviteNoResponse),
  ]);
  return (
    <>
      <OpsSection
        id="roster-upload"
        title={t("staff.ops.system.roster.uploadTitle")}
        description={t("staff.ops.system.roster.uploadDescription")}
      >
        <RosterUploadForm />
      </OpsSection>

      <OpsSection
        id="invites"
        title={t("staff.ops.system.roster.inviteTitle")}
        description={t("staff.ops.system.roster.inviteDescription")}
      >
        <InviteTargetsPanel />
      </OpsSection>

      <OpsSection
        id="roster-status"
        title={t("staff.ops.system.roster.statusTitle")}
        description={t("staff.ops.common.kstNote")}
      >
        <form method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="tab" value="ops" />
          <input type="hidden" name="section" value="roster" />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="roster-q">{t("staff.ops.common.search")}</Label>
            <Input
              id="roster-q"
              name="q"
              defaultValue={q}
              placeholder={t("staff.ops.system.roster.queryPlaceholder")}
              className="w-56"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="roster-status-filter">
              {t("staff.ops.system.roster.statusFilter")}
            </Label>
            <select
              id="roster-status-filter"
              name="status"
              defaultValue={status ?? ""}
              className={nativeSelectClass}
            >
              <option value="">{t("staff.ops.system.roster.statusAll")}</option>
              <option value="unregistered">
                {t("staff.ops.system.roster.statusUnregistered")}
              </option>
              <option value="registered">
                {t("staff.ops.system.roster.statusRegistered")}
              </option>
            </select>
          </div>
          <Button type="submit" variant="outline">
            {t("staff.ops.common.search")}
          </Button>
        </form>
        {!roster.ok ? (
          <LoadError error={roster.error} />
        ) : roster.data.length === 0 ? (
          <OpsNotice>{t("staff.ops.system.roster.statusEmpty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.studentNo")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.name")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.dept")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.email")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.invites")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.lastInvited")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.registered")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.requested")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {roster.data.map((r) => (
                  <TableRow key={r.student_no}>
                    <TableHead
                      scope="row"
                      className="font-mono text-xs font-normal"
                    >
                      {r.student_no}
                    </TableHead>
                    <TableCell>{r.name}</TableCell>
                    <TableCell>{r.dept}</TableCell>
                    <TableCell className="text-xs">
                      {r.email_masked ?? t("staff.ops.common.dash")}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {t("staff.ops.system.roster.inviteCount", {
                        count: r.invite_count,
                      })}
                    </TableCell>
                    <TableCell className="text-xs">
                      <KstTime value={r.last_invited_at} short />
                    </TableCell>
                    <TableCell className="text-xs">
                      <KstTime value={r.registered_at} short />
                    </TableCell>
                    <TableCell className="text-xs">
                      <KstTime value={r.invite_requested_at} short />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>

      <OpsSection
        id="no-response"
        title={t("staff.ops.system.roster.noResponseTitle")}
        description={t("staff.ops.system.roster.noResponseDescription")}
      >
        {!noResponse.ok ? (
          <LoadError error={noResponse.error} />
        ) : noResponse.data.length === 0 ? (
          <OpsNotice>{t("staff.ops.system.roster.noResponseEmpty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.studentNo")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.name")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.dept")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.email")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.invites")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.lastInvited")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {noResponse.data.map((r) => (
                  <TableRow key={r.student_no}>
                    <TableHead
                      scope="row"
                      className="font-mono text-xs font-normal"
                    >
                      {r.student_no}
                    </TableHead>
                    <TableCell>{r.name}</TableCell>
                    <TableCell>{r.dept}</TableCell>
                    <TableCell className="text-xs">
                      {r.email_masked ?? t("staff.ops.common.dash")}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {t("staff.ops.system.roster.inviteCount", {
                        count: r.invite_count,
                      })}
                    </TableCell>
                    <TableCell className="text-xs">
                      <KstTime value={r.last_invited_at} short />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>
    </>
  );
}

// ─────────────── 운영: 가입 승인 ───────────────

async function RegistrationsTab() {
  const res = await load(listPendingRegistrations);
  return (
    <OpsSection
      id="registrations"
      title={t("staff.ops.system.registrations.title")}
      description={t("staff.ops.system.registrations.description")}
    >
      {!res.ok ? (
        <LoadError error={res.error} />
      ) : res.data.length === 0 ? (
        <OpsNotice>{t("staff.ops.system.registrations.empty")}</OpsNotice>
      ) : (
        <ul className="flex flex-col gap-3">
          {res.data.map((r) => (
            <RegistrationRow key={r.user_id} registration={r} />
          ))}
        </ul>
      )}
    </OpsSection>
  );
}

// ─────────────── 운영: 상담사·학과 ───────────────

async function CounselorsTab() {
  const [staff, depts, queue] = await Promise.all([
    load(listStaffUsers),
    load(listDepartments),
    load(listReassignmentQueue),
  ]);
  if (!staff.ok) return <LoadError error={staff.error} />;
  if (!depts.ok) return <LoadError error={depts.error} />;
  return (
    <>
      <CounselorsPanel staff={staff.data} departments={depts.data} />
      <OpsSection
        id="reassign"
        title={t("staff.ops.system.counselors.reassignTitle")}
        description={t("staff.ops.system.counselors.reassignDescription")}
      >
        {!queue.ok ? (
          <LoadError error={queue.error} />
        ) : queue.data.length === 0 ? (
          <OpsNotice>
            {t("staff.ops.system.counselors.reassignEmpty")}
          </OpsNotice>
        ) : (
          <ReassignPanel
            queue={queue.data}
            counselors={staff.data
              .filter((s) => s.role === "counselor" && s.is_active)
              .map((s) => ({ id: s.id, name: s.name ?? s.email ?? s.id }))}
          />
        )}
      </OpsSection>
    </>
  );
}

// ─────────────── 운영: 규칙 설정값 ───────────────

async function SettingsTab() {
  const res = await load(listSettings);
  return (
    <OpsSection
      id="settings"
      title={t("staff.ops.system.settings.title")}
      description={t("staff.ops.system.settings.description")}
    >
      {!res.ok ? (
        <LoadError error={res.error} />
      ) : res.data.length === 0 ? (
        <OpsNotice>{t("staff.ops.system.settings.empty")}</OpsNotice>
      ) : (
        <ul className="flex flex-col gap-3">
          {res.data.map((s) => (
            <li
              key={s.key}
              className="flex flex-col gap-2 rounded-lg border p-4"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-mono text-sm font-semibold">{s.key}</h3>
                <span className="text-xs text-muted-foreground">
                  {s.updated_by_name ?? t("staff.ops.common.dash")} ·{" "}
                  <KstTime value={s.updated_at} short />
                </span>
              </div>
              {s.description ? (
                <p className="text-sm text-muted-foreground">{s.description}</p>
              ) : null}
              <SettingForm settingKey={s.key} value={s.value} />
            </li>
          ))}
        </ul>
      )}
    </OpsSection>
  );
}
