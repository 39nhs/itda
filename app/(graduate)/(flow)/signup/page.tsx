import { connection } from "next/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { getOnboardingContext } from "@/lib/data/onboarding";
import { t } from "@/lib/i18n";
import { resolveSignupRoute } from "@/lib/onboarding/signup-steps";
import { ConsentStep } from "./consent-step";
import { ContactStep } from "./contact-step";
import { IdentityFlow } from "./identity-flow";

const title = t("graduate.pages.signup.title");

export const metadata: Metadata = { title };

/**
 * 가입·동의 (설계서 "온보딩" 2~4단계): 본인 확인 → 이메일 인증 → 동의 → 연락 선호 → /checkin.
 * 지금 단계는 DB 상태(로그인, 졸업생 정보, 필수 동의, 연락 선호)로 정하므로 중간에 나갔다 와도 이어서 한다.
 */
export default function SignupPage() {
  return (
    <section
      aria-labelledby="page-title"
      className="mx-auto flex max-w-md flex-col gap-6"
    >
      <div className="flex flex-col gap-2">
        <h1 id="page-title" className="text-2xl font-bold tracking-tight">
          {title}
        </h1>
        <p className="text-muted-foreground">
          {t("graduate.onboarding.signup.lead")}
        </p>
      </div>
      <Suspense fallback={<SignupSkeleton />}>
        <SignupContent />
      </Suspense>
    </section>
  );
}

function SignupSkeleton() {
  return (
    <div
      className="flex flex-col gap-4"
      aria-busy="true"
      aria-label={t("graduate.onboarding.common.loading")}
    >
      <Skeleton className="h-2 w-full" />
      <Skeleton className="h-7 w-32" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}

async function SignupContent() {
  // 요청 때 읽는다 (Supabase 설정이 없는 빌드에서도 정적 화면으로 굳지 않게)
  await connection();
  const ctx = await getOnboardingContext();
  const route = resolveSignupRoute(ctx.snapshot);
  if (route.kind === "redirect") redirect(route.to);

  const pendingApproval = ctx.graduate?.approval_status === "pending";
  switch (route.step) {
    case "identity":
    case "email_code":
      return <IdentityFlow signedInEmail={ctx.user?.email ?? null} />;
    case "consent":
      return (
        <ConsentStep
          pendingApproval={pendingApproval}
          initialOptional={
            (ctx.graduate?.consent_optional as Record<
              string,
              boolean
            > | null) ?? null
          }
        />
      );
    case "contact":
      return (
        <ContactStep
          pendingApproval={pendingApproval}
          prefs={ctx.graduate?.contact_prefs ?? null}
        />
      );
  }
}
