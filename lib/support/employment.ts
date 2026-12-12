/**
 * 취업 소식 화면의 상태 고르기 (순수 함수).
 *
 * employments 행(본인 것, RLS)으로 화면에 무엇을 보여 줄지 정한다.
 * - employed: 상담사가 확인했고 퇴사일이 없는 직장이 있음 → 확인된 소식 + 퇴사 입력
 * - pending: 상담사 확인을 기다리는 소식이 있음 → 기다림 안내
 * - form: 그 밖 → 알리기 양식 (가장 최근 소식이 반려됐으면 상담사 메모를 함께)
 */
import { toDate } from "@/lib/datetime";

export type EmploymentRow = {
  id: string;
  company: string;
  job_title: string | null;
  start_date: string | null;
  verified_at: string | null;
  rejected_at: string | null;
  reject_reason: string | null;
  end_date: string | null;
  created_at: string;
};

export type EmploymentState =
  | { mode: "employed"; current: EmploymentRow; history: EmploymentRow[] }
  | { mode: "pending"; pending: EmploymentRow; history: EmploymentRow[] }
  | {
      mode: "form";
      lastRejected: EmploymentRow | null;
      history: EmploymentRow[];
    };

const created = (r: EmploymentRow) => toDate(r.created_at).getTime();
const started = (r: EmploymentRow) =>
  r.start_date ? toDate(r.start_date).getTime() : 0;

export function employmentState(
  rows: readonly EmploymentRow[],
): EmploymentState {
  const newest = [...rows].sort((a, b) => created(b) - created(a));
  const history = newest
    .filter((r) => r.end_date !== null)
    .sort((a, b) => started(b) - started(a));
  const current = newest
    .filter((r) => r.verified_at !== null && r.end_date === null)
    .sort((a, b) => started(b) - started(a))[0];
  if (current) return { mode: "employed", current, history };
  const pending = newest.find(
    (r) => r.verified_at === null && r.rejected_at === null,
  );
  if (pending) return { mode: "pending", pending, history };
  const latest = newest[0];
  return {
    mode: "form",
    lastRejected: latest && latest.rejected_at !== null ? latest : null,
    history,
  };
}

/** "2026-03-02" 같은 날짜 문자열인가 (<input type="date"> 값) */
export function isDateOnly(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
