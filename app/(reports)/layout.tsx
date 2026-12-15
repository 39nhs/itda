import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { LogoutButton } from "@/components/layout/logout-button";
import { StaffSidebarNavForUser } from "@/components/layout/staff-sidebar-nav-for-user";
import { requireRole, REPORT_ROLES } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * 학과 리포트 화면(/staff/reports, 확장 X5)의 레이아웃. 관리자와 학과 교수가 쓴다.
 *
 * (staff) 레이아웃은 상담사·관리자만 들이므로, 교수도 들어오는 이 화면은 따로 묶었다.
 * 모양은 (staff) 레이아웃과 같다(왼쪽 사이드바, 역할별 메뉴).
 */
export default function ReportsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="border-b bg-sidebar text-sidebar-foreground md:sticky md:top-0 md:h-dvh md:w-60 md:overflow-y-auto md:shrink-0 md:border-r md:border-b-0">
        <div className="flex flex-col gap-3 p-3 md:gap-6 md:p-4">
          <Link
            href="/staff/reports"
            className="flex items-baseline gap-2 rounded-md px-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <span className="text-lg font-bold text-primary">
              {t("common.appName")}
            </span>
            <span className="text-sm text-muted-foreground">
              {t("staff.areaName")}
            </span>
          </Link>
          <Suspense fallback={<div className="min-h-10" aria-hidden />}>
            <StaffSidebarNavForUser />
          </Suspense>
          <LogoutButton className="min-h-10 w-full justify-start gap-2 px-3 text-muted-foreground" />
        </div>
      </aside>
      <main
        id="main"
        tabIndex={-1}
        className="min-w-0 flex-1 p-4 outline-none md:p-8"
      >
        <Suspense
          fallback={
            <p role="status" className="text-muted-foreground">
              {t("common.loading")}
            </p>
          }
        >
          <ReportsGate>{children}</ReportsGate>
        </Suspense>
      </main>
    </div>
  );
}

/** 관리자·교수만. 상담사는 /staff/dashboard, 졸업생은 /home으로 보낸다. */
async function ReportsGate({ children }: { children: React.ReactNode }) {
  await connection();
  if (isSupabaseConfigured()) await requireRole(REPORT_ROLES, "/staff/reports");
  return <>{children}</>;
}
