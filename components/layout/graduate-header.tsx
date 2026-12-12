import {
  Bell,
  CircleQuestionMark,
  Settings,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { t, type MessageKey } from "@/lib/i18n";

const SUB_MENU: { href: string; labelKey: MessageKey; icon: LucideIcon }[] = [
  {
    href: "/notifications",
    labelKey: "graduate.nav.notifications",
    icon: Bell,
  },
  { href: "/settings", labelKey: "graduate.nav.settings", icon: Settings },
  { href: "/help", labelKey: "graduate.nav.help", icon: CircleQuestionMark },
];

/** 졸업생 상단 막대: 서비스 이름과 보조 화면(알림함·설정·도움말). */
export function GraduateHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="mx-auto flex h-14 max-w-screen-sm items-center justify-between px-4">
        <Link
          href="/home"
          className="rounded-md text-lg font-bold text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t("common.appName")}
        </Link>
        <nav aria-label={t("graduate.nav.subLabel")}>
          <ul className="flex items-center gap-1">
            {SUB_MENU.map(({ href, labelKey, icon: Icon }) => (
              <li key={href}>
                <Button asChild variant="ghost" size="icon" className="size-11">
                  <Link
                    href={href}
                    aria-label={t(labelKey)}
                    title={t(labelKey)}
                  >
                    <Icon aria-hidden className="size-5" />
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
