import type { Metadata } from "next";
import { Suspense } from "react";
import { GraduateBottomNav } from "@/components/layout/graduate-bottom-nav";
import { GraduateHeader } from "@/components/layout/graduate-header";
import { LocaleBoundary } from "@/components/i18n/locale-boundary";
import { GraduateGate } from "@/components/onboarding/graduate-gate";
import { GRADUATE_APP_METADATA } from "@/components/onboarding/pwa-metadata";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = GRADUATE_APP_METADATA;

/**
 * 졸업생 앱 화면: 상단 막대(보조 메뉴) + 하단 탭. 모바일 우선(360px 이상).
 * 하단 탭이 내용을 가리지 않게 아래 여백을 둔다.
 * 역할 확인(졸업생만)과 체크인 전 띠는 GraduateGate가 한다.
 */
export default function GraduateTabsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col">
      <GraduateHeader />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-screen-sm flex-1 px-4 pt-6 pb-[calc(5rem+env(safe-area-inset-bottom))] outline-none"
      >
        <Suspense fallback={<GateFallback />}>
          <LocaleBoundary>
            <GraduateGate>{children}</GraduateGate>
          </LocaleBoundary>
        </Suspense>
      </main>
      {/* 화면 언어(확장 X13): 먼저 한국어 탭을 보여 주고 locale을 읽은 뒤 바꾼다 */}
      <Suspense fallback={<GraduateBottomNav />}>
        <LocaleBoundary>
          <GraduateBottomNav />
        </LocaleBoundary>
      </Suspense>
    </div>
  );
}

function GateFallback() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}
