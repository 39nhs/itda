import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { FormMessage } from "@/components/support/form-message";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth";
import { getMyProgramSurvey } from "@/lib/data/surveys";
import { formatKstDateTime } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/security/validation";
import { surveyPhase } from "@/lib/surveys/parse";
import { SurveyForm } from "./survey-form";

const title = t("graduate.surveys.survey.title");

export const metadata: Metadata = { title };

type Params = Promise<{ applicationId: string }>;

/**
 * 프로그램 종료 설문 (설계서 "프로그램 만족도와 효과 평가": 만족도 1~5, 도움이 된 점, 한 줄 의견, 3문항 1분).
 * 수료 기록 때 예약되는 알림(program_survey)의 링크로 들어온다. 공개 동의한 의견만 다음 회차 신청 화면에 보인다.
 */
export default function SurveyPage({ params }: { params: Params }) {
  return (
    <div className="flex flex-col gap-6">
      <Suspense fallback={<SupportSkeleton rows={4} />}>
        <SurveyContent params={params} />
      </Suspense>
    </div>
  );
}

async function SurveyContent({ params }: { params: Params }) {
  await connection();
  const { applicationId } = await params;
  await requireRole(
    ["graduate"],
    `/surveys/${encodeURIComponent(applicationId)}`,
  );
  if (!isUuid(applicationId)) notFound();
  const loaded = await getMyProgramSurvey(applicationId);
  if (!loaded.ok) {
    if (loaded.notFound) notFound();
    return <SupportLoadError messageKey={loaded.messageKey} />;
  }
  const form = loaded.data;
  const phase = surveyPhase(form);

  return (
    <>
      <SupportPageHeader
        title={title}
        intro={t("graduate.surveys.survey.intro", {
          program: form.programTitle,
        })}
      />
      {phase === "open" ? (
        <>
          {form.closesAt ? (
            <p className="text-sm text-muted-foreground">
              {t("graduate.surveys.survey.closesAt", {
                when: formatKstDateTime(form.closesAt),
              })}
            </p>
          ) : null}
          {form.submittedAt ? (
            <FormMessage tone="info">
              {t("graduate.surveys.survey.submitted", {
                when: formatKstDateTime(form.submittedAt),
              })}
            </FormMessage>
          ) : null}
          <SurveyForm initial={form} />
        </>
      ) : (
        <div className="flex flex-col gap-4">
          <FormMessage tone="info">
            {phase === "notOpen" && form.opensAt
              ? t("graduate.surveys.survey.notOpen", {
                  when: formatKstDateTime(form.opensAt),
                })
              : form.submittedAt
                ? t("graduate.surveys.survey.done")
                : t("graduate.surveys.survey.closed")}
          </FormMessage>
          <Button asChild variant="outline" size="lg" className="h-11">
            <Link href="/home">{t("graduate.surveys.survey.backHome")}</Link>
          </Button>
        </div>
      )}
    </>
  );
}
