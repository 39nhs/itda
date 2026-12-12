import Link from "next/link";
import { t } from "@/lib/i18n";

/** 로그인·비밀번호 다시 정하기 화면 (졸업생과 상담사·관리자가 함께 씀). 모바일 우선, 넓은 화면에서는 가운데. */
export default function LoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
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
        className="mx-auto w-full max-w-md flex-1 px-4 py-8 outline-none"
      >
        {children}
      </main>
    </div>
  );
}
