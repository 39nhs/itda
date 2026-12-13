import { Skeleton } from "@/components/ui/skeleton";
import { koT, type MessageKey, type T } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** 졸업생 지원 화면의 제목과 한 줄 소개 */
export function SupportPageHeader({
  title,
  intro,
}: {
  title: string;
  intro?: string;
}) {
  return (
    <header className="flex flex-col gap-2">
      <h1 id="page-title" className="text-2xl font-bold tracking-tight">
        {title}
      </h1>
      {intro ? <p className="text-muted-foreground">{intro}</p> : null}
    </header>
  );
}

/** 데이터를 기다리는 동안 보이는 자리. `t`는 locale이 묶인 t (기본 한국어). */
export function SupportSkeleton({
  rows = 3,
  t = koT,
}: {
  rows?: number;
  t?: T;
}) {
  return (
    <div
      className="flex flex-col gap-3"
      role="status"
      aria-label={t("common.loading")}
    >
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-16 w-full" />
      ))}
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}

/** 불러오기 실패 안내. `t`는 locale이 묶인 t (기본 한국어). */
export function SupportLoadError({
  messageKey,
  t = koT,
}: {
  messageKey: MessageKey;
  t?: T;
}) {
  return (
    <p
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm"
    >
      {t(messageKey)}
    </p>
  );
}

/** 섹션 제목 (h2) */
export function SupportSection({
  id,
  title,
  description,
  children,
  className,
}: {
  id: string;
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn("flex flex-col gap-3", className)}
    >
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-lg font-semibold">
          {title}
        </h2>
        {description ? (
          <p className="text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}
