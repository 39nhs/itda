import { Skeleton } from "@/components/ui/skeleton";
import { koT, type T } from "@/lib/i18n";

/**
 * 목록·카드 자리 (데이터를 읽는 동안). Suspense fallback이라 쿠키를 읽지 않는다:
 * 화면 언어(확장 X13)는 부르는 화면이 `t`로 넘긴다 (없으면 한국어).
 */
export function ListSkeleton({
  count = 3,
  t = koT,
}: {
  count?: number;
  t?: T;
}) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <span className="sr-only">{t("common.loading")}</span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-3 rounded-xl border p-4">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-11 w-24" />
        </div>
      ))}
    </div>
  );
}
