/**
 * 시스템 메뉴 > 운영 고도화(X14) 탭. /staff/system?tab=advanced&section=<이름>
 * 관리자 확인은 /staff/system 화면(SystemContent)이 먼저 하고, RPC가 다시 확인한다.
 */
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  OpsNotice,
  OpsSection,
  TabLinks,
  TableWrap,
  nativeSelectClass,
} from "@/components/staff-ops/ui";
import {
  getOpsSettings,
  getSystemStatus,
  listBouncedAddresses,
  listChangelog,
  listCleanupRuns,
  listMailQueue,
  listNotices,
  listTemplateOverrides,
  type MailFilter,
} from "@/lib/data/ext-ops";
import { kstDateKey } from "@/lib/datetime";
import { activeCalendarKeys, isCheckinPaused } from "@/lib/ext-ops/calendar";
import { t, type MessageKey } from "@/lib/i18n";
import { JOB_NAMES } from "@/lib/jobs/registry";
import { TEMPLATES, renderEmail } from "@/lib/notify/templates";
import { RerunJobButton } from "../system-client";
import {
  CalendarForm,
  ChangelogForm,
  DeleteNoticeButton,
  MaintenanceForm,
  NoticeDialog,
  QueueToggle,
  RequeueButton,
  TemplateDialog,
  ViewAsForm,
} from "./ext-ops-client";

type SearchParams = Record<string, string | string[] | undefined>;

export const EXT_OPS_SECTIONS = [
  "status",
  "maintenance",
  "mail",
  "notices",
  "templates",
  "calendar",
  "cleanup",
  "changelog",
  "viewAs",
] as const;
export type ExtOpsSection = (typeof EXT_OPS_SECTIONS)[number];

function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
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

export function ExtOpsTab({ sp }: { sp: SearchParams }) {
  const param = one(sp.section);
  const section: ExtOpsSection = (
    EXT_OPS_SECTIONS as readonly string[]
  ).includes(param)
    ? (param as ExtOpsSection)
    : "status";
  return (
    <>
      <TabLinks
        label={t("staff.extops.sections.label")}
        current={section}
        size="sm"
        items={EXT_OPS_SECTIONS.map((value) => ({
          value,
          href: `/staff/system?tab=advanced&section=${value}`,
          label: t(`staff.extops.sections.${value}`),
        }))}
      />
      <div className="flex flex-col gap-8">
        {section === "status" ? <StatusSection /> : null}
        {section === "maintenance" ? <MaintenanceSection /> : null}
        {section === "mail" ? <MailSection sp={sp} /> : null}
        {section === "notices" ? <NoticesSection /> : null}
        {section === "templates" ? <TemplatesSection /> : null}
        {section === "calendar" ? <CalendarSection /> : null}
        {section === "cleanup" ? <CleanupSection /> : null}
        {section === "changelog" ? <ChangelogSection /> : null}
        {section === "viewAs" ? <ViewAsSection /> : null}
      </div>
    </>
  );
}

// ─────────────── 시스템 상태 ───────────────

function Stat({
  label,
  children,
  warn = false,
}: {
  label: string;
  children: React.ReactNode;
  warn?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={warn ? "font-semibold text-destructive" : "font-medium"}>
        {children}
      </dd>
    </div>
  );
}

function Card({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-4">
      <h3 className="font-semibold">{title}</h3>
      <dl className="flex flex-col gap-1.5">{children}</dl>
    </div>
  );
}

const count = (n: number) => t("staff.extops.status.count", { count: n });

async function StatusSection() {
  const res = await load(getSystemStatus);
  if (!res.ok) return <LoadError error={res.error} />;
  const s = res.data;
  const jobs = JOB_NAMES.map(
    (name) =>
      s.jobs.find((j) => j.job_name === name) ?? {
        job_name: name,
        last_run_at: null,
        last_success_at: null,
        last_error_at: null,
        last_error: null,
        errors_recent: 0,
        running: false,
      },
  );
  return (
    <OpsSection
      id="status"
      title={t("staff.extops.status.title")}
      description={t("staff.extops.status.description")}
    >
      <p className="text-xs text-muted-foreground">
        <KstTime value={s.checked_at} /> ·{" "}
        {t("staff.extops.status.window", { hours: s.window_hours })}
      </p>
      <div className="grid gap-3 md:grid-cols-3">
        <Card title={t("staff.extops.status.db")}>
          <Stat label={t("staff.extops.status.db")}>
            <Badge variant="outline">{t("staff.extops.status.dbOk")}</Badge>
          </Stat>
          <Stat label={t("staff.extops.status.dbLastWrite")}>
            <KstTime value={s.db.last_write_at} short />
          </Stat>
        </Card>
        <Card title={t("staff.extops.status.mail")}>
          <Stat label={t("staff.extops.status.mailLastSent")}>
            <KstTime value={s.mail.last_sent_at} short />
          </Stat>
          <Stat label={t("staff.extops.status.mailSentRecent")}>
            {count(s.mail.sent_recent)}
          </Stat>
          <Stat
            label={t("staff.extops.status.mailFailed")}
            warn={s.mail.failed_recent > 0}
          >
            {count(s.mail.failed_recent)}
          </Stat>
          <Stat
            label={t("staff.extops.status.mailBounced")}
            warn={s.mail.bounced_recent > 0}
          >
            {count(s.mail.bounced_recent)}
          </Stat>
          <Stat label={t("staff.extops.status.mailPending")}>
            {count(s.mail.pending)}
          </Stat>
          <Stat
            label={t("staff.extops.status.mailOverdue")}
            warn={s.mail.overdue > 0}
          >
            {count(s.mail.overdue)}
          </Stat>
        </Card>
        <Card title={t("staff.extops.status.ai")}>
          <Stat label={t("staff.extops.status.aiLastCall")}>
            <KstTime value={s.ai.last_call_at} short />
          </Stat>
          <Stat label={t("staff.extops.status.aiCalls")}>
            {count(s.ai.calls_recent)}
          </Stat>
          <Stat label={t("staff.extops.status.aiTokens")}>
            {s.ai.tokens_recent.toLocaleString("ko-KR")}
          </Stat>
          <p className="text-xs text-muted-foreground">
            {t("staff.extops.status.aiSwitches", {
              summary: s.ai.summary_enabled
                ? t("staff.extops.status.on")
                : t("staff.extops.status.off"),
              reason: s.ai.reason_enabled
                ? t("staff.extops.status.on")
                : t("staff.extops.status.off"),
            })}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("staff.extops.status.aiErrorsNote")}
          </p>
        </Card>
      </div>
      {s.mail.overdue > 0 ? (
        <OpsNotice tone="error">
          {t("staff.extops.status.mailOverdueWarn")}
        </OpsNotice>
      ) : null}
      <h3 className="mt-2 font-semibold">{t("staff.extops.status.jobs")}</h3>
      <TableWrap>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">
                {t("staff.extops.status.col.job")}
              </TableHead>
              <TableHead scope="col">
                {t("staff.extops.status.col.lastRun")}
              </TableHead>
              <TableHead scope="col">
                {t("staff.extops.status.col.lastSuccess")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("staff.extops.status.col.errors")}
              </TableHead>
              <TableHead scope="col">
                {t("staff.extops.status.col.lastError")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs.map((j) => (
              <TableRow key={j.job_name}>
                <TableHead
                  scope="row"
                  className="font-mono text-xs font-normal"
                >
                  {j.job_name}
                  {j.running ? (
                    <Badge variant="secondary" className="ml-2">
                      {t("staff.extops.status.running")}
                    </Badge>
                  ) : null}
                </TableHead>
                <TableCell className="text-xs">
                  {j.last_run_at ? (
                    <KstTime value={j.last_run_at} short />
                  ) : (
                    t("staff.extops.status.neverRun")
                  )}
                </TableCell>
                <TableCell className="text-xs">
                  <KstTime value={j.last_success_at} short />
                </TableCell>
                <TableCell
                  className={
                    j.errors_recent > 0
                      ? "text-right font-semibold text-destructive tabular-nums"
                      : "text-right tabular-nums"
                  }
                >
                  {j.errors_recent}
                </TableCell>
                <TableCell className="max-w-80 text-xs break-all whitespace-normal text-muted-foreground">
                  {j.last_error ?? t("staff.extops.common.dash")}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableWrap>
    </OpsSection>
  );
}

// ─────────────── 점검 모드·대기열 ───────────────

async function MaintenanceSection() {
  const res = await load(getOpsSettings);
  if (!res.ok) return <LoadError error={res.error} />;
  const { maintenance, queue, queueEnabled } = res.data;
  const n = (k: string, d: number) =>
    typeof queue[k] === "number" ? (queue[k] as number) : d;
  return (
    <>
      <OpsSection
        id="maintenance"
        title={t("staff.extops.maintenance.title")}
        description={t("staff.extops.maintenance.description")}
      >
        <p className="text-sm">
          {t("staff.extops.maintenance.current")}:{" "}
          <Badge
            variant={maintenance.scope === "off" ? "outline" : "destructive"}
          >
            {t(`staff.extops.maintenance.scope.${maintenance.scope}`)}
          </Badge>
        </p>
        <MaintenanceForm
          scope={maintenance.scope}
          message={maintenance.message}
          endsAt={maintenance.endsAt}
        />
      </OpsSection>
      <OpsSection
        id="queue"
        title={t("staff.extops.queue.title")}
        description={t("staff.extops.queue.description", {
          batch: n("batch_size", 50),
          interval: n("interval_seconds", 30),
          pass: n("pass_minutes", 20),
        })}
      >
        <p className="text-sm">
          {t("staff.extops.queue.state", {
            state: queueEnabled
              ? t("staff.extops.queue.on")
              : t("staff.extops.queue.off"),
          })}
        </p>
        <QueueToggle enabled={queueEnabled} />
        <p className="text-xs text-muted-foreground">
          {t("staff.extops.queue.restartNote")}
        </p>
      </OpsSection>
    </>
  );
}

// ─────────────── 메일 발송 큐 ───────────────

const MAIL_FILTERS = ["all", "pending", "failed", "bounced"] as const;

function notificationTypeLabel(type: string): string {
  return Object.hasOwn(TEMPLATES, type) ? `${TEMPLATES[type].event}` : type;
}

async function MailSection({ sp }: { sp: SearchParams }) {
  const raw = one(sp.mail);
  const filterKey = (MAIL_FILTERS as readonly string[]).includes(raw)
    ? (raw as (typeof MAIL_FILTERS)[number])
    : "all";
  const filter: MailFilter = filterKey === "all" ? null : filterKey;
  const [queue, bounced] = await Promise.all([
    load(() => listMailQueue(filter)),
    load(listBouncedAddresses),
  ]);
  return (
    <>
      <OpsSection
        id="mail"
        title={t("staff.extops.mail.title")}
        description={t("staff.extops.mail.description")}
      >
        <form method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="tab" value="advanced" />
          <input type="hidden" name="section" value="mail" />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="mail-filter" className="text-sm font-medium">
              {t("staff.extops.mail.filterLabel")}
            </label>
            <select
              id="mail-filter"
              name="mail"
              defaultValue={filterKey}
              className={nativeSelectClass}
            >
              {MAIL_FILTERS.map((f) => (
                <option key={f} value={f}>
                  {t(`staff.extops.mail.filter.${f}`)}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" variant="outline">
            {t("staff.ops.common.search")}
          </Button>
        </form>
        {!queue.ok ? (
          <LoadError error={queue.error} />
        ) : queue.data.length === 0 ? (
          <OpsNotice>{t("staff.extops.mail.empty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("staff.extops.mail.col.user")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.extops.mail.col.type")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.extops.mail.col.status")}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t("staff.extops.mail.col.retry")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.extops.mail.col.scheduled")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.extops.mail.col.action")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {queue.data.map((r) => (
                  <TableRow key={r.id}>
                    <TableHead scope="row" className="font-normal">
                      <span className="block">
                        {r.user_name ?? t("staff.extops.common.dash")}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {r.email_masked ?? t("staff.extops.common.dash")}
                      </span>
                    </TableHead>
                    <TableCell className="text-xs">
                      <span className="block">
                        {notificationTypeLabel(r.type)}
                      </span>
                      <span className="block font-mono text-muted-foreground">
                        {r.type}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <Badge
                          variant={
                            r.status === "failed" ? "destructive" : "secondary"
                          }
                        >
                          {r.bounced_at
                            ? t("staff.extops.mail.bounced")
                            : t(`staff.extops.mail.status.${r.status}`)}
                        </Badge>
                        {r.status_reason ? (
                          <span className="font-mono text-xs break-all text-muted-foreground">
                            {r.status_reason}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.retry_count}
                    </TableCell>
                    <TableCell className="text-xs">
                      <KstTime value={r.scheduled_at} short />
                    </TableCell>
                    <TableCell>
                      {r.status === "failed" ? (
                        <RequeueButton id={r.id} />
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>
      <OpsSection
        id="send-now"
        title={t("staff.extops.mail.sendNowTitle")}
        description={t("staff.extops.mail.sendNowHint")}
      >
        <div>
          <RerunJobButton jobName="send_due_notifications" />
        </div>
      </OpsSection>
      <OpsSection
        id="bounced"
        title={t("staff.extops.mail.bouncedTitle")}
        description={t("staff.extops.mail.bouncedDescription")}
      >
        {!bounced.ok ? (
          <LoadError error={bounced.error} />
        ) : bounced.data.length === 0 ? (
          <OpsNotice>{t("staff.extops.mail.bouncedEmpty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("staff.extops.mail.col.user")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.extops.mail.col.email")}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t("staff.extops.mail.bounceCount")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.extops.mail.lastBounced")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.extops.mail.col.reason")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bounced.data.map((b) => (
                  <TableRow key={b.user_id}>
                    <TableHead scope="row" className="font-normal">
                      {b.user_name ?? t("staff.extops.common.dash")}
                      {b.needs_check ? (
                        <Badge variant="destructive" className="ml-2">
                          {t("staff.extops.mail.needsCheck")}
                        </Badge>
                      ) : null}
                    </TableHead>
                    <TableCell className="text-xs">
                      {b.email_masked ?? t("staff.extops.common.dash")}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {b.bounce_count}
                    </TableCell>
                    <TableCell className="text-xs">
                      <KstTime value={b.last_bounced_at} short />
                    </TableCell>
                    <TableCell className="font-mono text-xs break-all">
                      {b.last_reason ?? t("staff.extops.common.dash")}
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

// ─────────────── 공지 배너 ───────────────

function noticeState(starts: string, ends: string, now: number) {
  if (Date.parse(ends) <= now) return "ended" as const;
  if (Date.parse(starts) > now) return "scheduled" as const;
  return "active" as const;
}

async function NoticesSection() {
  const res = await load(listNotices);
  const now = new Date().getTime();
  return (
    <OpsSection
      id="notices"
      title={t("staff.extops.notices.title")}
      description={t("staff.extops.notices.description")}
      actions={<NoticeDialog notice={null} />}
    >
      <p className="text-xs text-muted-foreground">
        {t("staff.extops.common.kstNote")}
      </p>
      {!res.ok ? (
        <LoadError error={res.error} />
      ) : res.data.length === 0 ? (
        <OpsNotice>{t("staff.extops.notices.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.extops.notices.col.body")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.extops.notices.col.audience")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.extops.notices.col.period")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.extops.notices.col.state")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.extops.notices.col.action")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {res.data.map((n) => {
                const state = noticeState(n.starts_at, n.ends_at, now);
                return (
                  <TableRow key={n.id}>
                    <TableHead
                      scope="row"
                      className="max-w-96 font-normal whitespace-normal"
                    >
                      {n.tone === "warning" ? (
                        <Badge variant="destructive" className="mr-2">
                          {t("staff.extops.notices.toneOptions.warning")}
                        </Badge>
                      ) : null}
                      {n.body}
                    </TableHead>
                    <TableCell className="text-xs">
                      {t(`staff.extops.notices.audienceOptions.${n.audience}`)}
                    </TableCell>
                    <TableCell className="text-xs">
                      <KstTime value={n.starts_at} short /> ~{" "}
                      <KstTime value={n.ends_at} short />
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={state === "active" ? "default" : "outline"}
                      >
                        {t(`staff.extops.notices.state.${state}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <NoticeDialog
                          notice={{
                            id: n.id,
                            body: n.body,
                            audience: n.audience,
                            tone: n.tone,
                            starts_at: n.starts_at,
                            ends_at: n.ends_at,
                          }}
                        />
                        <DeleteNoticeButton id={n.id} />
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

// ─────────────── 알림 문구 ───────────────

/** 코드 템플릿의 제목·본문 (예시 값으로 그려 편집 시작점으로 쓴다) */
function codeTemplate(type: string): { subject: string; body: string } {
  const email = renderEmail(
    type,
    {},
    { appUrl: "https://example.test", recipientRole: TEMPLATES[type].audience },
  );
  const lines = email.text.split("\n");
  const footerAt = lines.lastIndexOf("—");
  const body = (footerAt > 0 ? lines.slice(0, footerAt) : lines)
    .join("\n")
    .trim();
  return { subject: email.subject, body };
}

async function TemplatesSection() {
  const res = await load(listTemplateOverrides);
  const types = Object.keys(TEMPLATES).sort();
  return (
    <OpsSection
      id="templates"
      title={t("staff.extops.templates.title")}
      description={t("staff.extops.templates.description")}
    >
      <p className="text-xs text-muted-foreground">
        {t("staff.extops.templates.varsHint")}
      </p>
      {!res.ok ? (
        <LoadError error={res.error} />
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.extops.templates.col.event")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.extops.templates.col.type")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.extops.templates.col.audience")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.extops.templates.col.state")}
                </TableHead>
                <TableHead scope="col">
                  <span className="sr-only">
                    {t("staff.extops.templates.edit")}
                  </span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {types.map((type) => {
                const def = TEMPLATES[type];
                const custom = res.data.find((o) => o.type === type);
                const code = codeTemplate(type);
                return (
                  <TableRow key={type}>
                    <TableHead scope="row" className="font-normal">
                      {def.event}
                    </TableHead>
                    <TableCell className="font-mono text-xs">{type}</TableCell>
                    <TableCell className="text-xs">
                      {t(`staff.extops.templates.audience.${def.audience}`)}
                    </TableCell>
                    <TableCell>
                      {custom ? (
                        <div className="flex flex-col items-start gap-1">
                          <Badge>
                            {t("staff.extops.templates.state.custom")}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {custom.updated_by_name ??
                              t("staff.extops.common.dash")}{" "}
                            · <KstTime value={custom.updated_at} short />
                          </span>
                        </div>
                      ) : (
                        <Badge variant="outline">
                          {t("staff.extops.templates.state.code")}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <TemplateDialog
                        type={type}
                        subject={custom?.subject ?? code.subject}
                        body={custom?.body ?? code.body}
                        codeSubject={code.subject}
                        customized={!!custom}
                      />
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

// ─────────────── 연간 운영 캘린더 ───────────────

async function CalendarSection() {
  const res = await load(getOpsSettings);
  if (!res.ok) return <LoadError error={res.error} />;
  const cal = res.data.calendar;
  const now = new Date();
  const active = activeCalendarKeys(cal, now);
  return (
    <OpsSection
      id="calendar"
      title={t("staff.extops.calendar.title")}
      description={t("staff.extops.calendar.description")}
    >
      {isCheckinPaused(cal, now) ? (
        <OpsNotice>{t("staff.extops.calendar.pauseNow")}</OpsNotice>
      ) : null}
      {active.length > 0 ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          {t("staff.extops.calendar.today")}:
          {active.map((k) => (
            <Badge key={k} variant="secondary">
              {t(`staff.extops.calendar.items.${k}.when`)}
            </Badge>
          ))}
        </p>
      ) : null}
      <CalendarForm calendar={cal} />
    </OpsSection>
  );
}

// ─────────────── 데이터 정리 ───────────────

function cleanupDetail(detail: Record<string, unknown> | null): string[] {
  const result = (detail?.result ?? null) as Record<string, unknown> | null;
  if (!result) return [];
  return (
    [
      "used_links_cleared",
      "requests_closed",
      "requests_deleted",
      "queue_tickets_deleted",
    ] as const
  )
    .filter((k) => typeof result[k] === "number" && (result[k] as number) > 0)
    .map((k) =>
      t(`staff.extops.cleanup.detail.${k}` as MessageKey, {
        count: result[k] as number,
      }),
    );
}

async function CleanupSection() {
  const res = await load(listCleanupRuns);
  return (
    <OpsSection
      id="cleanup"
      title={t("staff.extops.cleanup.title")}
      description={t("staff.extops.cleanup.description")}
      actions={
        <div className="flex flex-wrap gap-2">
          <RerunJobButton jobName="purge_expired_invites" />
        </div>
      }
    >
      {!res.ok ? (
        <LoadError error={res.error} />
      ) : res.data.length === 0 ? (
        <OpsNotice>{t("staff.extops.cleanup.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.extops.cleanup.col.job")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.extops.cleanup.col.startedAt")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.extops.cleanup.col.processed")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.extops.cleanup.col.result")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {res.data.map((r) => (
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
                  <TableCell className="text-right tabular-nums">
                    {r.processed_count}
                  </TableCell>
                  <TableCell className="text-xs whitespace-normal">
                    {r.error ? (
                      <span className="text-destructive">
                        {t("staff.extops.cleanup.failed", { error: r.error })}
                      </span>
                    ) : (
                      <span className="flex flex-col gap-0.5">
                        <span>{t("staff.extops.cleanup.ok")}</span>
                        {cleanupDetail(r.detail).map((line) => (
                          <span key={line} className="text-muted-foreground">
                            {line}
                          </span>
                        ))}
                      </span>
                    )}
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

// ─────────────── 변경 내역 ───────────────

async function ChangelogSection() {
  const res = await load(listChangelog);
  return (
    <>
      <OpsSection
        id="changelog"
        title={t("staff.extops.changelog.title")}
        description={t("staff.extops.changelog.description")}
      >
        {!res.ok ? (
          <LoadError error={res.error} />
        ) : res.data.length === 0 ? (
          <OpsNotice>{t("staff.extops.changelog.empty")}</OpsNotice>
        ) : (
          <ol className="flex flex-col gap-3">
            {res.data.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-1 rounded-lg border p-4"
              >
                <div className="flex flex-wrap items-baseline gap-2">
                  <Badge variant="outline" className="font-mono">
                    {c.version}
                  </Badge>
                  <h3 className="font-semibold">{c.title}</h3>
                  <time
                    dateTime={c.released_on}
                    className="text-xs text-muted-foreground"
                  >
                    {c.released_on}
                  </time>
                </div>
                {c.body ? (
                  <p className="text-sm whitespace-pre-line text-muted-foreground">
                    {c.body}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </OpsSection>
      <OpsSection
        id="changelog-add"
        title={t("staff.extops.changelog.addTitle")}
      >
        <ChangelogForm today={kstDateKey(new Date())} />
      </OpsSection>
    </>
  );
}

// ─────────────── 졸업생 화면 보기 ───────────────

function ViewAsSection() {
  return (
    <OpsSection
      id="view-as"
      title={t("staff.extops.viewAs.title")}
      description={t("staff.extops.viewAs.description")}
    >
      <ViewAsForm />
    </OpsSection>
  );
}
