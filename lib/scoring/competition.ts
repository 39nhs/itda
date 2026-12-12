/**
 * 경쟁률과 배지 (설계서 "경쟁률 표시").
 * - 신청 중: 신청 수 / 정원. 오픈 전: 관심 담기 수 / 정원 (예상 경쟁률).
 * - 배지: 마감 24시간 전 "마감 임박", 경쟁률 1:1 미만 "여유", 경쟁률 상위 10% "인기".
 */
import { HOUR_MS, toTime } from "./common";
import type { DateLike, Program, ProgramStats } from "./types";

export type CompetitionBadge = "마감 임박" | "여유" | "인기";

export interface CompetitionConfig {
  closingSoonHours: number;
  /** 경쟁률이 이 값 미만이면 "여유" */
  relaxedBelow: number;
  /** 경쟁률 상위 비율 (0.1 = 10%) */
  popularTopRate: number;
  /** "인기"는 경쟁률이 이 값 이상일 때만 붙인다 (임의 규칙: 여유와 인기가 같이 붙지 않게) */
  popularMinRatio: number;
}

export const COMPETITION_DEFAULTS: CompetitionConfig = {
  closingSoonHours: 24,
  relaxedBelow: 1,
  popularTopRate: 0.1,
  popularMinRatio: 1,
};

export interface CompetitionRatio {
  /** expected: 오픈 전 관심 담기 기준 예상 경쟁률, current: 신청 기준 경쟁률 */
  kind: "expected" | "current";
  /** 정원이 0이면 null */
  ratio: number | null;
}

/** 경쟁률 = 신청 수 / 정원 */
export function currentRatio(
  applied_count: number,
  capacity: number,
): number | null {
  return capacity > 0 ? applied_count / capacity : null;
}

/** 예상 경쟁률 = 관심 담기 수 / 정원 */
export function expectedRatio(
  wish_count: number,
  capacity: number,
): number | null {
  return capacity > 0 ? wish_count / capacity : null;
}

/** 지금 보여줄 경쟁률. 신청 오픈 전이면 예상 경쟁률, 오픈부터는 신청 기준. */
export function competitionRatio(
  stats: Pick<ProgramStats, "wish_count" | "applied_count" | "capacity">,
  program: Pick<Program, "apply_opens_at">,
  now: DateLike,
): CompetitionRatio {
  if (toTime(now) < toTime(program.apply_opens_at)) {
    return {
      kind: "expected",
      ratio: expectedRatio(stats.wish_count, stats.capacity),
    };
  }
  return {
    kind: "current",
    ratio: currentRatio(stats.applied_count, stats.capacity),
  };
}

/** "4.2 : 1" 형식. 소수 첫째 자리 반올림. */
export function formatRatio(ratio: number): string {
  return `${(Math.round(ratio * 10) / 10).toFixed(1)} : 1`;
}

/**
 * 인기 배지 기준 경쟁률. 경쟁률이 있는 프로그램을 내림차순으로 놓고
 * 위에서 ceil(n × 10%)번째 값을 기준으로 한다(같은 값은 모두 포함, 임의 규칙). 없으면 null.
 */
export function popularThreshold(
  ratios: (number | null)[],
  config: Partial<CompetitionConfig> = {},
): number | null {
  const c = { ...COMPETITION_DEFAULTS, ...config };
  const list = ratios
    .filter((r): r is number => r != null)
    .sort((a, b) => b - a);
  if (list.length === 0) return null;
  const k = Math.max(1, Math.ceil(list.length * c.popularTopRate));
  return list[k - 1];
}

export function isRelaxed(
  ratio: number | null,
  config: Partial<CompetitionConfig> = {},
): boolean {
  const c = { ...COMPETITION_DEFAULTS, ...config };
  return ratio != null && ratio < c.relaxedBelow;
}

export function isClosingSoon(
  apply_closes_at: DateLike,
  now: DateLike,
  config: Partial<CompetitionConfig> = {},
): boolean {
  const c = { ...COMPETITION_DEFAULTS, ...config };
  const left = toTime(apply_closes_at) - toTime(now);
  return left > 0 && left <= c.closingSoonHours * HOUR_MS;
}

/** 프로그램 하나의 배지. 인기 기준값은 popularThreshold로 전체 목록에서 구해 넘긴다. */
export function competitionBadges(
  input: { apply_closes_at: DateLike; ratio: number | null },
  ctx: { now: DateLike; popularThreshold: number | null },
  config: Partial<CompetitionConfig> = {},
): CompetitionBadge[] {
  const c = { ...COMPETITION_DEFAULTS, ...config };
  const badges: CompetitionBadge[] = [];
  if (isClosingSoon(input.apply_closes_at, ctx.now, c))
    badges.push("마감 임박");
  if (isRelaxed(input.ratio, c)) badges.push("여유");
  if (
    input.ratio != null &&
    ctx.popularThreshold != null &&
    input.ratio >= ctx.popularThreshold &&
    input.ratio >= c.popularMinRatio
  ) {
    badges.push("인기");
  }
  return badges;
}

/** 목록 화면용: 프로그램 여러 개의 경쟁률과 배지를 한 번에 구한다. */
export function badgesForPrograms(
  items: {
    program: Pick<Program, "id" | "apply_opens_at" | "apply_closes_at">;
    stats: ProgramStats;
  }[],
  now: DateLike,
  config: Partial<CompetitionConfig> = {},
): Map<string, { ratio: CompetitionRatio; badges: CompetitionBadge[] }> {
  const ratios = items.map((i) => competitionRatio(i.stats, i.program, now));
  const threshold = popularThreshold(
    ratios.map((r) => r.ratio),
    config,
  );
  const out = new Map<
    string,
    { ratio: CompetitionRatio; badges: CompetitionBadge[] }
  >();
  items.forEach((i, idx) => {
    const ratio = ratios[idx];
    out.set(i.program.id, {
      ratio,
      badges: competitionBadges(
        { apply_closes_at: i.program.apply_closes_at, ratio: ratio.ratio },
        { now, popularThreshold: threshold },
        config,
      ),
    });
  });
  return out;
}
