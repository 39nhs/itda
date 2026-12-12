import type {
  Checkin,
  CheckinStatus,
  DateLike,
  Eligibility,
  Graduate,
  GraduateStatus,
} from "./types";
import { residenceIneligible, residenceMessage } from "./residence";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * HOUR_MS;

export function toDate(v: DateLike): Date {
  return v instanceof Date ? v : new Date(v);
}

export function toTime(v: DateLike): number {
  return toDate(v).getTime();
}

interface YMD {
  y: number;
  m: number; // 1~12
  d: number;
}

/** 한국 시간 기준 달력 날짜. "YYYY-MM-DD" 문자열(DATE 컬럼)은 그대로 읽는다. */
export function kstDate(v: DateLike): YMD {
  if (typeof v === "string") {
    const only = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (only) return { y: +only[1], m: +only[2], d: +only[3] };
  }
  const k = new Date(toTime(v) + KST_OFFSET_MS);
  return { y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate() };
}

/**
 * from부터 to까지 지난 달 수(내림). 한국 시간 달력 기준.
 * SQL: extract(year from age(to_kst_date, from_date)) * 12 + extract(month from age(...))
 * to가 from보다 앞이면 음수가 나온다.
 */
export function monthsBetween(from: DateLike, to: DateLike): number {
  const a = kstDate(from);
  const b = kstDate(to);
  let months = (b.y - a.y) * 12 + (b.m - a.m);
  if (months > 0 && b.d < a.d) months -= 1;
  else if (months < 0 && b.d > a.d) months += 1;
  return months;
}

/** 취업으로 보는 라이프사이클 상태 (임의 규칙: "취업 확인 대기"는 아직 미취업으로 본다) */
export const EMPLOYED_GRADUATE_STATUSES: readonly GraduateStatus[] = [
  "취업",
  "종결",
];
/** 취업으로 보는 체크인 답 (임의 규칙: 창업·프리랜서는 기본값 "취업 외 활동"이라 미취업으로 본다) */
export const EMPLOYED_CHECKIN_STATUSES: readonly CheckinStatus[] = [
  "취업했어요",
  "취업했지만 이직 준비 중",
];

/** 미취업 여부. 위험도와 선발 점수가 같은 판정을 쓴다. */
export function isUnemployed(
  graduate: Pick<Graduate, "status">,
  latestCheckin: Pick<Checkin, "status"> | null,
): boolean {
  if (EMPLOYED_GRADUATE_STATUSES.includes(graduate.status)) return false;
  if (latestCheckin && EMPLOYED_CHECKIN_STATUSES.includes(latestCheckin.status))
    return false;
  return true;
}

export type EligibilityFailure =
  "grad_year" | "grad_within" | "dept" | "degree" | "residence";

export interface EligibilityResult {
  eligible: boolean;
  failures: EligibilityFailure[];
  /** 신청 버튼 옆에 보여줄 이유 (예: "졸업 2년 이내만 가능") */
  messages: string[];
}

function formatMonths(n: number): string {
  return n % 12 === 0 ? `${n / 12}년` : `${n}개월`;
}

/** programs.eligibility 판정. 추천 제외와 선발 점수 자격 항목이 같이 쓴다. */
export function checkEligibility(
  graduate: Pick<
    Graduate,
    "dept" | "degree" | "grad_date" | "residence_status"
  >,
  eligibility: Eligibility | null | undefined,
  now: DateLike,
): EligibilityResult {
  const failures: EligibilityFailure[] = [];
  const messages: string[] = [];
  const e = eligibility ?? {};
  if (e.grad_years && e.grad_years.length > 0) {
    if (!e.grad_years.includes(kstDate(graduate.grad_date).y)) {
      failures.push("grad_year");
      messages.push(`${e.grad_years.join("·")}년 졸업생만 가능`);
    }
  }
  if (e.grad_within_months != null) {
    // 졸업일 전(음수)은 통과. "이내"이므로 경계값 포함.
    if (monthsBetween(graduate.grad_date, now) > e.grad_within_months) {
      failures.push("grad_within");
      messages.push(`졸업 ${formatMonths(e.grad_within_months)} 이내만 가능`);
    }
  }
  if (e.depts && e.depts.length > 0 && !e.depts.includes(graduate.dept)) {
    failures.push("dept");
    messages.push(`${e.depts.join("·")} 학과만 가능`);
  }
  if (
    e.degrees &&
    e.degrees.length > 0 &&
    !e.degrees.includes(graduate.degree)
  ) {
    failures.push("degree");
    messages.push(`${e.degrees.join("·")} 학위만 가능`);
  }
  // 체류 자격 (확장, 외국인 유학생). 기록이 없으면 내국인으로 본다. SQL check_eligibility_full과 같은 판정·문구
  if (
    e.residence_statuses &&
    residenceIneligible(graduate.residence_status, e.residence_statuses)
  ) {
    failures.push("residence");
    messages.push(residenceMessage(e.residence_statuses));
  }
  return { eligible: failures.length === 0, failures, messages };
}

/**
 * 두 기간이 겹치는지. 닫힌 구간으로 보아 끝 시각과 다른 쪽 시작 시각이 같아도 겹친다(임의 규칙).
 * ends_at이 없으면 starts_at 한 시점으로 본다. starts_at이 없으면 판단하지 않는다(겹치지 않음).
 * SQL: tstzrange(a.starts_at, coalesce(a.ends_at, a.starts_at), '[]') && tstzrange(b..., '[]')
 */
export function periodsOverlap(
  a: { starts_at: DateLike | null; ends_at: DateLike | null },
  b: { starts_at: DateLike | null; ends_at: DateLike | null },
): boolean {
  if (!a.starts_at || !b.starts_at) return false;
  const as = toTime(a.starts_at);
  const ae = toTime(a.ends_at ?? a.starts_at);
  const bs = toTime(b.starts_at);
  const be = toTime(b.ends_at ?? b.starts_at);
  return as <= be && bs <= ae;
}
