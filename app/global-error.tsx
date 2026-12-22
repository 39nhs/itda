"use client";

import { ErrorView } from "@/components/layout/status-view";
import { t } from "@/lib/i18n";
import "./globals.css";

/** 루트 레이아웃까지 실패한 경우. 문서 전체를 새로 그리므로 html·body와 스타일을 직접 넣는다. */
export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <title>{t("common.errorPage.title")}</title>
        <main
          id="main"
          className="mx-auto flex w-full max-w-screen-sm flex-1 flex-col justify-center px-4"
        >
          <ErrorView error={error} retry={retry} homeHref="/" />
        </main>
      </body>
    </html>
  );
}
