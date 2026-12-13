import { connection } from "next/server";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { FormMessage } from "@/components/onboarding/form-parts";
import { getCurrentUser } from "@/lib/auth";
import { koT } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { ResetPasswordForm } from "./reset-form";

export const metadata: Metadata = {
  title: koT("graduate.onboarding.login.resetTitle"),
  robots: { index: false },
};

/** 비밀번호 다시 정하기: 메일 링크(/auth/confirm)로 세션을 받은 뒤에 온다 */
export default async function ResetPasswordPage() {
  const t = await getT();
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 id="page-title" className="text-2xl font-bold tracking-tight">
          {t("graduate.onboarding.login.resetTitle")}
        </h1>
        <p className="text-muted-foreground">
          {t("graduate.onboarding.login.resetLead")}
        </p>
      </div>
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <ResetContent />
      </Suspense>
    </section>
  );
}

async function ResetContent() {
  const t = await getT();
  await connection();
  const user = await getCurrentUser();
  if (!user) {
    return (
      <div className="flex flex-col gap-4">
        <FormMessage tone="info">
          {t("graduate.onboarding.login.resetNeedsLink")}
        </FormMessage>
        <Link
          href="/login?mode=forgot"
          className="w-fit rounded-sm text-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t("graduate.onboarding.login.forgotTitle")}
        </Link>
      </div>
    );
  }
  return <ResetPasswordForm />;
}
