"use client";

import { ErrorView } from "@/components/layout/status-view";

/** 영역 레이아웃까지 실패했거나 자체 error.tsx가 없는 화면(첫 화면, 가입, 로그인 등)의 오류 */
export default function RootError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-screen-sm flex-1 flex-col justify-center px-4"
    >
      <ErrorView error={error} retry={retry} homeHref="/" />
    </main>
  );
}
