"use client";

import { ErrorView } from "@/components/layout/status-view";

/** 기업 담당자 화면에서 잡지 않은 오류. 메뉴는 그대로 두고 본문만 바꾼다. */
export default function PartnerError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <ErrorView error={error} retry={retry} homeHref="/partner/dashboard" />
  );
}
