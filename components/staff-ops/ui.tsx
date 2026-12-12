/**
 * 상담사 운영·관리자 화면 공용 조각 (서버·클라이언트 어디서나 쓰는 표시용 컴포넌트).
 */
import Link from "next/link";
import { cn } from "@/lib/utils";
import {
  formatKstDateTime,
  formatKstShort,
  toKstIsoString,
} from "@/lib/datetime";
import { t } from "@/lib/i18n";

/** 화면 제목과 설명 */
export function OpsPageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex flex-col gap-1">
        <h1 id="page-title" className="text-2xl font-bold tracking-tight">
          {title}
        </h1>
        {description ? (
          <p className="text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {children}
    </header>
  );
}

/** 구역 제목 */
export function OpsSection({
  id,
  title,
  description,
  actions,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 id={id} className="text-lg font-semibold">
            {title}
          </h2>
          {description ? (
            <p className="text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** 한국 시간 표시 (<time>에 기계용 값) */
export function KstTime({
  value,
  short = false,
  className,
}: {
  value: string | null | undefined;
  short?: boolean;
  className?: string;
}) {
  if (!value)
    return <span className={className}>{t("staff.ops.common.dash")}</span>;
  return (
    <time
      dateTime={toKstIsoString(value)}
      className={cn("whitespace-nowrap", className)}
    >
      {short ? formatKstShort(value) : formatKstDateTime(value)}
    </time>
  );
}

/** 링크로 된 탭 (URL에 상태를 둬서 새로 고침·공유해도 같은 탭) */
export function TabLinks({
  label,
  items,
  current,
  size = "default",
}: {
  label: string;
  items: { href: string; value: string; label: string }[];
  current: string;
  size?: "default" | "sm";
}) {
  return (
    <nav aria-label={label}>
      <ul
        className={cn(
          "flex flex-wrap gap-1 border-b",
          size === "sm" && "border-b-0",
        )}
      >
        {items.map((item) => {
          const active = item.value === current;
          return (
            <li key={item.value}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-9 items-center rounded-t-md px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  size === "sm" && "rounded-md",
                  active
                    ? size === "sm"
                      ? "bg-secondary text-secondary-foreground"
                      : "border-b-2 border-primary text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** 불러오기 실패·빈 상태 안내 */
export function OpsNotice({
  children,
  tone = "muted",
}: {
  children: React.ReactNode;
  tone?: "muted" | "error";
}) {
  return (
    <p
      role={tone === "error" ? "alert" : undefined}
      className={cn(
        "rounded-lg border px-4 py-3 text-sm",
        tone === "error"
          ? "border-destructive/40 bg-destructive/5 text-destructive"
          : "text-muted-foreground",
      )}
    >
      {children}
    </p>
  );
}

/** Suspense 대기 화면 */
export function OpsLoading() {
  return (
    <p role="status" className="py-6 text-sm text-muted-foreground">
      {t("staff.ops.common.loading")}
    </p>
  );
}

/** 표를 감싸 좁은 화면에서는 가로로 넘긴다 */
export function TableWrap({ children }: { children: React.ReactNode }) {
  return <div className="overflow-x-auto rounded-lg border">{children}</div>;
}

export const nativeSelectClass =
  "h-8 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30";

export const checkboxClass = "size-4 accent-primary";
