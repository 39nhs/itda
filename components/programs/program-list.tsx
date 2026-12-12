"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useT } from "@/lib/i18n-client";
import {
  filterAndSortPrograms,
  pickRelaxedPrograms,
  type ProgramFilters,
} from "@/lib/programs/filters";
import type { ProgramCardData } from "@/lib/programs/types";
import { computeBadges } from "@/lib/programs/view";
import { COMPETITION_DEFAULTS, formatRatio } from "@/lib/scoring/competition";
import { useLiveProgramStats, useServerClock } from "./live";
import { ProgramCard } from "./program-card";

/** 목록 시각 갱신 주기: 배지(마감 임박)·단계 표시용이라 초 단위가 필요 없다 (임의 값) */
const LIST_TICK_MS = 30_000;

/**
 * 프로그램 목록 (실시간 경쟁률). 거르기·정렬은 주소 검색어로 받은 값으로 여기서 한다.
 * 배지의 "인기"(상위 10%)는 거르기 전 전체 목록으로 정한다.
 */
export function ProgramList({
  cards,
  filters,
  serverNow,
  wishCount,
  wishlistLimit,
}: {
  cards: ProgramCardData[];
  filters: ProgramFilters;
  serverNow: number;
  wishCount: number;
  wishlistLimit: number | null;
}) {
  const t = useT();
  const initialStats = useMemo(() => cards.map((c) => c.stats), [cards]);
  const stats = useLiveProgramStats(initialStats);
  const { now } = useServerClock(serverNow, {
    tickMs: LIST_TICK_MS,
    sync: false,
  });

  const live = useMemo(
    () => cards.map((c) => ({ ...c, stats: stats[c.program.id] ?? c.stats })),
    [cards, stats],
  );
  const badges = useMemo(() => computeBadges(live, now), [live, now]);
  const visible = useMemo(
    () => filterAndSortPrograms(live, filters, now),
    [live, filters, now],
  );
  const relaxed = useMemo(
    () =>
      filters.sort === "recommended"
        ? pickRelaxedPrograms(live, badges, now)
        : [],
    [live, badges, now, filters.sort],
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 rounded-xl bg-muted p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm">
          {wishlistLimit != null
            ? t("graduate.programs.list.wishCountWithLimit", {
                count: wishCount,
                limit: wishlistLimit,
              })
            : t("graduate.programs.list.wishCount", { count: wishCount })}
        </p>
        <Link
          href="/apply"
          className="inline-flex h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/80 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t("graduate.programs.list.goApply")}
        </Link>
      </div>

      {relaxed.length > 0 ? (
        <section
          aria-labelledby="relaxed-title"
          className="flex flex-col gap-3"
        >
          <div>
            <h2 id="relaxed-title" className="text-lg font-semibold">
              {t("graduate.programs.list.relaxedTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t("graduate.programs.list.relaxedLead", {
                ratio: formatRatio(COMPETITION_DEFAULTS.relaxedBelow),
              })}
            </p>
          </div>
          <ul className="flex flex-col gap-3">
            {relaxed.map((c) => (
              <li key={c.program.id}>
                <ProgramCard
                  card={c}
                  stats={c.stats}
                  badges={badges.get(c.program.id) ?? []}
                  now={now}
                  headingLevel={3}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section
        aria-labelledby="all-programs-title"
        className="flex flex-col gap-3"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="all-programs-title" className="text-lg font-semibold">
            {t("graduate.programs.list.resultCount", { count: visible.length })}
          </h2>
          <p className="text-xs text-muted-foreground">
            {t("graduate.programs.list.liveNote")}
          </p>
        </div>
        {visible.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            {t("graduate.programs.list.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {visible.map((c) => (
              <li key={c.program.id}>
                <ProgramCard
                  card={c}
                  stats={c.stats}
                  badges={badges.get(c.program.id) ?? []}
                  now={now}
                  headingLevel={3}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-xs text-muted-foreground">
        {t("common.timezoneNote")}
      </p>
    </div>
  );
}
