/**
 * 홈에 더하는 확장 카드 (X3 재학생 연계, X8 외부 지원사업). 서버 컴포넌트.
 */
import { GraduationCap, HandCoins } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatKstDate } from "@/lib/datetime";
import { getT } from "@/lib/i18n-server";
import type { PreGraduateStatus } from "@/lib/students";

const linkClass =
  "inline-flex min-h-11 w-fit items-center rounded-md text-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

/** 예비 졸업생 카드: 학위수여일 전환 안내 + (1개월 전부터) 진로 확인 */
export async function PreGraduateCard({
  status,
}: {
  status: PreGraduateStatus;
}) {
  const t = await getT();
  const date = status.gradDate
    ? formatKstDate(`${status.gradDate}T00:00:00+09:00`, t.locale)
    : null;
  return (
    <section
      aria-labelledby="home-pre-graduate"
      className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
    >
      <h2
        id="home-pre-graduate"
        className="flex items-center gap-2 text-lg font-bold tracking-tight"
      >
        <GraduationCap aria-hidden className="size-5 text-primary" />
        {t("graduate.students.home.title")}
      </h2>
      <p className="text-sm leading-relaxed">
        {date
          ? t("graduate.students.home.body", { date })
          : t("graduate.students.home.bodyNoDate")}
      </p>
      {status.careerCheckOpen &&
        (status.outcome ? (
          <>
            <p className="text-sm leading-relaxed">
              {status.outcome === "employed"
                ? t("graduate.students.home.answeredEmployed")
                : t("graduate.students.home.answeredUndecided")}
            </p>
            <Link href="/career-check" className={linkClass}>
              {t("graduate.students.home.change")}
            </Link>
          </>
        ) : (
          <>
            <p className="text-sm leading-relaxed font-medium">
              {t("graduate.students.home.careerCheckBody")}
            </p>
            <Button asChild size="lg" className="h-12 text-base">
              <Link href="/career-check">
                {t("graduate.students.home.careerCheckButton")}
              </Link>
            </Button>
          </>
        ))}
    </section>
  );
}

/** 외부 지원 제도 바로가기 */
export async function PoliciesHomeLink() {
  const t = await getT();
  return (
    <section
      aria-labelledby="home-policies"
      className="flex flex-col gap-2 rounded-xl border p-4"
    >
      <h2
        id="home-policies"
        className="flex items-center gap-2 text-lg font-bold tracking-tight"
      >
        <HandCoins aria-hidden className="size-5 text-primary" />
        {t("graduate.policies.homeTitle")}
      </h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t("graduate.policies.homeBody")}
      </p>
      <Link href="/policies" className={linkClass}>
        {t("graduate.policies.homeLink")}
      </Link>
    </section>
  );
}
