import type { Metadata } from "next";
import Link from "next/link";
import { PlaceholderPage } from "@/components/layout/placeholder-page";
import { t } from "@/lib/i18n";

const title = t("auth.login.title");

export const metadata: Metadata = { title };

/** 졸업생과 상담사·관리자가 함께 쓰는 로그인. 로그인 뒤 역할에 따라 /home 또는 /staff/dashboard로 보낸다(다음 단계). */
export default function LoginPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-screen-sm items-center px-4">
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
        className="mx-auto w-full max-w-screen-sm flex-1 px-4 py-6 outline-none"
      >
        <PlaceholderPage title={title} />
        <p className="mt-2 text-muted-foreground">
          {t("auth.login.description")}
        </p>
      </main>
    </div>
  );
}
