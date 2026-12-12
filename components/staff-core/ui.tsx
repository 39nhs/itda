import { Badge } from "@/components/ui/badge";
import { RISK_LEVEL, type RiskLevelCode } from "@/lib/codes";
import {
  formatKstDateTime,
  toKstIsoString,
  type DateInput,
} from "@/lib/datetime";
import { hasMessage, t, type MessageKey } from "@/lib/i18n";
import type { RiskReason } from "@/lib/staff-core/dashboard";
import { cn } from "@/lib/utils";

/** 상담사 핵심 화면 공용 표시 조각 (서버·클라이언트 어디서나). */

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 id="page-title" className="text-2xl font-bold tracking-tight">
          {title}
        </h1>
        {description && <p className="text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

const LEVEL_CLASS: Record<RiskLevelCode, string> = {
  urgent: "bg-red-600 text-white dark:bg-red-500",
  caution: "bg-amber-400 text-amber-950",
  watch: "bg-sky-100 text-sky-900 dark:bg-sky-900 dark:text-sky-50",
};

export function RiskBadge({ level }: { level: RiskLevelCode | null }) {
  if (!level) {
    return <Badge variant="outline">{t("staff.core.risk.noScore")}</Badge>;
  }
  return (
    <Badge className={LEVEL_CLASS[level]}>{RISK_LEVEL.labels[level]}</Badge>
  );
}

export function reasonLabel(r: RiskReason): string {
  if (r.label) return r.label;
  const key = `staff.core.risk.reasons.${r.code}`;
  return hasMessage(key) ? t(key as MessageKey) : r.code;
}

export function ReasonTags({ reasons }: { reasons: RiskReason[] }) {
  if (reasons.length === 0)
    return <span className="text-muted-foreground">-</span>;
  return (
    <ul
      className="flex flex-wrap gap-1"
      aria-label={t("staff.core.risk.reasonsTitle")}
    >
      {reasons.map((r) => (
        <li key={r.code}>
          <Badge
            variant="secondary"
            className={
              r.code === "crisis_signal" ? "bg-red-100 text-red-900" : undefined
            }
          >
            {reasonLabel(r)}
            {r.points ? ` +${r.points}` : ""}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/** <time>에 KST로 시간대를 붙여 보여 준다 */
export function KstTime({
  value,
  format = formatKstDateTime,
  className,
}: {
  value: DateInput;
  format?: (v: DateInput) => string;
  className?: string;
}) {
  return (
    <time dateTime={toKstIsoString(value)} className={className}>
      {format(value)}
    </time>
  );
}

export function Section({
  title,
  description,
  children,
  className,
  id,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id: string;
  actions?: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 id={id} className="text-lg font-semibold">
            {title}
          </h2>
          {description && (
            <p className="text-sm text-muted-foreground">{description}</p>
          )}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Notice({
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
        "rounded-lg p-3 text-sm",
        tone === "error"
          ? "bg-destructive/10 text-destructive"
          : "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </p>
  );
}

export function LoadingNotice() {
  return (
    <p role="status" className="text-muted-foreground">
      {t("staff.core.common.loading")}
    </p>
  );
}

/** 네이티브 select (폼 전송·키보드 접근이 쉬움). components/ui/input과 같은 모양 */
export const selectClass =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30";
