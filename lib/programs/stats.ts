/**
 * program_stats 뷰 행 정리 (서버 읽기와 브라우저 실시간 갱신이 함께 쓴다).
 * PostgREST는 numeric을 숫자나 문자열로 줄 수 있어 숫자로 맞춘다.
 */
import type { ProgramStatsRow } from "./types";

export const STATS_COLUMNS =
  "program_id, wish_count, applied_count, confirmed_count, waitlist_count, capacity, ratio, expected_ratio, remaining, series_id, prev_program_id, prev_ratio, prev_cutoff_score, waitlist_remaining";

const num = (v: unknown): number | null =>
  v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v);
const str = (v: unknown): string | null => (v == null ? null : String(v));

export function toStats(r: Record<string, unknown>): ProgramStatsRow {
  return {
    program_id: String(r.program_id),
    wish_count: num(r.wish_count) ?? 0,
    applied_count: num(r.applied_count) ?? 0,
    confirmed_count: num(r.confirmed_count) ?? 0,
    waitlist_count: num(r.waitlist_count) ?? 0,
    capacity: num(r.capacity) ?? 0,
    ratio: num(r.ratio),
    expected_ratio: num(r.expected_ratio),
    remaining: num(r.remaining) ?? 0,
    series_id: str(r.series_id),
    prev_program_id: str(r.prev_program_id),
    prev_ratio: num(r.prev_ratio),
    prev_cutoff_score: num(r.prev_cutoff_score),
    waitlist_remaining: num(r.waitlist_remaining),
  };
}

/** 두 통계가 화면에 보이는 값까지 같은지 (같으면 다시 그리지 않는다) */
export function sameStats(
  a: ProgramStatsRow | undefined,
  b: ProgramStatsRow,
): boolean {
  if (!a) return false;
  return (Object.keys(b) as (keyof ProgramStatsRow)[]).every(
    (k) => a[k] === b[k],
  );
}
