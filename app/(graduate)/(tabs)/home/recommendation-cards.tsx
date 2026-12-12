"use client";

/**
 * 홈 추천 카드 3개. 화면에 보이면 노출, 누르면 클릭을 기록한다 (track_recommendation).
 * 이유 문장이 AI가 쓴 것(reason_source = ai)이면 "AI가 작성" 표시를 붙인다 (문구 가이드 "사람과 기계 구분").
 */
import { ArrowRight, ExternalLink, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { PROGRAM_TYPE } from "@/lib/codes";
import { formatKstDate, formatKstShort } from "@/lib/datetime";
import { useT } from "@/lib/i18n-client";
import { trackRecommendationAction } from "./actions";

export type RecommendationCardItem = {
  itemType: string;
  itemId: string;
  homeRank: number | null;
  title: string;
  subtitle: string | null;
  kind: string;
  reason: string | null;
  ai: boolean;
  deadline: string | null;
  opensAt: string | null;
  url: string | null;
  /** 외부 지원사업 표시 (예: "훈련비 지원 가능", 확장 X8). 없으면 null */
  badge?: string | null;
};

export function RecommendationCards({
  items,
  nowMs,
}: {
  items: RecommendationCardItem[];
  nowMs: number;
}) {
  const t = useT();
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const root = listRef.current;
    if (!root) return;
    const seen = new Set<string>();
    const report = (el: Element) => {
      const type = el.getAttribute("data-item-type");
      const id = el.getAttribute("data-item-id");
      if (!type || !id || seen.has(id)) return;
      seen.add(id);
      void trackRecommendationAction(type, id, "viewed").catch(() => undefined);
    };
    const cards = Array.from(root.querySelectorAll("[data-item-id]"));
    if (typeof IntersectionObserver === "undefined") {
      cards.forEach(report);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) report(e.target);
      },
      { threshold: 0.5 },
    );
    cards.forEach((c) => io.observe(c));
    return () => io.disconnect();
  }, [items]);

  const onClick = (item: RecommendationCardItem) => {
    void trackRecommendationAction(item.itemType, item.itemId, "clicked").catch(
      () => undefined,
    );
  };

  return (
    <ol ref={listRef} className="flex flex-col gap-3">
      {items.map((item) => {
        const kindLabel =
          item.itemType === "job_posting"
            ? t("graduate.onboarding.home.recommendations.jobPosting")
            : (PROGRAM_TYPE.label(item.kind) ??
              t("graduate.onboarding.home.recommendations.program"));
        const opensLater =
          item.opensAt !== null && Date.parse(item.opensAt) > nowMs;
        const titleId = `rec-${item.itemId}-title`;
        return (
          <li
            key={`${item.itemType}:${item.itemId}`}
            data-item-type={item.itemType}
            data-item-id={item.itemId}
            aria-labelledby={titleId}
            className="flex flex-col gap-3 rounded-xl border bg-card p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{kindLabel}</Badge>
              {item.badge && (
                <Link href="/policies" className="rounded-md">
                  <Badge variant="outline">{item.badge}</Badge>
                  <span className="sr-only">
                    {t("graduate.policies.trainingBadgeNote")}
                  </span>
                </Link>
              )}
              {item.deadline && (
                <span className="text-sm text-muted-foreground">
                  {t("graduate.onboarding.home.recommendations.deadline", {
                    date: formatKstDate(item.deadline, t.locale),
                  })}
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <h3 id={titleId} className="text-base leading-snug font-semibold">
                {item.title}
              </h3>
              {item.subtitle && (
                <p className="text-sm text-muted-foreground">{item.subtitle}</p>
              )}
            </div>
            {item.reason && (
              <div className="flex flex-col gap-1.5 rounded-lg bg-muted px-3 py-2">
                <p className="text-sm leading-relaxed">{item.reason}</p>
                {item.ai && (
                  <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                    <Sparkles aria-hidden className="size-3.5" />
                    <span aria-hidden>
                      {t("graduate.onboarding.home.recommendations.aiBadge")}
                    </span>
                    <span className="sr-only">
                      {t("graduate.onboarding.home.recommendations.aiNote")}
                    </span>
                  </p>
                )}
              </div>
            )}
            {opensLater && item.opensAt && (
              <p className="text-sm font-medium text-primary">
                {t("graduate.onboarding.home.recommendations.opensAt", {
                  date: formatKstShort(item.opensAt, t.locale),
                })}
              </p>
            )}
            {item.itemType === "program" ? (
              <Link
                href={`/programs/${item.itemId}`}
                onClick={() => onClick(item)}
                aria-describedby={titleId}
                className="inline-flex min-h-11 w-fit items-center gap-1 rounded-md text-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {t("graduate.onboarding.home.recommendations.view")}
                <ArrowRight aria-hidden className="size-4" />
              </Link>
            ) : (
              item.url && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => onClick(item)}
                  aria-describedby={titleId}
                  className="inline-flex min-h-11 w-fit items-center gap-1 rounded-md text-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {t("graduate.onboarding.home.recommendations.openPosting")}
                  <span className="sr-only">
                    {t("graduate.onboarding.home.recommendations.newWindow")}
                  </span>
                  <ExternalLink aria-hidden className="size-4" />
                </a>
              )
            )}
          </li>
        );
      })}
    </ol>
  );
}
