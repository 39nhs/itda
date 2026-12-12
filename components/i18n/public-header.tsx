import Link from "next/link";
import { Suspense } from "react";
import { createT, koT, type T } from "@/lib/i18n";
import { LocaleProvider } from "@/lib/i18n-client";
import { getLocale } from "@/lib/i18n-server";
import { cn } from "@/lib/utils";
import { LanguageToggle } from "./language-toggle";

/**
 * 로그인 전에도 보이는 졸업생 화면(랜딩·가입·체크인·로그인)의 머리 막대: 서비스 이름 + 언어 토글.
 * 가입 전 유학생도 영어를 고를 수 있게 토글을 둔다. 쿠키를 읽는 부분만 `<Suspense>` 안에 두고,
 * 먼저 한국어 막대를 보여 준 뒤 locale에 맞게 바꾼다.
 */
export function PublicHeader({ className }: { className?: string }) {
  return (
    <header className="border-b">
      <div
        className={cn(
          "mx-auto flex h-14 items-center justify-between gap-3 px-4",
          className,
        )}
      >
        <Suspense fallback={<HeaderContent t={koT} />}>
          <LocalizedHeaderContent />
        </Suspense>
      </div>
    </header>
  );
}

async function LocalizedHeaderContent() {
  const locale = await getLocale();
  return (
    <LocaleProvider locale={locale}>
      <HeaderContent t={createT(locale)} />
    </LocaleProvider>
  );
}

function HeaderContent({ t }: { t: T }) {
  return (
    <>
      <Link
        href="/"
        className="rounded-md text-lg font-bold text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {t("common.appName")}
      </Link>
      <LanguageToggle compact />
    </>
  );
}
