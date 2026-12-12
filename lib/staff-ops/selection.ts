/**
 * 선발 관리 화면의 신청자 명단 만들기 (순수 함수).
 * applications(점수) + selection_drafts(초안) + 프로필(이름·학과·희망 직무)을 합쳐 점수 순으로 정렬한다.
 */

export type ScoreDetail = {
  job_match?: number;
  eligibility?: number;
  unemployed_period?: number;
  engagement?: number;
  recent_participation?: number;
  total?: number;
  basis?: {
    matched_tags?: string[];
    eligible?: boolean;
    eligibility_messages?: string[];
    unemployed_months?: number;
    checkins_3m?: number;
    counseling_3m?: number;
  };
};

export const SCORE_PARTS = [
  "job_match",
  "eligibility",
  "unemployed_period",
  "engagement",
  "recent_participation",
] as const;
export type ScorePart = (typeof SCORE_PARTS)[number];

export type ApplicationRow = {
  id: string;
  graduate_id: string;
  status: string;
  applied_at: string;
  waitlist_no: number | null;
  score: number | string | null;
  score_detail: ScoreDetail | null;
  confirm_due_at: string | null;
  confirmed_at: string | null;
};

export type DraftRow = {
  application_id: string;
  status: "selected" | "waitlisted" | "rejected" | "pending";
  rank: number | null;
  waitlist_no: number | null;
  eligible: boolean;
  adjusted: boolean;
  adjust_reason: string | null;
};

export type ProfileRow = {
  graduate_id: string;
  name: string | null;
  dept: string | null;
  desired_jobs: string[] | null;
};

export type ApplicantRow = ApplicationRow & {
  scoreValue: number | null;
  name: string | null;
  dept: string | null;
  desiredJobs: string[];
  draft: DraftRow | null;
};

function scoreOf(a: ApplicationRow): number | null {
  if (a.score === null || a.score === undefined) return null;
  const n = typeof a.score === "number" ? a.score : Number(a.score);
  return Number.isFinite(n) ? n : null;
}

/** 진행 중이 아닌 신청(취소·운영 취소)은 명단 맨 뒤로 */
const INACTIVE = new Set(["cancelled", "op_cancelled"]);

export function buildApplicantRows(
  apps: readonly ApplicationRow[],
  drafts: readonly DraftRow[],
  profiles: readonly ProfileRow[],
): ApplicantRow[] {
  const draftBy = new Map(drafts.map((d) => [d.application_id, d]));
  const profileBy = new Map(profiles.map((p) => [p.graduate_id, p]));
  const rows = apps.map<ApplicantRow>((a) => {
    const p = profileBy.get(a.graduate_id);
    return {
      ...a,
      scoreValue: scoreOf(a),
      name: p?.name ?? null,
      dept: p?.dept ?? null,
      desiredJobs: p?.desired_jobs ?? [],
      draft: draftBy.get(a.id) ?? null,
    };
  });
  return rows.sort((x, y) => {
    const ix = INACTIVE.has(x.status) ? 1 : 0;
    const iy = INACTIVE.has(y.status) ? 1 : 0;
    if (ix !== iy) return ix - iy;
    const rx = x.draft?.rank ?? Number.POSITIVE_INFINITY;
    const ry = y.draft?.rank ?? Number.POSITIVE_INFINITY;
    if (rx !== ry) return rx - ry;
    const sx = x.scoreValue ?? Number.NEGATIVE_INFINITY;
    const sy = y.scoreValue ?? Number.NEGATIVE_INFINITY;
    if (sx !== sy) return sy - sx;
    if (x.applied_at !== y.applied_at)
      return x.applied_at < y.applied_at ? -1 : 1;
    return x.id < y.id ? -1 : 1;
  });
}

export type DraftCounts = Record<DraftRow["status"], number>;

export function countDrafts(drafts: readonly DraftRow[]): DraftCounts {
  const out: DraftCounts = {
    selected: 0,
    waitlisted: 0,
    rejected: 0,
    pending: 0,
  };
  for (const d of drafts) out[d.status] += 1;
  return out;
}

/** 출석·수료를 기록할 수 있는 신청 상태 (record_attendance: 확정자, 그리고 수료↔불참 정정) */
export function canRecordAttendance(status: string): boolean {
  return (
    status === "confirmed" || status === "completed" || status === "no_show"
  );
}

export type SelectionPhase = "first_come" | "not_run" | "drafted" | "published";

export function selectionPhase(
  selectionType: string,
  run: { published_at: string | null } | null,
): SelectionPhase {
  if (selectionType === "first_come") return "first_come";
  if (!run) return "not_run";
  return run.published_at ? "published" : "drafted";
}

/** 발표 전에 확인할 것: 정원 초과, 선발 0명 (publish_results가 거절하는 경우를 미리 알려 준다) */
export function publishWarnings(
  counts: DraftCounts,
  capacity: number,
  eligibleCount: number,
): ("over_capacity" | "no_selection" | "pending_left")[] {
  const out: ("over_capacity" | "no_selection" | "pending_left")[] = [];
  if (counts.selected > capacity) out.push("over_capacity");
  if (counts.selected === 0 && eligibleCount > 0) out.push("no_selection");
  if (counts.pending > 0) out.push("pending_left");
  return out;
}
