import { GraduateBottomNav } from "@/components/layout/graduate-bottom-nav";
import { GraduateHeader } from "@/components/layout/graduate-header";

/**
 * 졸업생 앱 화면: 상단 막대(보조 메뉴) + 하단 탭. 모바일 우선(360px 이상).
 * 하단 탭이 내용을 가리지 않게 아래 여백을 둔다.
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
        {children}
      </main>
      <GraduateBottomNav />
    </div>
  );
}
