"use client";

import Link from "next/link";
import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/lib/i18n-client";
import type { CompetitionBadge } from "@/lib/scoring/competition";
import type { ProgramCardData, ProgramStatsRow } from "@/lib/programs/types";
import {
  badgeLabel,
  canWish,
  competitionDisplay,
  competitionText,
  phaseLabel,
  programPhase,
} from "@/lib/programs/view";
import {
  applicationStatusLabel,
  programTypeLabel,
  selectionTypeLabel,
} from "@/lib/programs/labels";
import { WishButton } from "./wish-button";

const BADGE_VARIANT: Record<
  CompetitionBadge,
  "destructive" | "secondary" | "outline"
> = {
  "마감 임박": "destructive",
  여유: "secondary",
  인기: "outline",
};

export function CompetitionBadges({ badges }: { badges: CompetitionBadge[] }) {
  const t = useT();
  if (badges.length === 0) return null;
  return (
    <>
      {badges.map((b) => (
        <Badge key={b} variant={BADGE_VARIANT[b]}>
          {badgeLabel(b, t)}
        </Badge>
      ))}
    </>
  );
}

/** 프로그램 목록 카드: 유형·선발 방식·배지, 제목, 일정, 경쟁률·남은 자리, 추천 이유, 담기 버튼 */
export function ProgramCard({
  card,
  stats,
  badges,
  now,
  headingLevel = 2,
}: {
  card: ProgramCardData;
  stats: ProgramStatsRow;
  badges: CompetitionBadge[];
  now: number;
  headingLevel?: 2 | 3;
}) {
  const t = useT();
  const titleId = useId();
  const { program, application, recommendation, ineligibleReasons } = card;
  const phase = programPhase(program, now);
  const competition = competitionDisplay(program, stats, now);
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const separator = t("graduate.programs.eligibility.separator");

  return (
    <article
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground"
    >
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>{programTypeLabel(program.type)}</span>
        <span aria-hidden>·</span>
        <span>{selectionTypeLabel(program.selection_type)}</span>
        <CompetitionBadges badges={badges} />
      </div>
      <div className="flex flex-col gap-1">
        <Heading id={titleId} className="text-base leading-snug font-semibold">
          <Link
            href={`/programs/${program.id}`}
            className="rounded-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {program.title}
          </Link>
        </Heading>
        {program.org_name ? (
          <p className="text-sm text-muted-foreground">{program.org_name}</p>
        ) : null}
      </div>
      <dl className="flex flex-col gap-1 text-sm">
        <div>
          <dt className="sr-only">
            {t("graduate.programs.detail.scheduleTitle")}
          </dt>
          <dd>{phaseLabel(program, now, t)}</dd>
        </div>
        <div>
          <dt className="sr-only">
            {t("graduate.programs.detail.competitionTitle")}
          </dt>
          <dd className="font-medium tabular-nums">
            {competitionText(competition, t)}
          </dd>
        </div>
      </dl>
      {recommendation?.reason ? (
        <p className="line-clamp-2 text-sm text-muted-foreground">
          {recommendation.reason}
        </p>
      ) : null}
      {ineligibleReasons.length > 0 ? (
        <p className="text-sm text-destructive">
          {t("graduate.programs.list.notEligible", {
            reasons: ineligibleReasons.join(separator),
          })}
        </p>
      ) : null}
      {application ? (
        <p className="text-sm font-medium">
          {t("graduate.programs.list.myStatus", {
            status: applicationStatusLabel(application.status, t),
          })}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <WishButton
          programId={program.id}
          title={program.title}
          wished={card.wished}
          disabled={!canWish(phase) || ineligibleReasons.length > 0}
          eligibilityReasons={ineligibleReasons}
        />
        <Link
          href={`/programs/${program.id}`}
          aria-label={t("graduate.programs.list.detailLinkLabel", {
            title: program.title,
          })}
          className="inline-flex h-11 items-center rounded-lg px-3 text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t("graduate.programs.list.detailLink")}
        </Link>
      </div>
    </article>
  );
}
