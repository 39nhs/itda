/**
 * 통계 화면·보고서 내보내기 공용 도우미 (순수 함수).
 * stats_overview / export_report_rows(20261216005000_staff_ops_screens.sql)가 돌려주는 모양을 다룬다.
 */
import { kstDateKey, kstLocalToUtc } from "@/lib/datetime";

/** 사람 수·비율 칸: 숫자, 5명 미만으로 가린 "<5", 계산할 수 없으면 null */
export type StatCell = number | "<5" | null;

export const MASKED = "<5";

export type DeptStat = {
  dept: string;
  graduates: StatCell;
  not_employed: StatCell;
  checkin_responded: StatCell;
  checkin_rate: StatCell;
  checked_in: StatCell;
  counseling_converted: StatCell;
  counseling_rate: StatCell;
  employment_confirmed: StatCell;
};

export type ProgramStat = {
  program_id: string;
  title: string;
  type: string;
  selection_type: string;
  status: string;
  apply_opens_at: string;
  capacity: number;
  applied: number;
  ratio: number;
  confirmed: StatCell;
  completed: StatCell;
  no_show: StatCell;
  completion_rate: StatCell;
};

export type StatsKpis = {
  checkin_seconds_median: StatCell;
  checkin_seconds_n: number;
  checkin_completion_rate: StatCell;
  checkin_started: number;
  checkin_completed: number;
  overbooked_seats: number;
  urgent_response_rate: StatCell;
  urgent_total: number;
  urgent_contacted: number;
  confirm_rate: StatCell;
  selected_total: number;
  confirmed_total: number;
  recheckin_rate: StatCell;
  reminded_total: number;
  rechecked_total: number;
  employment_confirmed: number;
};

export type StatsOverview = {
  from: string;
  to: string;
  generated_at: string;
  departments: DeptStat[];
  programs: ProgramStat[];
  monthly_employment: { month: string; count: number }[];
  kpis: StatsKpis;
};

/** 사람 수 칸 표시: "<5"는 maskedLabel, null은 "–" */
export function formatCount(
  v: StatCell | undefined,
  maskedLabel: string,
): string {
  if (v === null || v === undefined) return "–";
  if (v === MASKED) return maskedLabel;
  return v.toLocaleString("ko-KR");
}

/** 비율(%) 칸 표시 */
export function formatRate(
  v: StatCell | undefined,
  maskedLabel: string,
): string {
  if (v === null || v === undefined) return "–";
  if (v === MASKED) return maskedLabel;
  return `${v.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`;
}

/** 경쟁률 "2.35 : 1" */
export function formatRatio(ratio: number): string {
  return `${ratio.toLocaleString("ko-KR", { maximumFractionDigits: 2 })} : 1`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** 한 번에 볼 수 있는 최대 기간(일). DB도 3년을 넘으면 거절한다. */
export const STATS_MAX_DAYS = 366 * 3;

export type StatsRange = {
  /** 화면 입력값 (한국 날짜, 끝 날짜 포함) */
  fromDate: string;
  toDate: string;
  /** DB 인자: [from, to) UTC ISO */
  fromIso: string;
  toIso: string;
  /** 입력이 틀려 기본값으로 바꿨는지 */
  corrected: boolean;
};

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 기본 기간: 이번 달을 포함한 최근 6개월(한국 날짜 기준, 오늘까지) */
export function defaultStatsRange(now: Date = new Date()): {
  fromDate: string;
  toDate: string;
} {
  const today = kstDateKey(now);
  const [y, m] = today.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1 - 5, 1));
  return { fromDate: start.toISOString().slice(0, 10), toDate: today };
}

/**
 * ?from=2026-07-01&to=2026-12-31 (한국 날짜, 끝 날짜 포함) → DB 인자.
 * 형식이 틀리거나 순서가 뒤집혔거나 너무 길면 기본 기간을 쓴다.
 */
export function resolveStatsRange(
  from: string | undefined,
  to: string | undefined,
  now: Date = new Date(),
): StatsRange {
  const fallback = defaultStatsRange(now);
  let fromDate = from && DATE.test(from) ? from : fallback.fromDate;
  let toDate = to && DATE.test(to) ? to : fallback.toDate;
  let corrected = Boolean((from && fromDate !== from) || (to && toDate !== to));
  const valid = (() => {
    try {
      const a = kstLocalToUtc(`${fromDate}T00:00`);
      const b = kstLocalToUtc(`${addDays(toDate, 1)}T00:00`);
      const days = (b.getTime() - a.getTime()) / 86_400_000;
      return days > 0 && days <= STATS_MAX_DAYS;
    } catch {
      return false;
    }
  })();
  if (!valid) {
    fromDate = fallback.fromDate;
    toDate = fallback.toDate;
    corrected = true;
  }
  return {
    fromDate,
    toDate,
    fromIso: kstLocalToUtc(`${fromDate}T00:00`).toISOString(),
    toIso: kstLocalToUtc(`${addDays(toDate, 1)}T00:00`).toISOString(),
    corrected,
  };
}

/** 월별 막대 길이(%)용: 가장 큰 값 대비 */
export function shareOfMax(value: number, values: readonly number[]): number {
  const max = Math.max(0, ...values);
  return max === 0 ? 0 : Math.round((value / max) * 100);
}
