import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { InterviewSession } from "@/components/documents/interview-session";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { requireRole } from "@/lib/auth";
import { JOB_CATEGORY } from "@/lib/codes";
import { getInterviewOverview, getMyInterview } from "@/lib/data/documents";
import { formatKstShort } from "@/lib/datetime";
import { companyTypeLabel } from "@/lib/documents/labels";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/security/validation";

const title = t("graduate.documents.interview.sessionTitle");

export const metadata: Metadata = { title };

/** AI 텍스트 모의면접 한 회 (본인만). 질문 5개 → 답변 → 질문별 피드백, 15분 안팎 */
export default function InterviewSessionPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/interview"
        className="w-fit text-sm text-primary underline-offset-4 hover:underline"
      >
        {t("graduate.documents.interview.back")}
      </Link>
      <SupportPageHeader
        title={title}
        intro={t("graduate.documents.interview.sessionIntro")}
      />
      <Suspense fallback={<SupportSkeleton rows={5} />}>
        <SessionContent params={params} />
      </Suspense>
    </div>
  );
}

async function SessionContent({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  await connection();
  const { sessionId } = await params;
  if (!isUuid(sessionId)) notFound();
  const user = await requireRole(["graduate"], `/interview/${sessionId}`);
  let interview: Awaited<ReturnType<typeof getMyInterview>>;
  let overview: Awaited<ReturnType<typeof getInterviewOverview>>;
  try {
    [interview, overview] = await Promise.all([
      getMyInterview(user.id, sessionId),
      getInterviewOverview(),
    ]);
  } catch {
    return (
      <SupportLoadError messageKey="graduate.documents.common.loadError" />
    );
  }
  if (!interview) notFound();

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {[
          (interview.job_tag && JOB_CATEGORY.label(interview.job_tag)) ||
            t("graduate.documents.interview.jobCommon"),
          companyTypeLabel(interview.company_type),
          formatKstShort(interview.created_at),
        ].join(" · ")}
      </p>
      <InterviewSession
        id={interview.id}
        questions={interview.questions}
        initialAnswers={interview.answers}
        status={interview.status}
        feedback={interview.feedback}
        attempts={interview.feedback_attempts}
        maxAttempts={overview.feedback_attempts}
        answerMax={overview.answer_max_chars}
        shared={interview.shared_with_counselor}
        aiEnabled={overview.ai_enabled}
      />
    </>
  );
}
