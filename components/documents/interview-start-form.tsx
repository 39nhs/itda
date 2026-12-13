"use client";

/** AI 텍스트 모의면접 시작: 직무·회사 유형 → 질문 5개 (하루 3회). id는 서버가 미리 만든다 (멱등) */
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { startInterviewAction } from "@/app/(graduate)/(tabs)/interview/actions";
import { FormMessage } from "@/components/support/form-message";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { JOB_CATEGORY } from "@/lib/codes";
import { COMPANY_TYPES } from "@/lib/documents";
import { companyTypeLabel } from "@/lib/documents/labels";
import { t } from "@/lib/i18n";

export function InterviewStartForm({
  newId,
  defaultJob,
  blocked,
}: {
  newId: string;
  defaultJob: string;
  blocked: string | null;
}) {
  const router = useRouter();
  const uid = useId();
  const [job, setJob] = useState(defaultJob);
  const [company, setCompany] = useState("any");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (blocked) return <FormMessage tone="info">{blocked}</FormMessage>;

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await startInterviewAction({
        id: newId,
        jobTag: job,
        companyType: company,
      });
      if (!r.ok) {
        setError(r.message);
        return;
      }
      router.push(`/interview/${newId}`);
    });

  return (
    <form
      className="flex flex-col gap-3 rounded-xl border p-4"
      aria-label={t("graduate.documents.interview.startLabel")}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${uid}-job`}>
            {t("graduate.documents.interview.job")}
          </Label>
          <select
            id={`${uid}-job`}
            className={`${nativeSelectClass} h-10`}
            value={job}
            onChange={(e) => setJob(e.target.value)}
          >
            <option value="">
              {t("graduate.documents.interview.jobCommon")}
            </option>
            {JOB_CATEGORY.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${uid}-company`}>
            {t("graduate.documents.interview.companyType")}
          </Label>
          <select
            id={`${uid}-company`}
            className={`${nativeSelectClass} h-10`}
            value={company}
            onChange={(e) => setCompany(e.target.value)}
          >
            {COMPANY_TYPES.map((c) => (
              <option key={c} value={c}>
                {companyTypeLabel(c)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      <Button type="submit" className="h-12 w-fit text-base" disabled={pending}>
        {pending
          ? t("graduate.documents.common.working")
          : t("graduate.documents.interview.start")}
      </Button>
    </form>
  );
}
