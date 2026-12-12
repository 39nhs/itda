"use client";

import {
  ClipboardList,
  House,
  LayoutGrid,
  MessageCircle,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n-client";
import { isNavItemActive, type NavItem } from "./nav-items";

const ITEMS: (NavItem & { icon: LucideIcon })[] = [
  {
    href: "/home",
    labelKey: "graduate.nav.home",
    icon: House,
    activePrefixes: ["/employment"],
  },
  {
    href: "/programs",
    labelKey: "graduate.nav.programs",
    icon: LayoutGrid,
    activePrefixes: ["/apply"],
  },
  {
    href: "/applications",
    labelKey: "graduate.nav.applications",
    icon: ClipboardList,
  },
  { href: "/counsel", labelKey: "graduate.nav.counsel", icon: MessageCircle },
];

/** 졸업생 하단 탭. 화면 폭 360px에서도 네 칸이 한 줄에 들어간다. */
export function GraduateBottomNav() {
  // 동적 경로([id])는 경로를 요청 때 알 수 있으므로, 먼저 활성 표시 없는 메뉴를 보여 주고 이어서 채운다.
  return (
    <Suspense fallback={<BottomNav pathname={null} />}>
      <BottomNavWithPathname />
    </Suspense>
  );
}

function BottomNavWithPathname() {
  return <BottomNav pathname={usePathname()} />;
}

function BottomNav({ pathname }: { pathname: string | null }) {
  const t = useT();
  return (
    <nav
      aria-label={t("graduate.nav.mainLabel")}
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur supports-[backdrop-filter]:bg-background/80"
    >
      <ul className="mx-auto grid max-w-screen-sm grid-cols-4">
        {ITEMS.map((item) => {
          const active = pathname !== null && isNavItemActive(pathname, item);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-14 flex-col items-center justify-center gap-1 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
                  active
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon
                  aria-hidden
                  className="size-5"
                  strokeWidth={active ? 2.5 : 2}
                />
                {t(item.labelKey)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
