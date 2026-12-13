/**
 * 멘토 활동 확인서 분기 (한국 시간 기준). DB public.mentor_activity_certificate와 같은 구간:
 * Q1 1~3월, Q2 4~6월, Q3 7~9월, Q4 10~12월.
 */
import { toKstParts } from "@/lib/datetime";

export type Quarter = { year: number; quarter: number };

export function quarterOf(date: Date): Quarter {
  const p = toKstParts(date);
  return { year: p.year, quarter: Math.floor((p.month - 1) / 3) + 1 };
}

/** 이번 분기부터 거꾸로 count개 */
export function recentQuarters(now: Date, count: number): Quarter[] {
  const out: Quarter[] = [];
  let { year, quarter } = quarterOf(now);
  for (let i = 0; i < count; i += 1) {
    out.push({ year, quarter });
    quarter -= 1;
    if (quarter === 0) {
      quarter = 4;
      year -= 1;
    }
  }
  return out;
}

/** ?y=2027&q=1 → 분기. 미래 분기·형식 오류는 null */
export function parseQuarterParams(
  y: string | undefined,
  q: string | undefined,
  now: Date,
): Quarter | null {
  if (!y || !q || !/^\d{4}$/.test(y) || !/^[1-4]$/.test(q)) return null;
  const want = { year: Number(y), quarter: Number(q) };
  const cur = quarterOf(now);
  if (want.year < 2020) return null;
  if (
    want.year > cur.year ||
    (want.year === cur.year && want.quarter > cur.quarter)
  )
    return null;
  return want;
}
