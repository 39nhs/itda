import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  MentorSummary,
  MentoringNotice,
  inputClass,
  topicLabel,
} from "@/components/mentoring/parts";
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth";
import { getMentorProfile, getMentoringStatus } from "@/lib/data/mentoring";
import { t, type MessageKey } from "@/lib/i18n";
import { requestMentorAction } from "@/lib/mentoring/actions";
import { QUESTION_MAX, REQUEST_QUESTIONS } from "@/lib/mentoring/codes";
import { isUuid } from "@/lib/security/validation";

const title = t("graduate.mentoring.profile.title");

export const metadata: Metadata = { title };

/** 멘토 상세와 30분 대화 신청 (주제 + 질문 3개). 연락처는 보이지 않는다. */
export default function MentorPage({
  params,
}: PageProps<"/mentoring/[mentorId]">) {
  return (
    <div className="flex flex-col gap-6">
      <SupportPageHeader title={title} />
      <Suspense fallback={<SupportSkeleton rows={3} />}>
        <MentorContent params={params} />
      </Suspense>
    </div>
  );
}

async function MentorContent({
  params,
}: {
  params: Promise<{ mentorId: string }>;
}) {
  await connection();
  const { mentorId } = await params;
  await requireRole(["graduate"], `/mentoring/${mentorId}`);

  let status;
  let view;
  try {
    status = await getMentoringStatus();
    view =
      status.enabled && isUuid(mentorId)
        ? await getMentorProfile(mentorId)
        : null;
  } catch {
    return <SupportLoadError messageKey="graduate.mentoring.loadError" />;
  }
  if (!status.enabled)
    return (
      <MentoringNotice>{t("graduate.mentoring.disabled")}</MentoringNotice>
    );

  const back = (
    <Button asChild variant="outline" className="h-11 w-fit">
      <Link href="/mentoring">{t("graduate.mentoring.profile.back")}</Link>
    </Button>
  );
  if (!view)
    return (
      <>
        <MentoringNotice>
          {t("graduate.mentoring.profile.notFound")}
        </MentoringNotice>
        {back}
      </>
    );

  const m = view.mentor;
  return (
    <>
      <section
        aria-labelledby="mentor-name"
        className="flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10"
      >
        <h2 id="mentor-name" className="text-lg font-semibold">
          {m.displayName}
        </h2>
        <MentorSummary mentor={m} />
        {m.intro ? <p className="text-sm">{m.intro}</p> : null}
        <p className="text-xs text-muted-foreground">
          {t("graduate.mentoring.card.remaining", { count: m.remaining })}
        </p>
      </section>

      <SupportSection
        id="mentor-request"
        title={t("graduate.mentoring.request.title")}
        description={t("graduate.mentoring.request.description", {
          days: status.limits.requestDays,
        })}
      >
        {view.canRequest ? (
          <ActionForm
            action={requestMentorAction}
            aria-label={t("graduate.mentoring.request.title")}
          >
            <input type="hidden" name="mentor_id" value={m.mentorId} />
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">
                {t("graduate.mentoring.request.topic")}
              </legend>
              <div className="flex flex-wrap gap-2">
                {m.topics.map((tp, i) => (
                  <label
                    key={tp}
                    className="flex min-h-11 cursor-pointer items-center rounded-lg border px-4 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:font-semibold has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
                  >
                    <input
                      type="radio"
                      name="topic"
                      value={tp}
                      required
                      defaultChecked={i === 0}
                      className="sr-only"
                    />
                    {topicLabel(tp)}
                  </label>
                ))}
              </div>
            </fieldset>
            {Array.from({ length: REQUEST_QUESTIONS }, (_, i) => (
              <label key={i} className="flex flex-col gap-1 text-sm">
                <span className="font-medium">
                  {t("graduate.mentoring.request.question", { n: i + 1 })}
                </span>
                <textarea
                  name={`q${i + 1}`}
                  required
                  minLength={2}
                  maxLength={QUESTION_MAX}
                  rows={2}
                  className={inputClass}
                  aria-describedby="question-hint"
                />
              </label>
            ))}
            <p id="question-hint" className="text-xs text-muted-foreground">
              {t("graduate.mentoring.request.questionHint")}
            </p>
            <p className="rounded-lg bg-muted/40 p-3 text-sm">
              {t("graduate.mentoring.request.rules")}
            </p>
            <SubmitButton
              size="lg"
              className="h-11 w-fit"
              pendingLabel={t("graduate.mentoring.request.submitting")}
            >
              {t("graduate.mentoring.request.submit")}
            </SubmitButton>
          </ActionForm>
        ) : (
          <div className="flex flex-col gap-3">
            <MentoringNotice>
              {view.blockedReason
                ? t(
                    `graduate.mentoring.request.blocked.${view.blockedReason}` as MessageKey,
                    { max: view.maxActive },
                  )
                : t("graduate.mentoring.profile.notFound")}
            </MentoringNotice>
            {view.openRequestId || view.blockedReason === "request_limit" ? (
              <Button asChild className="h-11 w-fit">
                <Link href="/mentoring/requests">
                  {t("graduate.mentoring.request.goRequests")}
                </Link>
              </Button>
            ) : null}
          </div>
        )}
      </SupportSection>
      {back}
    </>
  );
}
