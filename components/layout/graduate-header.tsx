import {
  Bell,
  CircleQuestionMark,
  Menu,
  Settings,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Brand } from "./brand";
import { koT, type MessageKey, type T } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";

const SUB_MENU: { href: string; labelKey: MessageKey; icon: LucideIcon }[] = [
  {
    href: "/notifications",
    labelKey: "graduate.nav.notifications",
    icon: Bell,
  },
  { href: "/settings", labelKey: "graduate.nav.settings", icon: Settings },
  { href: "/help", labelKey: "graduate.nav.help", icon: CircleQuestionMark },
  // 확장 기능 모음 (서류·모의면접·스터디·멘토링·외부 지원사업 등)
  { href: "/more", labelKey: "graduate.nav.more", icon: Menu },
];

/**
 * 졸업생 상단 막대: 서비스 이름과 보조 화면(알림함·설정·도움말).
 * 화면 언어(확장 X13)는 쿠키에서 읽으므로 먼저 한국어 막대를 보여 주고 이어서 바꾼다.
 */
export function GraduateHeader() {
  return (
    <Suspense fallback={<HeaderView t={koT} />}>
      <LocalizedHeader />
    </Suspense>
  );
}

async function LocalizedHeader() {
  return <HeaderView t={await getT()} />;
}

function HeaderView({ t }: { t: T }) {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="mx-auto flex h-14 max-w-screen-sm items-center justify-between px-4">
        <Link
          href="/home"
          className="rounded-md text-lg font-bold text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Brand name={t("common.appName")} />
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
