import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { NoticeBanners } from "@/components/ext-ops/notice-banners";
import { StaffSidebarNav } from "@/components/layout/staff-sidebar-nav";
import { LogoutButton } from "@/components/layout/logout-button";
import { StaffSidebarNavForUser } from "@/components/layout/staff-sidebar-nav-for-user";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { requireStaffMfa } from "@/lib/security/mfa";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const metadata: Metadata = {
  // 상담사·관리자 화면은 검색엔진에 올리지 않는다.
  robots: { index: false, follow: false },
};

/** 상담사·관리자 화면: PC 우선, 왼쪽 사이드바. 좁은 화면에서는 메뉴가 위로 올라간다. */
export default function StaffLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="border-b bg-sidebar text-sidebar-foreground md:sticky md:top-0 md:h-dvh md:w-60 md:overflow-y-auto md:shrink-0 md:border-r md:border-b-0 print:hidden">
        <div className="flex flex-col gap-3 p-3 md:gap-6 md:p-4">
          <Link
            href="/staff/dashboard"
            className="flex items-baseline gap-2 rounded-md px-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <span className="text-lg font-bold text-primary">
              {t("common.appName")}
            </span>
            <span className="text-sm text-muted-foreground">
              {t("staff.areaName")}
            </span>
          </Link>
          {/* 역할별 메뉴 (확장 X5: 관리자에게 학과 리포트) */}
          <Suspense fallback={<StaffSidebarNav />}>
            <StaffSidebarNavForUser />
          </Suspense>
          <LogoutButton className="min-h-10 w-full justify-start gap-2 px-3 text-muted-foreground" />
        </div>
      </aside>
      <main
        id="main"
        tabIndex={-1}
        className="min-w-0 flex-1 p-4 outline-none md:p-8 print:p-0"
      >
        <Suspense
          fallback={
            <p role="status" className="text-muted-foreground">
              {t("common.loading")}
            </p>
          }
        >
          <StaffGate>{children}</StaffGate>
        </Suspense>
      </main>
    </div>
  );
}

/**
 * 상담사·관리자만 들어온다. 로그인이 없으면 /login, 졸업생이면 /home으로 보낸다.
 * 세션(cookies)을 읽으므로 Suspense 안에서 요청 때 확인한다. 사이드바는 정적 셸로 먼저 보인다.
 * Supabase 환경변수가 없으면(Supabase 없는 미리보기) proxy와 같이 확인 없이 통과시키고, 화면이 "DB 연결 없음"을 보여 준다.
 */
async function StaffGate({ children }: { children: React.ReactNode }) {
  await connection();
  if (isSupabaseConfigured()) {
    await requireRole(STAFF_ROLES);
    // 기능 스위치 staff_mfa가 켜져 있으면 2단계 인증(aal2)까지 마쳐야 한다. 아니면 /staff/mfa로 (X1)
    await requireStaffMfa();
  }
  return (
    <>
      {/* X14 공지 배너: 상담사·관리자 대상 공지 */}
      <Suspense fallback={null}>
        <NoticeBanners audience="staff" className="mb-6" />
      </Suspense>
      {children}
    </>
  );
}
