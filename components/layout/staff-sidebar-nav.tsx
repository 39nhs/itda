"use client";

import {
  Building2,
  ChartColumn,
  ClipboardCheck,
  FileBarChart,
  FileChartColumn,
  FileText,
  FolderKanban,
  HandCoins,
  HeartHandshake,
  LayoutDashboard,
  ListChecks,
  Plug,
  Send,
  Server,
  ShieldAlert,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { usePathname } from "next/navigation";
import type { Role } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";
import { isNavItemActive, type NavItem } from "./nav-items";

const STAFF: Role[] = ["counselor", "admin"];

/** roles: 이 메뉴를 보이는 역할 */
const ITEMS: (NavItem & { icon: LucideIcon; roles: Role[] })[] = [
  {
    href: "/staff/dashboard",
    labelKey: "staff.nav.dashboard",
    icon: LayoutDashboard,
    activePrefixes: ["/staff/graduates", "/staff/counseling"],
    roles: STAFF,
  },
  {
    href: "/staff/outreach",
    labelKey: "staff.nav.outreach",
    icon: Send,
    roles: STAFF,
  },
  {
    href: "/staff/programs",
    labelKey: "staff.nav.programs",
    icon: FolderKanban,
    activePrefixes: ["/staff/selection"],
    roles: STAFF,
  },
  {
    href: "/staff/stats",
    labelKey: "staff.nav.stats",
    icon: ChartColumn,
    roles: STAFF,
  },
  // 확장 X4: 프로그램 평가·사후관리
  {
    href: "/staff/surveys",
    labelKey: "staff.surveys.nav",
    icon: ClipboardCheck,
    roles: STAFF,
  },
  // 확장 X5: 학과 리포트 (관리자·학과 교수)
  {
    href: "/staff/reports",
    labelKey: "staff.reports.nav",
    icon: FileBarChart,
    roles: ["admin", "professor"],
  },
  // 확장 X15: 선발 결과 이의 신청·체류 자격·외부 요청 삭제·긴급 기준점·신청 자동 차단
  {
    href: "/staff/exceptions",
    labelKey: "staff.exceptions.nav",
    icon: ShieldAlert,
    roles: STAFF,
  },
  // 확장 X8 외부 지원사업 (관리자)
  {
    href: "/staff/policies",
    labelKey: "staff.policies.nav",
    icon: HandCoins,
    roles: ["admin"],
  },
  // 확장 B~D (합칠 때 등록)
  { href: "/staff/reviews", labelKey: "staff.nav.reviews", icon: FileText, roles: STAFF },
  { href: "/staff/interview-bank", labelKey: "staff.nav.interviewBank", icon: ListChecks, roles: ["admin"] },
  { href: "/staff/groups", labelKey: "staff.nav.groups", icon: Users, roles: STAFF },
  { href: "/staff/mentoring", labelKey: "staff.nav.mentoring", icon: HeartHandshake, roles: STAFF },
  { href: "/staff/partners", labelKey: "staff.nav.partners", icon: Building2, roles: ["admin"] },
  { href: "/staff/integrations", labelKey: "staff.nav.integrations", icon: Plug, roles: ["admin"] },
  { href: "/staff/outcome-report", labelKey: "staff.nav.outcome", icon: FileChartColumn, roles: ["admin"] },
  {
    href: "/staff/system",
    labelKey: "staff.nav.system",
    icon: Server,
    roles: STAFF,
  },
];

/**
 * 역할에 맞는 메뉴: undefined(아직 모름)는 상담사 메뉴, null(로그인 확인 없이 여는 미리보기)은 전부.
 */
function itemsFor(role: Role | null | undefined) {
  if (role === null) return ITEMS;
  const r = role ?? "counselor";
  return ITEMS.filter((item) => item.roles.includes(r));
}

/** 상담사·관리자·교수 메뉴. PC(md 이상)에서는 왼쪽 세로 막대, 좁은 화면에서는 가로로 넘기는 줄. */
export function StaffSidebarNav({ role }: { role?: Role | null }) {
  // 동적 경로([id])는 경로를 요청 때 알 수 있으므로, 먼저 활성 표시 없는 메뉴를 보여 주고 이어서 채운다.
  return (
    <Suspense fallback={<SidebarNav pathname={null} role={role} />}>
      <SidebarNavWithPathname role={role} />
    </Suspense>
  );
}

function SidebarNavWithPathname({ role }: { role?: Role | null }) {
  return <SidebarNav pathname={usePathname()} role={role} />;
}

function SidebarNav({
  pathname,
  role,
}: {
  pathname: string | null;
  role?: Role | null;
}) {
  return (
    <nav aria-label={t("staff.nav.label")}>
      <ul className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
        {itemsFor(role).map((item) => {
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
