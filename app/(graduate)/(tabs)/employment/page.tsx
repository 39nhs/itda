import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { FormMessage } from "@/components/support/form-message";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { requireRole } from "@/lib/auth";
import { getMyEmployments } from "@/lib/data/support";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import { employmentState, type EmploymentRow } from "@/lib/support/employment";
import { EmploymentForm } from "./employment-form";
import { ResignationForm } from "./resignation-form";

const title = t("graduate.pages.employment.title");

export const metadata: Metadata = { title };

/**
 * 취업 소식 알리기: 회사·직무·입사일과 증빙 파일(선택) → report_employment.
 * 이미 취업이 확인됐으면 퇴사 입력(report_resignation).
 * 설계서의 "후배에게 한마디(선택)"는 저장할 컬럼이 없어 이번에는 뺐다.
 */
export default function EmploymentPage() {
  return (
    <div className="flex flex-col gap-8">
      <SupportPageHeader
        title={title}
        intro={t("graduate.support.employment.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={4} />}>
        <EmploymentContent />
      </Suspense>
    </div>
  );
}

function day(v: string | null): string {
  return v ? formatKstDate(v) : "";
}

async function EmploymentContent() {
  await connection();
  const user = await requireRole(["graduate"], "/employment");
  const loaded = await getMyEmployments(user.id);
  if (!loaded.ok) return <SupportLoadError messageKey={loaded.messageKey} />;
  const state = employmentState(loaded.rows);

  return (
    <>
      {state.mode === "employed" ? (
        <>
          <SupportSection
            id="employment-verified"
            title={t("graduate.support.employment.verified.title")}
          >
            <EmploymentSummary row={state.current} />
          </SupportSection>
          <SupportSection
            id="employment-resign"
            title={t("graduate.support.employment.resignation.title")}
            description={t("graduate.support.employment.resignation.intro")}
          >
            <ResignationForm
              employmentId={state.current.id}
              minDate={state.current.start_date}
            />
          </SupportSection>
        </>
      ) : state.mode === "pending" ? (
        <SupportSection
          id="employment-pending"
          title={t("graduate.support.employment.pending.title")}
        >
          <EmploymentSummary row={state.pending} />
        </SupportSection>
      ) : (
        <SupportSection
          id="employment-report"
          title={t("graduate.support.employment.formTitle")}
        >
          {state.lastRejected ? (
            <FormMessage tone="info">
              <span className="block font-medium">
                {t("graduate.support.employment.rejected.title")}
              </span>
              {state.lastRejected.reject_reason ? (
                <span className="block">
                  {t("graduate.support.employment.rejected.reason", {
                    reason: state.lastRejected.reject_reason,
                  })}
                </span>
              ) : null}
              <span className="block">
                {t("graduate.support.employment.rejected.retry")}
              </span>
            </FormMessage>
          ) : null}
          <EmploymentForm userId={user.id} />
        </SupportSection>
      )}

      {state.history.length > 0 ? (
        <SupportSection
          id="employment-history"
          title={t("graduate.support.employment.history.title")}
        >
          <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
            {state.history.map((r) => (
              <li key={r.id}>
                {t("graduate.support.employment.history.ended", {
                  company: r.company,
                  start: day(r.start_date),
                  end: day(r.end_date),
                })}
              </li>
            ))}
          </ul>
        </SupportSection>
      ) : null}
    </>
  );
}

function EmploymentSummary({ row }: { row: EmploymentRow }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl p-4 ring-1 ring-foreground/10">
      <p className="font-semibold">
        {t("graduate.support.employment.verified.body", {
          company: row.company,
          date: day(row.start_date),
        })}
      </p>
      {row.job_title ? (
        <p className="text-sm text-muted-foreground">
          {t("graduate.support.employment.verified.jobTitle", {
            jobTitle: row.job_title,
          })}
        </p>
      ) : null}
    </div>
  );
}
