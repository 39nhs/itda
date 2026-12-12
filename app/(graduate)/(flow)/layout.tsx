import type { Metadata } from "next";
import Link from "next/link";
import { GRADUATE_APP_METADATA } from "@/components/onboarding/pwa-metadata";
import { t } from "@/lib/i18n";

export const metadata: Metadata = GRADUATE_APP_METADATA;

/**
 * 하단 탭 없이 한 가지 일에 집중하는 졸업생 화면: 랜딩, 가입·동의, 3분 체크인.
 * 모바일 우선(360px 이상), 넓은 화면에서는 가운데 정렬.
 */
export default function GraduateFlowLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-screen-md items-center px-4">
          <Link
            href="/"
            className="rounded-md text-lg font-bold text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {t("common.appName")}
          </Link>
        </div>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-screen-md flex-1 px-4 py-6 outline-none"
      >
        {children}
      </main>
    </div>
  );
}
