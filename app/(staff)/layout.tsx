import type { Metadata } from "next";
import Link from "next/link";
import { StaffSidebarNav } from "@/components/layout/staff-sidebar-nav";
import { t } from "@/lib/i18n";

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
      <aside className="border-b bg-sidebar text-sidebar-foreground md:sticky md:top-0 md:h-dvh md:w-60 md:shrink-0 md:border-r md:border-b-0">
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
          <StaffSidebarNav />
        </div>
      </aside>
      <main
        id="main"
        tabIndex={-1}
        className="min-w-0 flex-1 p-4 outline-none md:p-8"
      >
        {children}
      </main>
    </div>
  );
}
