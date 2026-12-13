"use client";

import Link from "next/link";
import { useMemo } from "react";
import { formatKstShort } from "@/lib/datetime";
import { useT } from "@/lib/i18n-client";
import type { ProgramCardData } from "@/lib/programs/types";
import {
  canWish,
  competitionDisplay,
  competitionText,
  computeBadges,
  isWaitlistClosed,
  phaseLabel,
  programPhase,
} from "@/lib/programs/view";
import { applicationStatusLabel } from "@/lib/programs/labels";
import { useLiveProgramStats, useServerClock } from "./live";
import { NextRoundAlertButton } from "./next-round-button";
import { CompetitionBadges } from "./program-card";
import { WishButton } from "./wish-button";

/** 상세 화면 시각 갱신 주기 (임의 값) */
const DETAIL_TICK_MS = 10_000;

const linkButton =
  "inline-flex h-11 items-center justify-center rounded-lg px-4 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * 상세 화면의 실시간 부분: 배지, 경쟁률, 담기·신청 버튼 상태.
 * "인기"(경쟁률 상위 10%)는 다른 프로그램과 견줘야 정해지므로 상세에서는 마감 임박·여유만 보인다.
 */
export function ProgramDetailLive({
  card,
  serverNow,
}: {
  card: ProgramCardData;
  serverNow: number;
}) {
  const t = useT();
  const initialStats = useMemo(() => [card.stats], [card.stats]);
  const statsMap = useLiveProgramStats(initialStats);
  const stats = statsMap[card.program.id] ?? card.stats;
  const { now } = useServerClock(serverNow, {
    tickMs: DETAIL_TICK_MS,
    sync: false,
  });
  const { program, application, ineligibleReasons } = card;
  const phase = programPhase(program, now);
  const badges = useMemo(
    () =>
      (computeBadges([{ program, stats }], now).get(program.id) ?? []).filter(
        (b) => b !== "인기",
      ),
    [program, stats, now],
  );
  const separator = t("graduate.programs.eligibility.separator");
  const waitlistClosed = phase === "open" && isWaitlistClosed(program, stats);

  return (
    <div className="flex flex-col gap-4">
      <section
        aria-labelledby="competition-title"
        className="flex flex-col gap-2 rounded-xl border p-4"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="competition-title" className="text-base font-semibold">
            {t("graduate.programs.detail.competitionTitle")}
          </h2>
          <CompetitionBadges badges={badges} />
        </div>
        <p className="text-lg font-semibold tabular-nums">
          {competitionText(competitionDisplay(program, stats, now), t)}
        </p>
        <p className="text-sm text-muted-foreground">
          {phaseLabel(program, now, t)}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("graduate.programs.list.liveNote")}
        </p>
      </section>

      <section
        aria-labelledby="actions-title"
        className="flex flex-col gap-3 rounded-xl border p-4"
      >
        <h2 id="actions-title" className="text-base font-semibold">
          {t("graduate.programs.detail.actionsTitle")}
        </h2>
        {application ? (
          <div className="flex flex-col gap-2">
            <p className="font-medium">
              {t("graduate.programs.detail.applied", {
                status: applicationStatusLabel(application.status, t),
              })}
            </p>
            <Link
              href="/applications"
              className={`${linkButton} border border-border bg-background hover:bg-muted`}
            >
              {t("graduate.programs.detail.viewMyApplications")}
            </Link>
          </div>
        ) : ineligibleReasons.length > 0 ? (
          <p className="text-sm text-destructive">
            {t("graduate.programs.list.notEligible", {
              reasons: ineligibleReasons.join(separator),
            })}
          </p>
        ) : phase === "open" && !waitlistClosed ? (
          <Link
            href={`/apply?program=${program.id}`}
            className={`${linkButton} bg-primary text-primary-foreground hover:bg-primary/80`}
          >
            {t("graduate.programs.detail.applyNow")}
          </Link>
        ) : phase === "wishing" || phase === "before_wish" ? (
          <p className="text-sm">
            {t("graduate.programs.detail.applyOpensAt", {
              at: formatKstShort(program.apply_opens_at, t.locale),
            })}
          </p>
        ) : waitlistClosed ? (
          <p className="text-sm font-medium">
            {t("graduate.programs.errors.waitlistFull")}
          </p>
        ) : (
          <p className="text-sm">{phaseLabel(program, now, t)}</p>
        )}
        <div className="flex flex-wrap items-start gap-2">
          <WishButton
            programId={program.id}
            title={program.title}
            wished={card.wished}
            disabled={!canWish(phase) || ineligibleReasons.length > 0}
            eligibilityReasons={ineligibleReasons}
          />
          {!application && (waitlistClosed || phase === "closed") ? (
            <NextRoundAlertButton programId={program.id} />
          ) : null}
        </div>
      </section>
    </div>
  );
}
