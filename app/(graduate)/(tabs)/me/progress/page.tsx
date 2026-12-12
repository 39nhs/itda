import {
  Award,
  CalendarCheck,
  ClipboardList,
  FileText,
  HeartHandshake,
  MessageCircle,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { GoalCheck, WeeklyGoalPicker } from "@/components/community/goals";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { requireRole } from "@/lib/auth";
import {
  checkinStreakMonths,
  type Progress,
  type TimelineItem,
} from "@/lib/community";
import { getCommunityLimits, getMyProgress } from "@/lib/data/community";
import { formatKstDate, toKstIsoString } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const title = t("graduate.community.pages.progress");

export const metadata: Metadata = { title };

/**
 * 내 진행 (설계서 "동기부여 장치", 확장 X7): 연속 체크인, 배지 4개, 이번 주 할 일, 상담사 응원 메시지, 내가 한 일 타임라인.
 * 다른 졸업생과 견주는 값과 미취업 기간은 보여 주지 않는다.
 */
export default function ProgressPage() {
  return (
    <div className="flex flex-col gap-6">
      <SupportPageHeader
        title={title}
        intro={t("graduate.community.progress.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={4} />}>
        <ProgressContent />
      </Suspense>
    </div>
  );
}

async function ProgressContent() {
  await connection();
  await requireRole(["graduate"], "/me/progress");
  let progress: Progress;
  let goalMax: number;
  try {
    const [p, limits] = await Promise.all([
      getMyProgress(50),
      getCommunityLimits(),
    ]);
    progress = p;
    goalMax = limits.weeklyGoalMax;
  } catch {
    return (
      <SupportLoadError messageKey="graduate.community.common.loadError" />
    );
  }
  const streak = checkinStreakMonths(progress.checkin_months, new Date());

  return (
    <>
      {streak > 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("graduate.community.streak.months", { count: streak })}
        </p>
      ) : null}

      <SupportSection
        id="progress-badges"
        title={t("graduate.community.progress.badges.title")}
      >
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {progress.badges.map((b) => {
            const earned = b.earned_at !== null;
            return (
              <li
                key={b.code}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-xl border p-3 text-center",
                  earned ? "border-primary/40 bg-primary/5" : "opacity-60",
                )}
              >
                <Award
                  aria-hidden
                  className={cn(
                    "size-6",
                    earned ? "text-primary" : "text-muted-foreground",
                  )}
                />
                <span className="text-sm font-semibold">
                  {t(`graduate.community.progress.badges.${b.code}`)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {b.earned_at ? (
                    <time dateTime={toKstIsoString(b.earned_at)}>
                      {formatKstDate(b.earned_at)}
                    </time>
                  ) : (
                    t("graduate.community.progress.badges.notYet")
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </SupportSection>

      {progress.pending_check ? (
        <div className="rounded-xl border p-5">
          <GoalCheck week={progress.pending_check} />
        </div>
      ) : null}

      <WeeklyGoalPicker
        initial={{ current: progress.current_goals, max: goalMax }}
      />

      {progress.cheers.length > 0 ? (
        <SupportSection
          id="progress-cheers"
          title={t("graduate.community.progress.cheers.title")}
        >
          <ul className="flex flex-col gap-2">
            {progress.cheers.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-1 rounded-xl bg-primary/5 p-4"
              >
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <HeartHandshake aria-hidden className="size-4 text-primary" />
                  {t(`graduate.community.progress.cheers.${c.occasion}`)}
                  <span className="font-normal text-muted-foreground">
                    {c.counselor_name
                      ? t("graduate.community.progress.cheers.from", {
                          name: c.counselor_name,
                        })
                      : t("graduate.community.progress.cheers.fromNoName")}
                    {" · "}
                    <time dateTime={toKstIsoString(c.created_at)}>
                      {formatKstDate(c.created_at)}
                    </time>
                  </span>
                </span>
                <p className="text-sm leading-relaxed">{c.body}</p>
              </li>
            ))}
          </ul>
        </SupportSection>
      ) : null}

      <SupportSection
        id="progress-timeline"
        title={t("graduate.community.progress.timeline.title")}
      >
        {progress.timeline.length === 0 ? (
          <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
            {t("graduate.community.progress.timeline.empty")}
          </p>
        ) : (
          <ol className="flex flex-col gap-2 border-l-2 border-primary/20 pl-4">
            {progress.timeline.map((item, i) => (
              <TimelineRow key={`${item.kind}-${item.at}-${i}`} item={item} />
            ))}
          </ol>
        )}
      </SupportSection>
    </>
  );
}

const ICONS: Record<TimelineItem["kind"], LucideIcon> = {
  checkin: CalendarCheck,
  application: ClipboardList,
  counseling: MessageCircle,
  review: FileText,
};

function timelineLabel(item: TimelineItem): string {
  switch (item.kind) {
    case "checkin":
      return t("graduate.community.progress.timeline.checkin");
    case "application":
      if (!item.title)
        return t("graduate.community.progress.timeline.applicationNoTitle");
      return item.status === "completed"
        ? t("graduate.community.progress.timeline.completed", {
            title: item.title,
          })
        : t("graduate.community.progress.timeline.application", {
            title: item.title,
          });
    case "counseling":
      return item.status === "booked"
        ? t("graduate.community.progress.timeline.counselingBooked")
        : t("graduate.community.progress.timeline.counseling");
    case "review":
      return t("graduate.community.progress.timeline.review");
  }
}

function TimelineRow({ item }: { item: TimelineItem }) {
  const Icon = ICONS[item.kind];
  return (
    <li className="relative flex items-start gap-2 py-1">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
      <span className="flex flex-col">
        <span className="text-sm font-medium">{timelineLabel(item)}</span>
        <time
          dateTime={toKstIsoString(item.at)}
          className="text-xs text-muted-foreground"
        >
          {formatKstDate(item.at)}
        </time>
      </span>
    </li>
  );
}
