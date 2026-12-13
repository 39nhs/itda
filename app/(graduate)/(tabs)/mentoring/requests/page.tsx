import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  CancelForm,
  ChooseSlotForm,
  MentorSummary,
  MentoringNav,
  MentoringNotice,
  Questions,
  ReportForm,
  ReviewForm,
  SessionInfo,
  StateBadge,
  stateText,
} from "@/components/mentoring/parts";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth";
import { getMentoringStatus, getMyRequests } from "@/lib/data/mentoring";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import type { RequestView } from "@/lib/mentoring/parse";

const title = t("graduate.mentoring.requests.title");

export const metadata: Metadata = { title };

/**
 * 내가 보낸 멘토링 신청 (멘티). 상태별로 다음 행동 하나: 기다리기·취소, 시간 고르기, 화상 링크, 후기, 신고.
 */
export default function MentoringRequestsPage() {
  return (
    <div className="flex flex-col gap-6">
      <SupportPageHeader
        title={title}
        intro={t("graduate.mentoring.requests.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={3} />}>
        <RequestsContent />
      </Suspense>
    </div>
  );
}

async function RequestsContent() {
  await connection();
  await requireRole(["graduate"], "/mentoring/requests");
  let status;
  let list: RequestView[];
  try {
    status = await getMentoringStatus();
    list = status.enabled ? (await getMyRequests()).asMentee : [];
  } catch {
    return <SupportLoadError messageKey="graduate.mentoring.loadError" />;
  }
  if (!status.enabled)
    return (
      <MentoringNotice>{t("graduate.mentoring.disabled")}</MentoringNotice>
    );
  const minutes = status.limits.sessionMinutes;

  return (
    <>
      <MentoringNav
        current="requests"
        activeRequests={status.activeRequests}
        maxActive={status.limits.maxActive}
      />
      {list.length === 0 ? (
        <div className="flex flex-col gap-3">
          <MentoringNotice>
            {t("graduate.mentoring.requests.empty")}
          </MentoringNotice>
          <Button asChild className="h-11 w-fit">
            <Link href="/mentoring">
              {t("graduate.mentoring.requests.findMentor")}
            </Link>
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-4">
          {list.map((r) => (
            <li
              key={r.id}
              className="flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {t("graduate.mentoring.requests.with", {
                    name: r.mentor?.displayName ?? "",
                  })}
                </span>
                <StateBadge state={r.state} />
              </div>
              {r.mentor ? <MentorSummary mentor={r.mentor} /> : null}
              <p className="text-sm">{stateText(r)}</p>
              <p className="text-xs text-muted-foreground">
                {t("graduate.mentoring.requests.sentAt", {
                  date: formatKstDate(r.createdAt),
                })}
              </p>
              <Questions r={r} />
              <SessionInfo r={r} minutes={minutes} />
              {r.state === "choosing" ? <ChooseSlotForm r={r} /> : null}
              {r.state === "done" && r.canReview ? <ReviewForm r={r} /> : null}
              {r.state === "done" && r.myReviewed ? (
                <p className="text-xs text-muted-foreground">
                  {t("graduate.mentoring.review.sent")}
                </p>
              ) : null}
              {r.state === "pending" ||
              r.state === "accepted" ||
              r.state === "choosing" ||
              r.state === "scheduled" ? (
                <CancelForm r={r} />
              ) : null}
              {r.state === "scheduled" ||
              r.state === "accepted" ||
              r.state === "choosing" ||
              r.state === "pending" ||
              r.state === "stopped" ? (
                <ReportForm r={r} source="conversation" />
              ) : null}
              {r.state === "done" ? <ReportForm r={r} source="review" /> : null}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {t("graduate.mentoring.timezone")}
      </p>
    </>
  );
}
