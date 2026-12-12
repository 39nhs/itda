import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { FormMessage } from "@/components/onboarding/form-parts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { loadAal, loadMfaPolicy } from "@/lib/security/mfa";
import { decideStaffMfa, mfaNextPath } from "@/lib/security/mfa-policy";
import { MFA_COPY } from "@/lib/security/preprod-copy";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { signOutFromMfa } from "./actions";
import { TotpCodeForm, TotpEnroll } from "./mfa-forms";

export const metadata: Metadata = {
  title: MFA_COPY.title,
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) =>
  Array.isArray(v) ? v[0] : v;

/**
 * 상담사·관리자 2단계 인증 (/staff/mfa).
 * 상담사 화면 레이아웃(app/(staff))의 게이트가 이리로 보내므로 그 레이아웃 밖(route group (staff-mfa))에 둔다.
 *   - 등록한 OTP가 없으면 등록(QR → 첫 코드 확인)
 *   - 있으면 코드 확인. reason=reauth면 관리자 메뉴용 다시 확인
 *   - 확인이 끝나면 next(상담사 화면 경로)로 돌아간다
 */
export default function StaffMfaPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-screen-sm items-center px-4">
          <span className="text-lg font-bold text-primary">
            {t("common.appName")}
          </span>
        </div>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-8 outline-none"
      >
        <h1 className="text-2xl font-bold tracking-tight">{MFA_COPY.title}</h1>
        <Suspense
          fallback={
            <div aria-busy="true" className="flex flex-col gap-4">
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          }
        >
          <MfaContent searchParams={searchParams} />
        </Suspense>
      </main>
    </div>
  );
}

async function MfaContent({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const next = mfaNextPath(first(sp.next));
  const reauth = first(sp.reason) === "reauth";
  await connection();
  if (!isSupabaseConfigured()) {
    return <FormMessage tone="info">{t("common.loading")}</FormMessage>;
  }
  await requireRole(STAFF_ROLES, "/staff/mfa");

  const supabase = await createServerSupabaseClient();
  const [policy, aal, factors] = await Promise.all([
    loadMfaPolicy(supabase),
    loadAal(supabase),
    supabase.auth.mfa.listFactors(),
  ]);
  const hasTotp = (factors.data?.totp?.length ?? 0) > 0;
  const decision = decideStaffMfa({ ...policy, required: true }, aal, {
    recent: reauth,
  });

  return (
    <div className="flex flex-col gap-6">
      {!policy.required && (
        <FormMessage tone="info">{MFA_COPY.disabledNote}</FormMessage>
      )}
      {decision.kind === "ok" && hasTotp ? (
        <div className="flex flex-col gap-4">
          <FormMessage tone="success">{MFA_COPY.done}</FormMessage>
          <Button asChild size="lg" className="h-12 w-full text-base">
            <Link href={next}>{MFA_COPY.continue}</Link>
          </Button>
        </div>
      ) : hasTotp ? (
        <div className="flex flex-col gap-5">
          <p>{reauth ? MFA_COPY.reauthIntro : MFA_COPY.verifyIntro}</p>
          <TotpCodeForm next={next} />
        </div>
      ) : (
        <TotpEnroll next={next} />
      )}
      <form action={signOutFromMfa}>
        <Button type="submit" variant="ghost" className="w-full">
          {MFA_COPY.signOut}
        </Button>
      </form>
    </div>
  );
}
