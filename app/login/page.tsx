import { connection } from "next/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { SsoLogin } from "@/components/ext-integrations/sso-login";
import { Skeleton } from "@/components/ui/skeleton";
import { getOnboardingContext } from "@/lib/data/onboarding";
import { koT, type T } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import {
  destinationAfterLogin,
  safeNextPath,
} from "@/lib/onboarding/safe-next";
import { needsSignup } from "@/lib/onboarding/signup-steps";
import { IDLE_LOGOUT_REASON } from "@/lib/security/session";
import { ForgotPasswordForm } from "./forgot-form";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: koT("auth.login.title") };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (v: string | string[] | undefined) =>
  Array.isArray(v) ? v[0] : v;

/**
 * 로그인 (졸업생·상담사·관리자 공용). 이메일 + 비밀번호(10자 이상).
 * 이미 로그인했으면 역할에 맞는 첫 화면(또는 같은 사이트의 next 경로)으로 보낸다.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const t = await getT();
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-6">
      <Suspense fallback={<LoginSkeleton t={t} />}>
        <LoginContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

function LoginSkeleton({ t }: { t: T }) {
  return (
    <div
      className="flex flex-col gap-4"
      aria-busy="true"
      aria-label={t("graduate.onboarding.common.loading")}
    >
      <h1 id="page-title" className="text-2xl font-bold tracking-tight">
        {t("auth.login.title")}
      </h1>
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}

async function LoginContent({ searchParams }: { searchParams: SearchParams }) {
  const t = await getT();
  const sp = await searchParams;
  const next = safeNextPath(first(sp.next));
  const forgot = first(sp.mode) === "forgot";
  const linkError = first(sp.error) === "link";
  const idle = first(sp.reason) === IDLE_LOGOUT_REASON;
  await connection();

  const ctx = await getOnboardingContext();
  if (ctx.user && ctx.user.isActive) {
    redirect(
      needsSignup(ctx.snapshot)
        ? "/signup"
        : destinationAfterLogin(ctx.user.role, next),
    );
  }

  if (forgot) {
    return (
      <>
        <div className="flex flex-col gap-2">
          <h1 id="page-title" className="text-2xl font-bold tracking-tight">
            {t("graduate.onboarding.login.forgotTitle")}
          </h1>
          <p className="text-muted-foreground">
            {t("graduate.onboarding.login.forgotLead")}
          </p>
        </div>
        <ForgotPasswordForm />
      </>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 id="page-title" className="text-2xl font-bold tracking-tight">
          {t("auth.login.title")}
        </h1>
        <p className="text-muted-foreground">
          {t("graduate.onboarding.login.lead")}
        </p>
      </div>
      <LoginForm next={next} linkError={linkError} idle={idle} />
      {/* 확장 X9: 학교 통합로그인 (환경변수 + 기능 스위치 sso_login이 있을 때만) */}
      <SsoLogin next={next} error={first(sp.error) === "sso"} />
    </>
  );
}
