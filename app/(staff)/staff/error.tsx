"use client";

import { ErrorView } from "@/components/layout/status-view";

/** 상담사·관리자 화면에서 잡지 않은 오류. 메뉴는 그대로 두고 본문만 바꾼다. */
export default function StaffError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return <ErrorView error={error} retry={retry} homeHref="/staff/dashboard" />;
}
