import type { Metadata } from "next";
import { Suspense } from "react";
import { LocaleBoundary } from "@/components/i18n/locale-boundary";
import { PublicHeader } from "@/components/i18n/public-header";
import { GRADUATE_APP_METADATA } from "@/components/onboarding/pwa-metadata";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = GRADUATE_APP_METADATA;

/**
 * 하단 탭 없이 한 가지 일에 집중하는 졸업생 화면: 랜딩, 가입·동의, 3분 체크인.
 * 모바일 우선(360px 이상), 넓은 화면에서는 가운데 정렬.
 * 화면 언어(확장 X13)는 쿠키에서 읽으므로 내용을 <Suspense> + <LocaleBoundary>로 감싼다.
 */
export default function GraduateFlowLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="group/flow flex min-h-dvh flex-col">
      {/* data-wide가 있는 화면(랜딩)만 넓게 쓴다 */}
      <PublicHeader className="max-w-screen-md group-has-[[data-wide]]/flow:max-w-screen-lg" />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-screen-md flex-1 group-has-[[data-wide]]/flow:max-w-screen-lg px-4 py-6 outline-none"
      >
        <Suspense fallback={<FlowFallback />}>
          <LocaleBoundary>{children}</LocaleBoundary>
        </Suspense>
      </main>
    </div>
  );
}

function FlowFallback() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}
