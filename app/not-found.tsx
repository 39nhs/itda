import type { Metadata } from "next";
import { Suspense } from "react";
import { LocaleBoundary } from "@/components/i18n/locale-boundary";
import { NotFoundView } from "@/components/layout/status-view";
import { t } from "@/lib/i18n";

export const metadata: Metadata = { title: t("common.notFoundPage.title") };

/** 없는 주소. 먼저 한국어로 보여 주고 화면 언어를 읽은 뒤 바꾼다. */
export default function NotFound() {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-screen-sm flex-1 flex-col justify-center px-4 outline-none"
    >
      <Suspense fallback={<NotFoundView homeHref="/" />}>
        <LocaleBoundary>
          <NotFoundView homeHref="/" />
        </LocaleBoundary>
      </Suspense>
    </main>
  );
}
