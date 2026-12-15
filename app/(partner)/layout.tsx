import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { LogoutButton } from "@/components/layout/logout-button";
import { PartnerNav } from "@/components/partners/partner-nav";
import { PARTNER_ROLES, requireRole } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { touchPartnerLogin } from "@/lib/partners/data";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * 기업·기관 파트너 포털(확장 X11) 레이아웃. 기업 담당자(role partner)만 들어온다.
 * 위쪽에 앱 이름과 메뉴, 아래에 화면. 들어올 때마다 마지막 로그인 시각을 남긴다(90일 미로그인 잠금 기준).
 */
export default function PartnerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b bg-sidebar text-sidebar-foreground">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link
            href="/partner/dashboard"
            className="flex items-baseline gap-2 rounded-md px-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <span className="text-lg font-bold text-primary">
              {t("common.appName")}
            </span>
            <span className="text-sm text-muted-foreground">
              {t("partner.areaName")}
            </span>
          </Link>
          <PartnerNav />
          <LogoutButton className="min-h-10 gap-2 text-muted-foreground" />
        </div>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl min-w-0 flex-1 p-4 outline-none md:p-8"
      >
        <Suspense
          fallback={
            <p role="status" className="text-muted-foreground">
              {t("partner.common.loading")}
            </p>
          }
        >
          <PartnerGate>{children}</PartnerGate>
        </Suspense>
      </main>
    </div>
  );
}

/**
 * 기업 담당자만. 로그인이 없으면 /login, 다른 역할이면 그 역할의 첫 화면으로 보낸다.
 * Supabase가 설정되지 않은 미리보기에서는 확인 없이 통과시키고 화면이 불러오기 오류를 보여 준다.
 */
async function PartnerGate({ children }: { children: React.ReactNode }) {
  await connection();
  if (isSupabaseConfigured()) {
    await requireRole(PARTNER_ROLES, "/partner/dashboard");
    try {
      await touchPartnerLogin();
    } catch {
      // 기록 실패는 화면을 막지 않는다. 권한 문제면 각 화면의 RPC가 오류를 보여 준다.
    }
  }
  return <>{children}</>;
}
