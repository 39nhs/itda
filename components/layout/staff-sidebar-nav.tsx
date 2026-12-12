"use client";

import {
  ChartColumn,
  FolderKanban,
  LayoutDashboard,
  Send,
  Server,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";
import { isNavItemActive, type NavItem } from "./nav-items";

const ITEMS: (NavItem & { icon: LucideIcon })[] = [
  {
    href: "/staff/dashboard",
    labelKey: "staff.nav.dashboard",
    icon: LayoutDashboard,
    activePrefixes: ["/staff/graduates", "/staff/counseling"],
  },
  { href: "/staff/outreach", labelKey: "staff.nav.outreach", icon: Send },
  {
    href: "/staff/programs",
    labelKey: "staff.nav.programs",
    icon: FolderKanban,
    activePrefixes: ["/staff/selection"],
  },
  { href: "/staff/stats", labelKey: "staff.nav.stats", icon: ChartColumn },
  // 확장 X15: 선발 결과 이의 신청·체류 자격·외부 요청 삭제·긴급 기준점·신청 자동 차단
  {
    href: "/staff/exceptions",
    labelKey: "staff.exceptions.nav",
    icon: ShieldAlert,
  },
  { href: "/staff/system", labelKey: "staff.nav.system", icon: Server },
];

/** 상담사·관리자 메뉴. PC(md 이상)에서는 왼쪽 세로 막대, 좁은 화면에서는 가로로 넘기는 줄. */
export function StaffSidebarNav() {
  // 동적 경로([id])는 경로를 요청 때 알 수 있으므로, 먼저 활성 표시 없는 메뉴를 보여 주고 이어서 채운다.
  return (
    <Suspense fallback={<SidebarNav pathname={null} />}>
      <SidebarNavWithPathname />
    </Suspense>
  );
}

function SidebarNavWithPathname() {
  return <SidebarNav pathname={usePathname()} />;
}

function SidebarNav({ pathname }: { pathname: string | null }) {
  return (
    <nav aria-label={t("staff.nav.label")}>
      <ul className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
        {ITEMS.map((item) => {
          const active = pathname !== null && isNavItemActive(pathname, item);
          const Icon = item.icon;
          return (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-10 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
              >
                <Icon aria-hidden className="size-4" />
                {t(item.labelKey)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
