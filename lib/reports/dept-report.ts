/**
 * 학과 리포트·추천 요청·취업통계 대응 CSV 공용 도우미 (순수 함수, 확장 X5).
 * get_dept_report / employment_stats_rows(20261217003000_dept_reports.sql)가 돌려주는 모양을 다룬다.
 */
import { formatKstDateTime } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import type { CsvColumn } from "@/lib/security/export";
import { MASKED, type StatCell } from "@/lib/staff-ops/stats";

export type { StatCell };

export const GRADUATE_STATUSES = [
  "invited",
  "active",
  "resting",
  "interviewing",
  "lost_contact",
  "pending_employment",
  "employed",
  "closed",
] as const;

export type DeptReport = {
  dept: string;
  month: string;
  generated_at: string;
  summary: {
    graduates: StatCell;
    not_employed: StatCell;
    not_employed_prev: StatCell;
    /** 지난달 대비 변화(명). 두 값 중 하나라도 5명 미만이면 "<5" */
    not_employed_change: StatCell;
    checkin_responded: StatCell;
    checkin_rate: StatCell;
  };
  status_distribution: Partial<
    Record<(typeof GRADUATE_STATUSES)[number], StatCell>
  >;
  programs: {
    applied: StatCell;
    selected: StatCell;
    completed: StatCell;
    top: { program_id: string; title: string; applicants: StatCell }[];
  };
  employment: {
    confirmed: StatCell;
    retention_available: boolean;
    retention_6m: StatCell;
    retention_cohort: StatCell;
  };
  /** 관리자에게만 붙는다 */
  counseling?: {
    sessions: StatCell;
    counseled: StatCell;
    applied_within_30d: StatCell;
    apply_rate_30d: StatCell;
  };
};

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isMonth(v: unknown): v is string {
  return typeof v === "string" && MONTH.test(v);
}

/** "2026-11" → "2026년 11월" */
export function formatMonth(month: string): string {
  const m = MONTH.exec(month);
  return m ? `${m[1]}년 ${Number(m[2])}월` : month;
}

/**
 * 화면에서 볼 (학과, 달) 고르기. 요청 값이 목록에 있으면 그것, 아니면 첫 학과와 그 학과의 가장 최근 달.
 * months는 학과별 달 목록(최신 순)이다.
 */
export function pickReport(
  depts: readonly string[],
  monthsByDept: Readonly<Record<string, readonly string[]>>,
  wanted: { dept?: string; month?: string },
): { dept: string | null; month: string | null } {
  const dept =
    wanted.dept && depts.includes(wanted.dept)
      ? wanted.dept
      : (depts[0] ?? null);
  if (!dept) return { dept: null, month: null };
  const months = monthsByDept[dept] ?? [];
  const month =
    wanted.month && isMonth(wanted.month) ? wanted.month : (months[0] ?? null);
  return { dept, month };
}

/** 사람 수 칸: 숫자는 "12명", "<5"는 "5명 미만", 없으면 "-" */
export function cellText(v: StatCell | undefined): string {
  if (v === null || v === undefined) return t("staff.reports.dash");
  if (v === MASKED) return t("staff.reports.under5");
  return t("staff.reports.count", { n: v.toLocaleString("ko-KR") });
}

/** 건수 칸 (상담 건수 등) */
export function casesText(v: StatCell | undefined): string {
  if (v === null || v === undefined) return t("staff.reports.dash");
  if (v === MASKED) return t("staff.reports.under5");
  return t("staff.reports.cases", { n: v.toLocaleString("ko-KR") });
}

/** 비율 칸 (%) */
export function rateText(v: StatCell | undefined): string {
  if (v === null || v === undefined) return t("staff.reports.dash");
  if (v === MASKED) return t("staff.reports.under5");
  return t("staff.reports.rate", {
    n: v.toLocaleString("ko-KR", { maximumFractionDigits: 1 }),
  });
}

/** 지난달 대비 변화: "+3명", "-2명", "0명" */
export function changeText(v: StatCell | undefined): string {
  if (v === null || v === undefined) return t("staff.reports.dash");
  if (v === MASKED) return t("staff.reports.under5");
  return t("staff.reports.summary.changeValue", {
    sign: v > 0 ? "+" : "",
    value: v.toLocaleString("ko-KR"),
  });
}

/** "데이터, 분석 ,," → ["데이터", "분석"] (빈 값·중복 제거) */
export function splitList(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

// ─────────────── 추천 요청 ───────────────

export const RECOMMEND_STATUSES = ["pending", "approved", "rejected"] as const;
export type RecommendStatus = (typeof RECOMMEND_STATUSES)[number];

export type RecommendationRequest = {
  id: string;
  dept: string;
  company: string;
  title: string;
  tags: string[];
  region: string | null;
  deadline: string | null;
  source_url: string | null;
  note: string | null;
  status: RecommendStatus;
  review_reason: string | null;
  reviewed_at: string | null;
  job_posting_id: string | null;
  created_at: string;
};

/** submit_job_recommendation의 invalid_input DETAIL(칸 이름) → 문구 */
const RECOMMEND_FIELDS = [
  "company",
  "title",
  "source_url",
  "note",
  "region",
  "tags",
  "deadline",
] as const;

export function recommendFieldError(detail: unknown): string | null {
  if (typeof detail !== "string") return null;
  const field = RECOMMEND_FIELDS.find((f) => f === detail.trim());
  return field ? t(`staff.reports.recommend.errors.${field}`) : null;
}

// ─────────────── 취업통계 대응 CSV ───────────────

export type EmploymentStatRow = {
  student_no: string;
  company: string;
  job_title: string | null;
  start_date: string | null;
  verify_method: "proof" | "counselor";
  verified_at: string;
  end_date: string | null;
};

export const EMPLOYMENT_EXPORT_KIND = "employment_stats";

export function verifyMethodLabel(method: string): string {
  return method === "proof"
    ? t("staff.reports.employmentExport.methods.proof")
    : t("staff.reports.employmentExport.methods.counselor");
}

/** CSV 열: 학번, 회사, 직무, 입사일, 확인 방법, 확인 시각(KST), 퇴사일 */
export function employmentCsvColumns(): CsvColumn<EmploymentStatRow>[] {
  const c = "staff.reports.employmentExport.columns" as const;
  return [
    { label: t(`${c}.studentNo`), value: (r) => r.student_no },
    { label: t(`${c}.company`), value: (r) => r.company },
    { label: t(`${c}.jobTitle`), value: (r) => r.job_title },
    { label: t(`${c}.startDate`), value: (r) => r.start_date },
    {
      label: t(`${c}.verifyMethod`),
      value: (r) => verifyMethodLabel(r.verify_method),
    },
    {
      label: t(`${c}.verifiedAt`),
      value: (r) => (r.verified_at ? formatKstDateTime(r.verified_at) : null),
    },
    { label: t(`${c}.endDate`), value: (r) => r.end_date },
  ];
}
