import {
  ArrowRight,
  GraduationCap,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { ConnectionPreview } from "@/components/onboarding/connection-preview";
import { FormMessage } from "@/components/support/form-message";
import { InstitutionFooter } from "@/components/institution/institution-parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { MessageKey } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";

/**
 * 랜딩 (설계서 "화면 설계"): 졸업 후에도 받을 수 있는 지원 3가지와 "3분 체크인 시작" 버튼.
 * 문구는 messages/ko.json의 graduate.landing.* 키를 쓴다 (문구 가이드 금지어 검사 대상).
 */

const SUPPORTS: {
  id: string;
  icon: LucideIcon;
  titleKey: MessageKey;
  bodyKey: MessageKey;
}[] = [
  {
    id: "counseling",
    icon: MessageCircle,
    titleKey: "graduate.landing.supports.counseling.title",
    bodyKey: "graduate.landing.supports.counseling.body",
  },
  {
    id: "programs",
    icon: GraduationCap,
    titleKey: "graduate.landing.supports.programs.title",
    bodyKey: "graduate.landing.supports.programs.body",
  },
  {
    id: "recommendations",
    icon: Sparkles,
    titleKey: "graduate.landing.supports.recommendations.title",
    bodyKey: "graduate.landing.supports.recommendations.body",
  },
];

const STEPS: MessageKey[] = [
  "graduate.landing.steps.verify",
  "graduate.landing.steps.checkin",
  "graduate.landing.steps.recommend",
];

export default async function LandingPage({ searchParams }: PageProps<"/">) {
  const t = await getT();
  return (
    <div data-wide className="flex flex-col gap-16 pb-6">
      <Suspense fallback={null}>
        <DeletedNotice searchParams={searchParams} />
      </Suspense>
      <section
        aria-labelledby="landing-title"
        className="grid items-center gap-10 pt-4 sm:pt-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-16 lg:pt-16"
      >
        <div className="flex flex-col gap-5">
          <p className="text-sm font-semibold text-thread-strong">
            {t("graduate.landing.eyebrow")}
          </p>
          <h1
            id="landing-title"
            className="text-4xl leading-[1.2] font-extrabold tracking-tight text-balance sm:text-5xl sm:leading-[1.15]"
          >
            {t("graduate.landing.title")}
          </h1>
          <p className="text-base leading-relaxed text-muted-foreground sm:text-lg">
            {t("graduate.landing.lead")}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button asChild size="lg" className="h-12 px-6 text-base">
              <Link href="/signup" aria-describedby="landing-cta-hint">
                {t("graduate.landing.cta")}
                <ArrowRight aria-hidden className="size-5" />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className="h-12 px-6 text-base"
            >
              <Link href="/login">{t("graduate.landing.login")}</Link>
            </Button>
          </div>
          <p id="landing-cta-hint" className="text-sm text-muted-foreground">
            {t("graduate.landing.ctaHint")}
          </p>
        </div>
        <ConnectionPreview t={t} />
      </section>

      <section
        aria-labelledby="landing-supports"
        className="flex flex-col gap-4"
      >
        <h2 id="landing-supports" className="text-xl font-bold tracking-tight">
          {t("graduate.landing.supportsTitle")}
        </h2>
        <ul className="grid gap-3 sm:grid-cols-3">
          {SUPPORTS.map(({ id, icon: Icon, titleKey, bodyKey }) => (
            <li key={id}>
              <Card className="h-full">
                <CardHeader className="flex flex-row items-center gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Icon aria-hidden className="size-5" />
                  </span>
                  <h3 className="text-base font-semibold">{t(titleKey)}</h3>
                </CardHeader>
                <CardContent>
                  <p className="text-sm leading-relaxed">{t(bodyKey)}</p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="landing-steps" className="flex flex-col gap-4">
        <h2 id="landing-steps" className="text-xl font-bold tracking-tight">
          {t("graduate.landing.stepsTitle")}
        </h2>
        <ol className="flex flex-col gap-3">
          {STEPS.map((key, i) => (
            <li key={key} className="flex items-center gap-3">
              <span
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground"
              >
                {i + 1}
              </span>
              <span>{t(key)}</span>
            </li>
          ))}
        </ol>
      </section>

      <section
        aria-labelledby="landing-privacy"
        className="flex gap-3 rounded-xl bg-muted p-5"
      >
        <ShieldCheck
          aria-hidden
          className="mt-0.5 size-5 shrink-0 text-primary"
        />
        <div className="flex flex-col gap-2">
          <h2 id="landing-privacy" className="font-semibold">
            {t("graduate.landing.privacyTitle")}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t("graduate.landing.privacyBody")}
          </p>
          <Link
            href="/help"
            className="w-fit rounded-sm text-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {t("graduate.landing.helpLink")}
          </Link>
        </div>
      </section>

      <InstitutionFooter className="border-t pt-6 text-sm text-muted-foreground" />
    </div>
  );
}

/** 탈퇴를 마치고 온 사람에게만 보인다 (/?deleted=1) */
async function DeletedNotice({
  searchParams,
}: Pick<PageProps<"/">, "searchParams">) {
  if ((await searchParams).deleted !== "1") return null;
  const t = await getT();
  return (
    <FormMessage tone="success">{t("graduate.landing.deleted")}</FormMessage>
  );
}
