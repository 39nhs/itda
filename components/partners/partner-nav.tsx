"use client";

/** 기업 포털 위쪽 메뉴 (확장 X11). 공용 사이드바(staff-sidebar-nav)와 따로 둔다. */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isNavItemActive, type NavItem } from "@/components/layout/nav-items";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export const PARTNER_NAV_ITEMS: NavItem[] = [
  { href: "/partner/dashboard", labelKey: "partner.nav.dashboard" },
  { href: "/partner/postings", labelKey: "partner.nav.postings" },
  { href: "/partner/applicants", labelKey: "partner.nav.applicants" },
  { href: "/partner/interviews", labelKey: "partner.nav.interviews" },
];

export function PartnerNav() {
  const pathname = usePathname() ?? "";
  return (
    <nav aria-label={t("partner.nav.label")}>
      <ul className="flex flex-wrap gap-1">
        {PARTNER_NAV_ITEMS.map((item) => {
          const active = isNavItemActive(pathname, item);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-10 items-center rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  active
                    ? "bg-secondary text-secondary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(item.labelKey)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
