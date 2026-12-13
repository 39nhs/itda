import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { Suspense } from "react";
import { CalendarClock, MessagesSquare } from "lucide-react";
import { InterviewStartForm } from "@/components/documents/interview-start-form";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth";
import { COUNSELING_STATUS, JOB_CATEGORY } from "@/lib/codes";
import { getInterviewOverview, listMyInterviews } from "@/lib/data/documents";
import { formatKstShort } from "@/lib/datetime";
import { EVAL_KEYS } from "@/lib/documents";
import { companyTypeLabel } from "@/lib/documents/labels";
import { t } from "@/lib/i18n";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const title = t("graduate.documents.interview.title");

export const metadata: Metadata = { title };

/**
 * 모의면접 (확장 X6, 설계서 "모의면접"): AI 텍스트 면접(하루 3회)과 상담사 모의면접(상담 예약 "모의면접" 유형, 월 2회).
 * AI 면접 기록은 본인만 본다. 담당 상담사에게 보여 줄지는 면접마다 본인이 고른다.
 */
export default function InterviewPage() {
  return (
    <div className="flex flex-col gap-8">
      <SupportPageHeader
        title={title}
        intro={t("graduate.documents.interview.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={3} />}>
        <InterviewContent />
      </Suspense>
    </div>
  );
}

async function latestDesiredJob(userId: string): Promise<string> {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("checkins")
    .select("desired_jobs")
    .eq("graduate_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const first = (data as { desired_jobs?: string[] } | null)?.desired_jobs?.[0];
  return first && JOB_CATEGORY.isCode(first) ? first : "";
}

async function InterviewContent() {
  await connection();
  const user = await requireRole(["graduate"], "/interview");
  let overview: Awaited<ReturnType<typeof getInterviewOverview>>;
  let interviews: Awaited<ReturnType<typeof listMyInterviews>>;
  let defaultJob: string;
  try {
    [overview, interviews, defaultJob] = await Promise.all([
      getInterviewOverview(),
      listMyInterviews(user.id),
      latestDesiredJob(user.id),
    ]);
  } catch {
    return (
      <SupportLoadError messageKey="graduate.documents.common.loadError" />
    );
  }
  const blocked =
    overview.today_count >= overview.daily_limit
      ? t("graduate.documents.errors.daily_limit", {
          limit: overview.daily_limit,
        })
      : null;

  return (
    <>
      <SupportSection
        id="interview-ai"
        title={t("graduate.documents.interview.aiTitle")}
        description={t("graduate.documents.interview.aiLead", {
          used: overview.today_count,
          limit: overview.daily_limit,
        })}
      >
        <InterviewStartForm
          newId={randomUUID()}
          defaultJob={defaultJob}
          blocked={blocked}
        />
        {!overview.ai_enabled ? (
          <p className="text-sm text-muted-foreground">
            {t("graduate.documents.interview.aiOff")}
          </p>
        ) : null}
        {interviews.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("graduate.documents.interview.none")}
          </p>
        ) : (
          <ul
            className="flex flex-col gap-2"
            aria-label={t("graduate.documents.interview.listLabel")}
          >
            {interviews.map((m) => (
              <li key={m.id}>
                <Link
                  href={`/interview/${m.id}`}
                  className="flex items-center justify-between gap-3 rounded-xl border p-4 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="flex items-center gap-2 font-medium">
                      <MessagesSquare
                        aria-hidden
                        className="size-4 shrink-0 text-primary"
                      />
                      {[
                        (m.job_tag && JOB_CATEGORY.label(m.job_tag)) ||
                          t("graduate.documents.interview.jobCommon"),
                        companyTypeLabel(m.company_type),
                      ].join(" · ")}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatKstShort(m.created_at)}
                    </span>
                  </span>
                  <span className="flex flex-wrap justify-end gap-1">
                    <Badge
                      variant={
                        m.status === "feedback_ready" ? "default" : "secondary"
                      }
                    >
                      {t(`graduate.documents.interview.status.${m.status}`)}
                    </Badge>
                    {m.shared_with_counselor ? (
                      <Badge variant="outline">
                        {t("graduate.documents.interview.sharedBadge")}
                      </Badge>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SupportSection>

      <SupportSection
        id="interview-counselor"
        title={t("graduate.documents.interview.counselorTitle")}
        description={t("graduate.documents.interview.counselorLead", {
          used: overview.counselor_month_count,
          limit: overview.counselor_monthly_limit,
        })}
      >
        {overview.counselor_month_count >= overview.counselor_monthly_limit ? (
          <p className="text-sm text-muted-foreground">
            {t("graduate.documents.interview.counselorLimit", {
              limit: overview.counselor_monthly_limit,
            })}
          </p>
        ) : (
          <Button asChild variant="outline" className="h-11 w-fit">
            <Link href="/counsel?from=interview">
              <CalendarClock aria-hidden />
              {t("graduate.documents.interview.counselorBook")}
            </Link>
          </Button>
        )}
        {overview.counselor_sessions.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {overview.counselor_sessions.map((s) => (
              <li
                key={s.id}
                className="flex flex-col gap-1 rounded-xl border p-4 text-sm"
              >
                <span className="font-medium">
                  {s.scheduled_at ? formatKstShort(s.scheduled_at) : "-"} ·{" "}
                  {COUNSELING_STATUS.label(s.status) ?? s.status}
                </span>
                {s.eval ? (
                  <>
                    <span>
                      {EVAL_KEYS.map((k) =>
                        t(`graduate.documents.interview.eval.${k}`, {
                          score: s.eval![k],
                        }),
                      ).join(" · ")}
                    </span>
                    {s.eval.comment ? (
                      <span className="whitespace-pre-wrap text-muted-foreground">
                        {s.eval.comment}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    {t("graduate.documents.interview.evalPending")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </SupportSection>
    </>
  );
}
