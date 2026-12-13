import Link from "next/link";
import { Suspense } from "react";
import { ChevronRight } from "lucide-react";
import { koT, type MessageKey, type T } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";

/**
 * 더 보기: 확장 기능으로 가는 입구 모음 (서류 준비, 모의면접, 스터디, 내 진행, 멘토링, 외부 지원사업, 회사 생활 체크).
 * 각 화면이 기능 스위치로 꺼져 있으면 그 화면이 안내를 보여 준다.
 */
const ITEMS: { href: string; key: string }[] = [
  { href: "/documents", key: "documents" },
  { href: "/interview", key: "interview" },
  { href: "/groups", key: "groups" },
  { href: "/me/progress", key: "progress" },
  { href: "/mentoring", key: "mentoring" },
  { href: "/policies", key: "policies" },
  { href: "/followup", key: "followup" },
];

export default function MorePage() {
  return (
    <Suspense fallback={<MoreView t={koT} />}>
      <LocalizedMore />
    </Suspense>
  );
}

async function LocalizedMore() {
  return <MoreView t={await getT()} />;
}

function MoreView({ t }: { t: T }) {
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t("graduate.more.title")}</h1>
      <p className="text-sm text-muted-foreground">{t("graduate.more.intro")}</p>
      <ul className="divide-y rounded-lg border">
        {ITEMS.map(({ href, key }) => (
          <li key={href}>
            <Link
              href={href}
              className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span>
                <span className="block font-medium">
                  {t(`graduate.more.items.${key}.title` as MessageKey)}
                </span>
                <span className="block text-sm text-muted-foreground">
                  {t(`graduate.more.items.${key}.desc` as MessageKey)}
                </span>
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
