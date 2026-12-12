import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { FormMessage } from "@/components/onboarding/form-parts";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { requireRole } from "@/lib/auth";
import { getPreGraduateStatus } from "@/lib/data/ext-students";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import type { PreGraduateStatus } from "@/lib/students";
import { CareerCheckForm } from "./career-check-form";

const title = t("graduate.students.careerCheck.title");

export const metadata: Metadata = { title };

/**
 * 졸업 1개월 전 진로 확인 체크인 (설계서 "재학생(4학년) 단계 연계", 확장 X3).
 * 기능 스위치 students가 꺼져 있거나 예비 졸업생이 아니면 안내만 보인다.
 */
export default function CareerCheckPage() {
  return (
    <div className="flex flex-col gap-8">
      <SupportPageHeader
        title={title}
        intro={t("graduate.students.careerCheck.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={3} />}>
        <CareerCheckContent />
      </Suspense>
    </div>
  );
}

async function CareerCheckContent() {
  await connection();
  await requireRole(["graduate"], "/career-check");
  let s: PreGraduateStatus;
  try {
    s = await getPreGraduateStatus();
  } catch {
    return (
      <SupportLoadError messageKey="graduate.students.careerCheck.loadError" />
    );
  }

  if (!s.enabled)
    return (
      <FormMessage tone="info">
        {t("graduate.students.careerCheck.disabled")}
      </FormMessage>
    );
  if (!s.preGraduate)
    return (
      <div className="flex flex-col gap-4">
        <FormMessage tone="info">
          {t("graduate.students.careerCheck.notPreGraduate")}
        </FormMessage>
        <Link href="/home" className="text-sm font-semibold text-primary">
          {t("graduate.students.careerCheck.goHome")}
        </Link>
      </div>
    );
  if (!s.careerCheckOpen)
    return (
      <FormMessage tone="info">
        {s.careerCheckOpensOn
          ? t("graduate.students.careerCheck.notOpen", {
              date: formatKstDate(`${s.careerCheckOpensOn}T00:00:00+09:00`),
            })
          : t("graduate.students.careerCheck.notOpenNoDate")}
      </FormMessage>
    );
  return <CareerCheckForm initial={s.outcome} />;
}
