import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Badge } from "@/components/ui/badge";
import { requireRole } from "@/lib/auth";
import { getCounselPageData, getRuleNumbers } from "@/lib/data/support";
import { formatKstShort } from "@/lib/datetime";
import { koT, type MessageKey, type T } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import {
  buildSlotDays,
  hasManyCounselors,
  isCounselingChannel,
  isCounselingKind,
  splitSessions,
  type MySession,
} from "@/lib/support/counsel";
import { CounselBookingForm } from "./booking-form";
import { CancelSessionButton } from "./cancel-button";
import { ContactTodayForm } from "./contact-today-form";

export const metadata: Metadata = {
  title: koT("graduate.pages.counsel.title"),
};

/** 상담 예약 (설계서 "상담 예약 상세"): 담당 상담사 빈 시간(2주), 유형·방식·사전 질문, 내 예약과 취소 */
export default async function CounselPage() {
  const t = await getT();
  return (
    <div className="flex flex-col gap-8">
      <SupportPageHeader
        title={t("graduate.pages.counsel.title")}
        intro={t("graduate.support.counsel.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={4} t={t} />}>
        <CounselContent />
      </Suspense>
    </div>
  );
}

function kindLabel(kind: string | null, t: T): string {
  return isCounselingKind(kind)
    ? t(`graduate.support.counsel.kinds.${kind}`)
    : t("graduate.support.counsel.kindUnknown");
}

function statusLabel(status: string, t: T): string {
  const key = `graduate.support.counsel.statuses.${status}`;
  return [
    "booked",
    "completed",
    "cancelled",
    "late_cancelled",
    "no_show",
  ].includes(status)
    ? t(key as MessageKey)
    : status;
}

async function CounselContent() {
  await connection();
  await requireRole(["graduate"], "/counsel");
  const t = await getT();
  const [loaded, rules] = await Promise.all([
    getCounselPageData(),
    getRuleNumbers(),
  ]);
  if (!loaded.ok)
    return <SupportLoadError messageKey={loaded.messageKey} t={t} />;

  const now = new Date();
  const { options, sessions } = loaded;
  const { upcoming, past } = splitSessions(sessions, now);

  return (
    <>
      {options.mode === "contact_today" ? (
        <SupportSection
          id="counsel-contact-today"
          title={t("graduate.support.counsel.contactToday.title")}
          description={t("graduate.support.counsel.contactToday.body")}
        >
          <ContactTodayForm />
        </SupportSection>
      ) : (
        <SupportSection
          id="counsel-book"
          title={t("graduate.support.counsel.formTitle")}
          description={`${t("graduate.support.counsel.bookingWindow", {
            weeks: rules.openWeeks,
            hours: rules.bookUntilHours,
          })} ${t("common.timezoneNote")}`}
        >
          <CounselBookingForm
            days={buildSlotDays(options.slots, now, rules.openWeeks * 7)}
            approvalRequired={options.approval_required}
            manyCounselors={hasManyCounselors(options.slots)}
          />
        </SupportSection>
      )}

      <SupportSection
        id="counsel-mine"
        title={t("graduate.support.counsel.mySessions.title")}
      >
        {sessions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("graduate.support.counsel.mySessions.empty")}
          </p>
        ) : (
          <>
            <h3 className="font-medium">
              {t("graduate.support.counsel.mySessions.upcoming")}
            </h3>
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("graduate.support.counsel.mySessions.noUpcoming")}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {upcoming.map((s) => (
                  <SessionCard
                    key={s.id}
                    session={s}
                    freeCancelHours={rules.freeCancelHours}
                    cancellable
                  />
                ))}
              </ul>
            )}
            {past.length > 0 ? (
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer items-center font-medium">
                  {t("graduate.support.counsel.mySessions.past")} ({past.length}
                  )
                </summary>
                <ul className="mt-2 flex flex-col gap-3">
                  {past.map((s) => (
                    <SessionCard
                      key={s.id}
                      session={s}
                      freeCancelHours={rules.freeCancelHours}
                    />
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )}
      </SupportSection>
    </>
  );
}

async function SessionCard({
  session,
  freeCancelHours,
  cancellable = false,
}: {
  session: MySession;
  freeCancelHours: number;
  cancellable?: boolean;
}) {
  const t = await getT();
  const when = session.scheduled_at
    ? formatKstShort(session.scheduled_at, t.locale)
    : "";
  const kind = kindLabel(session.kind, t);
  return (
    <li className="flex flex-col gap-2 rounded-xl p-4 ring-1 ring-foreground/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {session.scheduled_at ? (
          <time dateTime={session.scheduled_at} className="font-semibold">
            {when}
          </time>
        ) : null}
        <Badge variant={session.status === "booked" ? "default" : "secondary"}>
          {statusLabel(session.status, t)}
        </Badge>
      </div>
      <p className="text-sm">
        {kind}
        {isCounselingChannel(session.channel)
          ? ` · ${t(`graduate.support.counsel.channels.${session.channel}`)}`
          : ""}
        {session.counselor_name
          ? ` · ${t("graduate.support.counsel.mySessions.counselor", { name: session.counselor_name })}`
          : ""}
      </p>
      {session.question ? (
        <p className="text-sm text-muted-foreground">
          {t("graduate.support.counsel.mySessions.question", {
            question: session.question,
          })}
        </p>
      ) : null}
      {cancellable && session.scheduled_at ? (
        <div>
          <CancelSessionButton
            sessionId={session.id}
            scheduledAt={session.scheduled_at}
            summary={{ when, kind }}
            freeCancelHours={freeCancelHours}
          />
        </div>
      ) : null}
    </li>
  );
}
