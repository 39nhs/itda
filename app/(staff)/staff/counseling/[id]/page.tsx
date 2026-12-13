import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CounselBriefingCard } from "@/components/ext-ai/counsel-briefing-card";
import { InterviewEvalSection } from "@/components/documents/interview-eval-section";
import { Badge } from "@/components/ui/badge";
import {
  KstTime,
  LoadingNotice,
  Notice,
  PageHeader,
  Section,
} from "@/components/staff-core/ui";
import {
  COUNSELING_CHANNEL,
  COUNSELING_KIND,
  COUNSELING_STATUS,
} from "@/lib/codes";
import { formatKstDateTime, formatKstShort, kstDateKey } from "@/lib/datetime";
import {
  loadAiQuota,
  loadCounselingSession,
  loadMySchedule,
  type CounselingSession,
  type MySchedule,
  type ScheduleSession,
} from "@/lib/data/staff-core";
import { t, type MessageKey } from "@/lib/i18n";
import { isUuid } from "@/lib/security/validation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { cn } from "@/lib/utils";
import { CounselingEditor } from "./editor";
import {
  ApprovalButtons,
  CloseSlotButton,
  NoShowButton,
  OpenSlotsForm,
  StopRuleButton,
} from "./schedule-client";

const title = t("staff.pages.counseling.title");

export const metadata: Metadata = { title };

/** "/staff/counseling/schedule"은 상담 없이 "내 일정" 탭만 연다 */
const SCHEDULE_ID = "schedule";

type SearchParams = Record<string, string | string[] | undefined>;

export default function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-6">
      <PageHeader title={title} />
      <Suspense fallback={<LoadingNotice />}>
        <CounselingContent params={params} searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function CounselingContent({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  await connection();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!isSupabaseConfigured())
    return <Notice>{t("staff.core.common.notConfigured")}</Notice>;

  const hasSession = id !== SCHEDULE_ID && isUuid(id);
  const tab = !hasSession || sp.tab === "schedule" ? "schedule" : "record";
  const now = new Date();

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label={t("staff.pages.counseling.title")}>
        <ul className="flex gap-1 border-b">
          <TabLink
            href={hasSession ? `/staff/counseling/${id}` : null}
            active={tab === "record"}
            label={t("staff.core.counseling.tabs.record")}
          />
          <TabLink
            href={
              hasSession
                ? `/staff/counseling/${id}?tab=schedule`
                : `/staff/counseling/${SCHEDULE_ID}`
            }
            active={tab === "schedule"}
            label={t("staff.core.counseling.tabs.schedule")}
          />
        </ul>
      </nav>
      {tab === "record" && hasSession && <CounselBriefingCard sessionId={id} />}
      {tab === "record" ? (
        <RecordTab sessionId={id} now={now} />
      ) : (
        <ScheduleTab now={now} />
      )}
      <p className="text-xs text-muted-foreground">
        {t("staff.core.common.kst")}
      </p>
    </div>
  );
}

function TabLink({
  href,
  active,
  label,
}: {
  href: string | null;
  active: boolean;
  label: string;
}) {
  const cls = cn(
    "inline-flex min-h-10 items-center border-b-2 px-3 text-sm font-medium",
    active
      ? "border-primary text-foreground"
      : "border-transparent text-muted-foreground hover:text-foreground",
  );
  return (
    <li>
      {href ? (
        <Link
          href={href}
          aria-current={active ? "page" : undefined}
          className={cls}
        >
          {label}
        </Link>
      ) : (
        <span aria-disabled className={cn(cls, "opacity-50")}>
          {label}
        </span>
      )}
    </li>
  );
}

async function RecordTab({ sessionId, now }: { sessionId: string; now: Date }) {
  let s: CounselingSession | null;
  try {
    s = await loadCounselingSession(sessionId);
  } catch (e) {
    unstable_rethrow(e);
    return <Notice tone="error">{t("staff.core.common.loadFailed")}</Notice>;
  }
  if (!s) return <Notice>{t("staff.core.counseling.notFound")}</Notice>;
  const quota = s.isAssigned ? await loadAiQuota() : null;
  const started = s.scheduledAt
    ? Date.parse(s.scheduledAt) <= now.getTime()
    : false;
  const name = s.graduateName ?? t("staff.core.dashboard.table.noName");

  return (
    <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
      <Section id="session-info" title={name} className="h-fit">
        <dl className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">
            {t("staff.core.counseling.info.graduate")}
          </dt>
          <dd>
            <Link
              href={`/staff/graduates/${s.graduateId}`}
              className="text-primary underline-offset-4 hover:underline"
            >
              {name}
            </Link>
          </dd>
          <dt className="text-muted-foreground">
            {t("staff.core.counseling.info.scheduledAt")}
          </dt>
          <dd>
            {s.scheduledAt ? (
              <KstTime value={s.scheduledAt} format={formatKstDateTime} />
            ) : (
              "-"
            )}
          </dd>
          <dt className="text-muted-foreground">
            {t("staff.core.counseling.info.channel")}
          </dt>
          <dd>{(s.channel && COUNSELING_CHANNEL.label(s.channel)) ?? "-"}</dd>
          <dt className="text-muted-foreground">
            {t("staff.core.counseling.info.kind")}
          </dt>
          <dd>{(s.kind && COUNSELING_KIND.label(s.kind)) ?? "-"}</dd>
          <dt className="text-muted-foreground">
            {t("staff.core.counseling.info.status")}
          </dt>
          <dd className="flex flex-wrap gap-1">
            <Badge variant="secondary">
              {COUNSELING_STATUS.label(s.status) ?? s.status}
            </Badge>
            {s.approvalPending && (
              <Badge variant="outline">
                {t("staff.core.counseling.info.approvalPending")}
              </Badge>
            )}
          </dd>
          {s.question && (
            <>
              <dt className="text-muted-foreground">
                {t("staff.core.counseling.info.question")}
              </dt>
              <dd className="whitespace-pre-wrap">{s.question}</dd>
            </>
          )}
        </dl>
        {s.isAssigned && s.approvalPending && (
          <ApprovalButtons sessionId={s.id} name={name} />
        )}
        {s.isAssigned && s.status === "booked" && started && (
          <NoShowButton sessionId={s.id} />
        )}
        {s.aiSummary && (
          <div className="flex flex-col gap-2 rounded-lg bg-muted p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-medium">
                {t("staff.core.counseling.ai.savedSummary")}
              </h3>
              <Badge variant="outline">
                {t("staff.core.common.aiWritten")}
              </Badge>
            </div>
            <ul className="list-disc pl-5">
              {s.aiSummary.summary.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
            {s.aiSummary.nextActions.length > 0 && (
              <>
                <h4 className="font-medium">
                  {t("staff.core.counseling.ai.nextActionsTitle")}
                </h4>
                <ul className="list-disc pl-5">
                  {s.aiSummary.nextActions.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </>
            )}
            {s.aiSummary.confirmedAt && (
              <p className="text-xs text-muted-foreground">
                {t("staff.core.counseling.ai.confirmedAt", {
                  at: formatKstShort(s.aiSummary.confirmedAt),
                })}
              </p>
            )}
          </div>
        )}
      </Section>

      <Section id="note-title" title={t("staff.core.counseling.note.title")}>
        {s.isAssigned ? (
          <CounselingEditor
            sessionId={s.id}
            initialNote={s.note ?? ""}
            initialNextDue={s.nextDue ?? ""}
            today={kstDateKey(now)}
            aiEnabled={quota?.enabled ?? false}
            aiRemaining={quota ? quota.remaining : null}
            aiLimit={quota ? quota.limit : null}
          />
        ) : (
          <p className="text-sm whitespace-pre-wrap">
            {s.note ?? t("staff.core.common.noData")}
          </p>
        )}
      </Section>

      {/* X6 상담사 모의면접 평가표 (모의면접 유형만) */}
      {s.kind === "mock_interview" && (
        <Suspense fallback={null}>
          <InterviewEvalSection
            sessionId={s.id}
            canEdit={s.isAssigned}
            className="xl:col-start-2"
          />
        </Suspense>
      )}
    </div>
  );
}

const WEEKDAY_KEYS: Record<number, MessageKey> = {
  1: "staff.core.counseling.weekdays.1",
  2: "staff.core.counseling.weekdays.2",
  3: "staff.core.counseling.weekdays.3",
  4: "staff.core.counseling.weekdays.4",
  5: "staff.core.counseling.weekdays.5",
  6: "staff.core.counseling.weekdays.6",
  7: "staff.core.counseling.weekdays.7",
};

async function ScheduleTab({ now }: { now: Date }) {
  let data: MySchedule;
  try {
    data = await loadMySchedule(now);
  } catch (e) {
    unstable_rethrow(e);
    return <Notice tone="error">{t("staff.core.common.loadFailed")}</Notice>;
  }
  const isCounselor = data.user.role === "counselor";
  const slotsByDay = new Map<string, typeof data.slots>();
  for (const slot of data.slots) {
    const key = kstDateKey(slot.startsAt);
    slotsByDay.set(key, [...(slotsByDay.get(key) ?? []), slot]);
  }

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <div className="flex flex-col gap-6">
        <Section
          id="approval-title"
          title={t("staff.core.counseling.approval.title")}
          description={t("staff.core.counseling.approval.description")}
        >
          {data.pendingApprovals.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("staff.core.counseling.approval.empty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {data.pendingApprovals.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-col gap-2 border-b pb-3 last:border-b-0"
                >
                  <SessionLine s={s} />
                  <ApprovalButtons
                    sessionId={s.id}
                    name={s.graduateName ?? ""}
                  />
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          id="upcoming-title"
          title={t("staff.core.counseling.upcoming.title")}
        >
          {data.upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("staff.core.counseling.upcoming.empty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {data.upcoming.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-col gap-2 border-b pb-3 last:border-b-0"
                >
                  <SessionLine s={s} />
                  {s.scheduledAt &&
                    Date.parse(s.scheduledAt) <= now.getTime() && (
                      <NoShowButton
                        sessionId={s.id}
                        label={`${s.graduateName ?? ""} ${t("staff.core.counseling.noShow.button")}`}
                      />
                    )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          id="recent-title"
          title={t("staff.core.counseling.upcoming.recent")}
        >
          {data.recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("staff.core.common.noData")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {data.recent.map((s) => (
                <li key={s.id}>
                  <SessionLine s={s} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <div className="flex flex-col gap-6">
        <Section
          id="slots-title"
          title={t("staff.core.counseling.slots.title")}
          description={t("staff.core.counseling.slots.description", {
            weeks: data.openWeeks,
          })}
        >
          <h3 className="font-medium">
            {t("staff.core.counseling.slots.rulesTitle")}
          </h3>
          {data.rules.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("staff.core.counseling.slots.rulesEmpty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {data.rules.map((r) => {
                const label = t("staff.core.counseling.slots.rule", {
                  days: r.weekdays
                    .map((d) => (WEEKDAY_KEYS[d] ? t(WEEKDAY_KEYS[d]) : d))
                    .join("·"),
                  start: r.start,
                  end: r.end,
                });
                return (
                  <li
                    key={r.id}
                    className="flex flex-wrap items-center gap-2 text-sm"
                  >
                    <span>{label}</span>
                    {r.channel && (
                      <Badge variant="secondary">
                        {COUNSELING_CHANNEL.label(r.channel)}
                      </Badge>
                    )}
                    {r.until && (
                      <span className="text-muted-foreground">
                        {t("staff.core.counseling.slots.ruleUntil", {
                          until: r.until,
                        })}
                      </span>
                    )}
                    {isCounselor && (
                      <StopRuleButton
                        ruleId={r.id}
                        label={`${label} ${t("staff.core.counseling.slots.stopRule")}`}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {isCounselor && <OpenSlotsForm />}
        </Section>

        <Section
          id="slot-list-title"
          title={t("staff.core.counseling.slots.listTitle")}
        >
          {data.slots.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("staff.core.counseling.slots.listEmpty")}
            </p>
          ) : (
            <div className="flex max-h-[32rem] flex-col gap-3 overflow-y-auto">
              {[...slotsByDay.entries()].map(([day, slots]) => (
                <div key={day} className="flex flex-col gap-1">
                  <h4 className="text-sm font-medium">{day}</h4>
                  <ul className="flex flex-col gap-1">
                    {slots.map((slot) => {
                      const when = formatKstShort(slot.startsAt);
                      return (
                        <li
                          key={slot.id}
                          className="flex flex-wrap items-center gap-2 text-sm"
                        >
                          <KstTime
                            value={slot.startsAt}
                            format={formatKstShort}
                          />
                          {slot.channel && (
                            <span>
                              {COUNSELING_CHANNEL.label(slot.channel)}
                            </span>
                          )}
                          <Badge variant={slot.booked ? "default" : "outline"}>
                            {t(
                              slot.booked
                                ? "staff.core.counseling.slots.booked"
                                : "staff.core.counseling.slots.free",
                            )}
                          </Badge>
                          <CloseSlotButton
                            slotId={slot.id}
                            booked={slot.booked}
                            label={`${when} ${t("staff.core.counseling.slots.close")}`}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}

function SessionLine({ s }: { s: ScheduleSession }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Link
        href={`/staff/counseling/${s.id}`}
        className="font-medium text-primary underline-offset-4 hover:underline"
      >
        {s.graduateName ?? t("staff.core.dashboard.table.noName")}
      </Link>
      {s.scheduledAt && (
        <KstTime value={s.scheduledAt} format={formatKstShort} />
      )}
      {s.channel && <span>{COUNSELING_CHANNEL.label(s.channel)}</span>}
      {s.kind && (
        <span className="text-muted-foreground">
          {COUNSELING_KIND.label(s.kind)}
        </span>
      )}
      <Badge variant="secondary">
        {COUNSELING_STATUS.label(s.status) ?? s.status}
      </Badge>
      {s.question && (
        <span className="w-full text-xs text-muted-foreground">
          {s.question}
        </span>
      )}
    </div>
  );
}
