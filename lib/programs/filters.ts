/**
 * 프로그램 목록의 거르기·정렬 (순수 함수).
 * 거르기 값은 주소창 검색어(?type=&job=&deadline=&sort=)로 주고받아 새로 고쳐도 유지되게 한다.
 */
import {
  JOB_CATEGORY,
  PROGRAM_TYPE,
  type JobCategoryCode,
  type ProgramTypeCode,
} from "@/lib/codes";
import { DAY_MS } from "@/lib/scoring/common";
import type { CompetitionBadge } from "@/lib/scoring/competition";
import { programPhase } from "./view";
import type { ProgramCardData } from "./types";

export const DEADLINE_FILTERS = [
  "available",
  "openNow",
  "upcoming",
  "week",
  "all",
] as const;
export type DeadlineFilter = (typeof DEADLINE_FILTERS)[number];

export const SORT_OPTIONS = ["recommended", "deadline", "newest"] as const;
export type SortOption = (typeof SORT_OPTIONS)[number];

/** "7일 안에 마감" 거르기의 일수 (임의 값: 추천 규칙의 "마감 7일 이내"와 맞춤) */
export const CLOSING_WITHIN_DAYS = 7;

export interface ProgramFilters {
  type: ProgramTypeCode | null;
  job: JobCategoryCode | null;
  deadline: DeadlineFilter;
  sort: SortOption;
}

export const DEFAULT_FILTERS: ProgramFilters = {
  type: null,
  job: null,
  deadline: "available",
  sort: "recommended",
};

type SearchParams = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** 주소창 검색어 → 거르기. 모르는 값은 기본값으로 */
export function parseProgramFilters(sp: SearchParams): ProgramFilters {
  const type = first(sp.type);
  const job = first(sp.job);
  const deadline = first(sp.deadline);
  const sort = first(sp.sort);
  return {
    type: type && PROGRAM_TYPE.isCode(type) ? type : null,
    job: job && JOB_CATEGORY.isCode(job) ? job : null,
    deadline: (DEADLINE_FILTERS as readonly string[]).includes(deadline ?? "")
      ? (deadline as DeadlineFilter)
      : DEFAULT_FILTERS.deadline,
    sort: (SORT_OPTIONS as readonly string[]).includes(sort ?? "")
      ? (sort as SortOption)
      : DEFAULT_FILTERS.sort,
  };
}

function matchesDeadline(
  item: ProgramCardData,
  filter: DeadlineFilter,
  now: number,
): boolean {
  const phase = programPhase(item.program, now);
  switch (filter) {
    case "all":
      return true;
    case "available":
      return phase !== "closed" && phase !== "cancelled";
    case "openNow":
      return phase === "open";
    case "upcoming":
      return phase === "wishing" || phase === "before_wish";
    case "week": {
      const left = new Date(item.program.apply_closes_at).getTime() - now;
      return (
        phase !== "cancelled" &&
        left > 0 &&
        left <= CLOSING_WITHIN_DAYS * DAY_MS
      );
    }
  }
}

const ts = (v: string | null | undefined) =>
  v ? new Date(v).getTime() : Number.NaN;

/** 마감이 가까운 순 (이미 마감된 것은 뒤로) */
function byDeadline(now: number) {
  return (a: ProgramCardData, b: ProgramCardData) => {
    const ca = ts(a.program.apply_closes_at);
    const cb = ts(b.program.apply_closes_at);
    const pa = ca <= now ? 1 : 0;
    const pb = cb <= now ? 1 : 0;
    if (pa !== pb) return pa - pb;
    return pa === 1 ? cb - ca : ca - cb;
  };
}

function byNewest(a: ProgramCardData, b: ProgramCardData): number {
  return (ts(b.program.created_at) || 0) - (ts(a.program.created_at) || 0);
}

/**
 * 추천순: recommendations.rank 오름차순(추천 대상이 아니면 뒤로).
 * 같으면 설계서 규칙대로 마감이 가까운 순, 그다음 등록이 최근인 순.
 */
function byRecommendation(now: number) {
  const deadline = byDeadline(now);
  return (a: ProgramCardData, b: ProgramCardData) => {
    const ra = a.recommendation?.rank ?? Number.POSITIVE_INFINITY;
    const rb = b.recommendation?.rank ?? Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra < rb ? -1 : 1;
    return deadline(a, b) || byNewest(a, b);
  };
}

export function filterAndSortPrograms(
  items: ProgramCardData[],
  filters: ProgramFilters,
  now: number,
): ProgramCardData[] {
  const filtered = items.filter(
    (i) =>
      (filters.type == null || i.program.type === filters.type) &&
      (filters.job == null || i.program.job_tags.includes(filters.job)) &&
      matchesDeadline(i, filters.deadline, now),
  );
  const cmp =
    filters.sort === "deadline"
      ? (a: ProgramCardData, b: ProgramCardData) =>
          byDeadline(now)(a, b) || byNewest(a, b)
      : filters.sort === "newest"
        ? (a: ProgramCardData, b: ProgramCardData) =>
            byNewest(a, b) || byDeadline(now)(a, b)
        : byRecommendation(now);
  return [...filtered].sort(cmp);
}

/**
 * "여유" 프로그램 띄우기 (설계서: 경쟁률이 보이면 인기 프로그램으로 몰리므로 여유 프로그램을 함께 보여 분산).
 * 여유 배지가 있고, 아직 신청하지 않았고, 자격이 되고, 마감 전인 것을 추천순으로 최대 max개.
 */
export function pickRelaxedPrograms(
  items: ProgramCardData[],
  badges: Map<string, CompetitionBadge[]>,
  now: number,
  max = 3,
): ProgramCardData[] {
  return items
    .filter((i) => {
      const phase = programPhase(i.program, now);
      return (
        (badges.get(i.program.id) ?? []).includes("여유") &&
        i.application == null &&
        i.ineligibleReasons.length === 0 &&
        (phase === "open" || phase === "wishing" || phase === "before_wish")
      );
    })
    .sort(byRecommendation(now))
    .slice(0, max);
}

/** 거르기 → 주소 검색어 (기본값은 빼서 짧게) */
export function filtersToSearch(f: ProgramFilters): string {
  const sp = new URLSearchParams();
  if (f.type) sp.set("type", f.type);
  if (f.job) sp.set("job", f.job);
  if (f.deadline !== DEFAULT_FILTERS.deadline) sp.set("deadline", f.deadline);
  if (f.sort !== DEFAULT_FILTERS.sort) sp.set("sort", f.sort);
  const s = sp.toString();
  return s ? `?${s}` : "";
}
