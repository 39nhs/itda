import { Suspense } from "react";
import { LocaleBoundary } from "@/components/i18n/locale-boundary";
import { LoginAside } from "@/components/onboarding/login-aside";
import { PublicHeader } from "@/components/i18n/public-header";

/** 로그인·비밀번호 다시 정하기 화면 (졸업생과 상담사·관리자가 함께 씀). 모바일 우선, 넓은 화면에서는 가운데. */
export default function LoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col">
      <PublicHeader className="max-w-screen-sm lg:max-w-screen-lg" />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-md flex-1 px-4 py-8 outline-none lg:grid lg:max-w-screen-lg lg:grid-cols-2 lg:gap-16 lg:py-12"
      >
        <Suspense
          fallback={
            <div className="hidden rounded-3xl bg-secondary lg:block" />
          }
        >
          <LoginAside />
        </Suspense>
        {/* 화면 언어(확장 X13): 쿠키를 읽으므로 <Suspense> 안에서 locale을 넘긴다 */}
        <Suspense fallback={null}>
          <LocaleBoundary>
            <div className="self-center">{children}</div>
          </LocaleBoundary>
        </Suspense>
      </main>
    </div>
  );
}
