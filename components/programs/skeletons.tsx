import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/i18n";

/** 목록·카드 자리 (데이터를 읽는 동안) */
export function ListSkeleton({ count = 3 }: { count?: number }) {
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
