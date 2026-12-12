/**
 * 신청(수강신청) 화면 판정 (순수 함수).
 * 서버(apply_to_program)가 최종 판정하고, 화면은 미리 알 수 있는 경우만 고르지 못하게 막고 이유를 보인다
 * (설계서 예외 상황 "자격 조건 미충족: 신청 버튼 비활성, 이유 표시", "신청 제한 기간 중: 선발형 버튼 비활성,
 * 제한 종료일 표시, 선착순은 허용", "대기 한도까지 차서 더 못 받음: 대기 마감, 다음 회차 알림 받기").
 */
import { formatKstShort } from "@/lib/datetime";
import { koT, type MessageKey, type MessageValues, type T } from "@/lib/i18n";
import { applicationStatusLabel } from "./labels";
import type { MyApplication, ProgramCardData } from "./types";
import { isWaitlistClosed, programPhase, type ProgramPhase } from "./view";

export type CandidateBlock =
  | "applied"
  | "ineligible"
  | "closed"
  | "cancelled"
  | "paused"
  | "waitlist_closed"
  | "penalized"
  | "approval_pending"
  | "registration_rejected";

export interface CandidateState {
  phase: ProgramPhase;
  /** 고를 수 있는지 (오픈 전이어도 미리 골라 둘 수 있다) */
  selectable: boolean;
  /** 지금 보낼 수 있는지 (고를 수 있고 신청 중) */
  sendable: boolean;
  block: CandidateBlock | null;
  message: { key: MessageKey; values?: MessageValues } | null;
}

export interface CandidateContext {
  now: number;
  /** 유효한 신청 제한의 종료 시각. 제한이 없으면 undefined, 종료일 없는 제한이면 null */
  penaltyUntil: string | null | undefined;
  /** graduates.approval_status */
  approvalStatus: string | null;
}

/** 다시 신청할 수 있는 신청인지 (스스로 취소, 늦은 취소 아님 — apply_to_program의 재신청 규칙) */
export function canReapply(
  app: Pick<MyApplication, "status" | "late_cancel"> | null,
): boolean {
  return app != null && app.status === "cancelled" && !app.late_cancel;
}

export function candidateState(
  card: ProgramCardData,
  ctx: CandidateContext,
  t: T = koT,
): CandidateState {
  const phase = programPhase(card.program, ctx.now);
  const selective = card.program.selection_type !== "first_come";
  const E = "graduate.programs.errors";
  const block = (
    b: CandidateBlock,
    key: MessageKey,
    values?: MessageValues,
  ): CandidateState => ({
    phase,
    selectable: false,
    sendable: false,
    block: b,
    message: { key, values },
  });

  if (card.application && !canReapply(card.application)) {
    return block("applied", "graduate.programs.apply.alreadyApplied", {
      status: applicationStatusLabel(card.application.status, t),
    });
  }
  if (phase === "cancelled") return block("cancelled", `${E}.programCancelled`);
  if (phase === "closed") return block("closed", `${E}.closed`);
  if (ctx.approvalStatus === "rejected")
    return block("registration_rejected", `${E}.registrationRejected`);
  if (card.ineligibleReasons.length > 0) {
    return block("ineligible", "graduate.programs.apply.notEligible", {
      reasons: card.ineligibleReasons.join(
        t("graduate.programs.eligibility.separator"),
      ),
    });
  }
  if (selective && ctx.penaltyUntil !== undefined) {
    return ctx.penaltyUntil
      ? block("penalized", `${E}.penalized`, {
          until: formatKstShort(ctx.penaltyUntil, t.locale),
        })
      : block("penalized", `${E}.penalizedNoDate`);
  }
  if (selective && ctx.approvalStatus === "pending")
    return block("approval_pending", `${E}.approvalPending`);
  if (phase === "open" && isWaitlistClosed(card.program, card.stats))
    return block("waitlist_closed", `${E}.waitlistFull`);
  if (phase === "paused") {
    // 일시 중지는 다시 열릴 수 있으므로 골라 둘 수는 있다
    return {
      phase,
      selectable: true,
      sendable: false,
      block: "paused",
      message: { key: `${E}.paused` },
    };
  }
  return {
    phase,
    selectable: true,
    sendable: phase === "open",
    block: null,
    message: null,
  };
}

/**
 * 카운트다운 대상: 고른 것 중 아직 열리지 않은 가장 이른 오픈. 고른 게 없으면 목록 전체에서 찾는다.
 * 없으면 null (모두 열려 있음).
 */
export function nextOpening(
  cards: ProgramCardData[],
  selected: ReadonlySet<string>,
  now: number,
): { programId: string; title: string; opensAt: string } | null {
  const pool = cards.filter((c) => selected.has(c.program.id));
  const candidates = (pool.length > 0 ? pool : cards).filter(
    (c) =>
      c.program.status !== "cancelled" &&
      new Date(c.program.apply_opens_at).getTime() > now,
  );
  if (candidates.length === 0) return null;
  const first = candidates.reduce((a, b) =>
    new Date(b.program.apply_opens_at).getTime() <
    new Date(a.program.apply_opens_at).getTime()
      ? b
      : a,
  );
  return {
    programId: first.program.id,
    title: first.program.title,
    opensAt: first.program.apply_opens_at,
  };
}

/** 처음 고를 것: 고를 수 있고 아직 신청하지 않은 담기 목록 전부 + 주소로 넘어온 프로그램 */
export function initialSelection(
  cards: ProgramCardData[],
  ctx: CandidateContext,
  preselectId: string | null,
  t: T = koT,
): Set<string> {
  const out = new Set<string>();
  for (const c of cards) {
    const s = candidateState(c, ctx, t);
    if (s.selectable && (c.wished || c.program.id === preselectId))
      out.add(c.program.id);
  }
  return out;
}

/** 신청 결과 문구 (설계서: 선착순은 "확정" 또는 "대기 n번", 선발형은 "접수 완료") */
export function resultMessage(
  status: string,
  waitlistNo: number | null,
  t: T = koT,
): { key: MessageKey; values?: MessageValues } {
  const P = "graduate.programs.apply.result";
  if (status === "confirmed") return { key: `${P}.confirmed` };
  if (status === "waitlisted")
    return { key: `${P}.waitlisted`, values: { n: waitlistNo ?? "-" } };
  if (status === "submitted") return { key: `${P}.submitted` };
  // 이미 있던 신청을 그대로 돌려받은 경우(멱등): 그 상태를 보여 준다
  return {
    key: "graduate.programs.apply.alreadyApplied",
    values: { status: applicationStatusLabel(status, t) },
  };
}
