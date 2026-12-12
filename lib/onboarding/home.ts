/**
 * 졸업생 홈 화면 계산 (순수 함수). 설계서 "화면 설계 > 홈", 온보딩 6·7단계, 와이어프레임 설명:
 * 홈은 체크인, 다가오는 오픈, 내 신청, 추천 순서로 오늘 할 일을 보여 준다.
 */

export type HomeRecommendationRow = {
  item_type: string;
  item_id: string;
  home_rank: number | null;
  reason: string | null;
  reason_source: string | null;
  dismissed_at: string | null;
};

/** 홈 추천 3개: home_rank가 있고 "관심 없음"이 아닌 것을 순서대로 */
export function pickHomeRecommendations<T extends HomeRecommendationRow>(
  rows: readonly T[],
  limit = 3,
): T[] {
  return rows
    .filter((r) => r.home_rank !== null && r.dismissed_at === null)
    .sort((a, b) => (a.home_rank ?? 0) - (b.home_rank ?? 0))
    .slice(0, limit);
}

export function isAiReason(
  row: Pick<HomeRecommendationRow, "reason_source">,
): boolean {
  return row.reason_source === "ai";
}

export type WishProgramRow = {
  id: string;
  title: string;
  apply_opens_at: string;
  apply_closes_at: string;
  status: string | null;
};

/** 다가오는 신청 오픈: 관심 담은 프로그램 중 아직 열리지 않은 것을 오픈이 가까운 순으로 (운영 취소 제외) */
export function upcomingOpenings<T extends WishProgramRow>(
  rows: readonly T[],
  now: Date,
  limit = 3,
): T[] {
  const t = now.getTime();
  return rows
    .filter((p) => p.status !== "cancelled" && Date.parse(p.apply_opens_at) > t)
    .sort((a, b) => Date.parse(a.apply_opens_at) - Date.parse(b.apply_opens_at))
    .slice(0, limit);
}

export type ApplicationSummaryRow = {
  id: string;
  status: string;
  confirm_due_at: string | null;
  waitlist_no: number | null;
  program_title: string | null;
};

export type ApplicationSummary = {
  /** 확정이 필요한 선발 (마감이 가까운 순) */
  needsConfirm: ApplicationSummaryRow[];
  confirmed: number;
  waitlisted: number;
  submitted: number;
  /** 진행 중(위 네 상태) 건수 */
  active: number;
};

/** 내 신청 상태 요약. 끝난 신청(취소·포기·탈락·수료 등)은 세지 않는다 */
export function summarizeApplications(
  rows: readonly ApplicationSummaryRow[],
  now: Date,
): ApplicationSummary {
  const t = now.getTime();
  const needsConfirm = rows
    .filter(
      (r) =>
        r.status === "selected" &&
        (r.confirm_due_at === null || Date.parse(r.confirm_due_at) > t),
    )
    .sort(
      (a, b) =>
        Date.parse(a.confirm_due_at ?? "9999-12-31") -
        Date.parse(b.confirm_due_at ?? "9999-12-31"),
    );
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const confirmed = count("confirmed");
  const waitlisted = count("waitlisted");
  const submitted = count("submitted");
  return {
    needsConfirm,
    confirmed,
    waitlisted,
    submitted,
    active: needsConfirm.length + confirmed + waitlisted + submitted,
  };
}

/** 체크인할 때가 됐는지 (다음 체크인 날짜가 지났으면) */
export function isCheckinDue(nextCheckinAt: string | null, now: Date): boolean {
  return nextCheckinAt !== null && Date.parse(nextCheckinAt) <= now.getTime();
}

/**
 * 면접 중이면 모의면접(확장) 대신 상담 예약을 먼저 보여 준다.
 * 라이프사이클 상태가 면접 중이거나, 마지막 체크인 단계가 면접 진행 중·최종 결과 대기일 때.
 */
export function prioritizeInterviewCounseling(
  graduateStatus: string | null,
  latestStage: string | null,
): boolean {
  return (
    graduateStatus === "interviewing" ||
    latestStage === "interviewing" ||
    latestStage === "awaiting_result"
  );
}

// ───────────── 홈 화면 추가(PWA) 안내 1회 ─────────────

export const PWA_HINT_STORAGE_KEY = "itda.pwa-hint.v1";

/** 이미 앱으로 열었거나 한 번 보여 줬으면(닫았거나 설치했으면) 다시 보이지 않는다 */
export function shouldShowPwaHint(opts: {
  stored: string | null;
  standalone: boolean;
}): boolean {
  return !opts.standalone && opts.stored === null;
}

export type PwaPlatform = "prompt" | "ios" | "other";

/** 설치 안내 방식: 브라우저가 설치 창을 띄울 수 있으면 버튼, iOS Safari면 공유 메뉴 안내, 그 밖은 메뉴 안내 */
export function pwaPlatform(opts: {
  hasPrompt: boolean;
  userAgent: string;
}): PwaPlatform {
  if (opts.hasPrompt) return "prompt";
  if (/iphone|ipad|ipod/i.test(opts.userAgent)) return "ios";
  return "other";
}
