/**
 * 내 신청 현황 계산 (순수 함수): 상태별 묶음, 취소 가능·늦은 취소 판정, 일정 겹침 쌍, 신청 제한, 선발 점수 구성.
 * 판정 기준은 신청 엔진 RPC(cancel_application, choose_between, confirm_selection)와 같다.
 */
import type { MessageKey } from "@/lib/i18n";
import { DAY_MS, periodsOverlap } from "@/lib/scoring/common";
import type { ScoreDetail } from "@/lib/scoring/selection";
import type { MyApplication, PenaltyRow, ProgramRow } from "./types";

const ts = (v: string) => new Date(v).getTime();

export type ApplicationGroup =
  "action" | "confirmed" | "waiting" | "submitted" | "past";

/** 와이어프레임 "내 신청 현황 네 가지 상태" + 지난 신청 */
export function applicationGroup(status: string): ApplicationGroup {
  switch (status) {
    case "selected":
      return "action";
    case "confirmed":
      return "confirmed";
    case "waitlisted":
      return "waiting";
    case "submitted":
      return "submitted";
    default:
      return "past";
  }
}

export const GROUP_ORDER: ApplicationGroup[] = [
  "action",
  "confirmed",
  "waiting",
  "submitted",
  "past",
];

/** 자리를 가진 상태 (취소하면 늦은 취소가 될 수 있음) */
export function holdsSeat(status: string): boolean {
  return status === "selected" || status === "confirmed";
}

/** 본인이 취소할 수 있는지: 진행 중 상태이고 프로그램 시작 전 (cancel_application의 cancel_closed와 같은 기준) */
export function canCancel(
  app: Pick<MyApplication, "status">,
  program: Pick<ProgramRow, "starts_at">,
  now: number,
): boolean {
  if (
    !["submitted", "selected", "confirmed", "waitlisted"].includes(app.status)
  )
    return false;
  return !program.starts_at || now < ts(program.starts_at);
}

/** 자유 취소 마감 시각(ms): programs.cancel_deadline, 없으면 시작 N일 전(settings). 알 수 없으면 null */
export function cancelDeadline(
  program: Pick<ProgramRow, "cancel_deadline" | "starts_at">,
  cancelDeadlineDays: number | null,
): number | null {
  if (program.cancel_deadline) return ts(program.cancel_deadline);
  if (program.starts_at && cancelDeadlineDays != null)
    return ts(program.starts_at) - cancelDeadlineDays * DAY_MS;
  return null;
}

/**
 * 지금 취소하면 늦은 취소인지. 자리를 가진 신청만 해당. 마감을 알 수 없으면 null (화면은 경고 없이 일반 안내).
 */
export function isLateCancel(
  app: Pick<MyApplication, "status">,
  program: Pick<ProgramRow, "cancel_deadline" | "starts_at">,
  now: number,
  cancelDeadlineDays: number | null,
): boolean | null {
  if (!holdsSeat(app.status)) return false;
  const deadline = cancelDeadline(program, cancelDeadlineDays);
  if (deadline == null) return null;
  return now > deadline;
}

/** 확정 마감까지 남은 시간(ms). 마감이 없으면 null, 지났으면 0 */
export function confirmRemaining(
  app: Pick<MyApplication, "confirm_due_at">,
  now: number,
): number | null {
  if (!app.confirm_due_at) return null;
  return Math.max(0, ts(app.confirm_due_at) - now);
}

export interface WithProgram {
  application: MyApplication;
  program: ProgramRow;
}

export interface ConflictPair {
  /** 이미 확정한 신청 */
  confirmed: WithProgram;
  /** 겹치는 선발·대기 신청 */
  other: WithProgram;
}

/**
 * 일정이 겹쳐 하나를 골라야 하는 쌍 (설계서 "확정 후 일정이 겹치는 다른 프로그램에 선발",
 * "대기 승격 대상이 이미 다른 프로그램 확정"). 확정 신청과 진행 기간이 겹치는 선발·대기 신청.
 */
export function findScheduleConflicts(items: WithProgram[]): ConflictPair[] {
  const confirmed = items.filter((i) => i.application.status === "confirmed");
  const others = items.filter(
    (i) =>
      i.application.status === "selected" ||
      i.application.status === "waitlisted",
  );
  const out: ConflictPair[] = [];
  for (const o of others) {
    for (const c of confirmed) {
      if (
        c.program.id !== o.program.id &&
        periodsOverlap(c.program, o.program)
      ) {
        out.push({ confirmed: c, other: o });
      }
    }
  }
  return out;
}

/** 아직 유효한 신청 제한 (해제되지 않았고 종료일 전) */
export function activePenalties(
  penalties: PenaltyRow[],
  now: number,
): PenaltyRow[] {
  return penalties
    .filter((p) => !p.lifted_at && (!p.until || ts(p.until) > now))
    .sort(
      (a, b) =>
        (b.until ? ts(b.until) : Infinity) - (a.until ? ts(a.until) : Infinity),
    );
}

/**
 * 비슷한 프로그램 수 ("이번엔 선발되지 않았어요. 비슷한 프로그램 2개가 있어요"):
 * 같은 유형이거나 직무 태그가 하나라도 겹치고, 같은 회차 묶음이 아니고, 마감 전이며 아직 신청하지 않은 프로그램.
 */
export function similarPrograms(
  base: Pick<ProgramRow, "id" | "type" | "job_tags" | "series_id">,
  candidates: Pick<
    ProgramRow,
    "id" | "type" | "job_tags" | "series_id" | "status" | "apply_closes_at"
  >[],
  appliedProgramIds: Set<string>,
  now: number,
): string[] {
  const series = base.series_id ?? base.id;
  return candidates
    .filter(
      (c) =>
        c.id !== base.id &&
        (c.series_id ?? c.id) !== series &&
        c.status !== "cancelled" &&
        ts(c.apply_closes_at) > now &&
        !appliedProgramIds.has(c.id) &&
        (c.type === base.type ||
          c.job_tags.some((tag) => base.job_tags.includes(tag))),
    )
    .map((c) => c.id);
}

/** 선발 점수를 본인에게 보여 줄지: 선발형·추천형이고 결과가 나온 뒤 (발표 전 접수 상태에서는 숨김, 임의 규칙) */
export function showsScore(
  app: Pick<MyApplication, "status" | "score_detail">,
  program: Pick<ProgramRow, "selection_type">,
): boolean {
  if (program.selection_type === "first_come" || !app.score_detail)
    return false;
  return [
    "selected",
    "confirmed",
    "waitlisted",
    "rejected",
    "forfeited",
    "completed",
    "no_show",
  ].includes(app.status);
}

/** 선발 점수 항목별 구성 (applications.score_detail) */
export function scoreItems(
  detail: ScoreDetail,
): { key: MessageKey; points: number }[] {
  const P = "graduate.programs.applications.score";
  return [
    { key: `${P}.jobMatch`, points: detail.job_match },
    { key: `${P}.eligibility`, points: detail.eligibility },
    { key: `${P}.gradPeriod`, points: detail.unemployed_period },
    { key: `${P}.engagement`, points: detail.engagement },
    { key: `${P}.recentParticipation`, points: detail.recent_participation },
  ];
}

/** 신청 화면 등에서 쓰는 지금 진행 중인 선발형 신청 수 (동시 신청 한도 판정과 같은 상태) */
export function activeSelectiveCount(items: WithProgram[]): number {
  return items.filter(
    (i) =>
      i.program.selection_type !== "first_come" &&
      ["submitted", "selected", "confirmed", "waitlisted"].includes(
        i.application.status,
      ),
  ).length;
}
