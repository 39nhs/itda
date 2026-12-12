/**
 * 외부 지원사업 연계 (설계서 "외부 지원사업 연계", 확장 X8). 화면과 서버 액션이 함께 쓰는 순수 함수.
 *
 * - 시스템은 신청을 대신하지 않고 자가진단 결과와 공식 링크만 보여 준다.
 * - 자가진단 결과는 "가능성이 있어요"까지만 쓰고, 최종 자격은 해당 기관이 판단한다고 밝힌다.
 *   (답은 저장하지 않는다. 화면 안에서만 계산한다)
 * - 자격 요건·금액은 관리자가 policies.details에 데이터로 넣는다. 코드와 문서에는 적지 않는다.
 */

/** 안내 방식 (policies.guide_mode, 설계서 표 "안내 방식" 열) */
export const GUIDE_MODES = [
  "counselor_referral", // 상담사가 확인 후 고용센터 연결
  "recommend_badge", // 추천 카드에 "훈련비 지원 가능" 표시
  "resting_priority", // 체크인 "쉬는 중" 응답자에게 우선 안내
  "region_list", // 지역 필터로 목록 표시
] as const;
export type GuideMode = (typeof GUIDE_MODES)[number];

/** 지역 코드 (policies.regions). 체크인 희망 지역 코드에서 "무관"을 뺀 것 (임의). 빈 배열 = 전국 */
export const POLICY_REGIONS = ["daegu_gyeongbuk", "capital", "other"] as const;
export type PolicyRegion = (typeof POLICY_REGIONS)[number];

/** 자가진단 질문 최대 개수 (DB check와 같음, 임의 값) */
export const MAX_POLICY_QUESTIONS = 5;

export type PolicyQuestion = { text: string; expect: "yes" | "no" };

export type PolicyRow = {
  id: string;
  name: string;
  agency: string;
  questions: PolicyQuestion[];
  guide_mode: GuideMode;
  regions: PolicyRegion[];
  details: string | null;
  last_checked_at: string; // YYYY-MM-DD (한국 날짜)
  official_url: string;
  active: boolean;
  review_notified_at?: string | null;
  updated_at?: string;
};

export function isGuideMode(v: unknown): v is GuideMode {
  return (
    typeof v === "string" && (GUIDE_MODES as readonly string[]).includes(v)
  );
}

export function isPolicyRegion(v: unknown): v is PolicyRegion {
  return (
    typeof v === "string" && (POLICY_REGIONS as readonly string[]).includes(v)
  );
}

// ─────────────── 자가진단 ───────────────

export type Answer = "yes" | "no" | "unsure";

/**
 * likely   : 모든 질문에 답했고 모두 조건과 맞음 → "가능성이 있어요"
 * mismatch : 하나라도 조건과 다르게 답함 → "지금 답으로는 맞지 않을 수 있어요"
 * unclear  : 다른 답은 없지만 "잘 모르겠어요"나 빈 답이 있음 → "더 확인해 보면 좋아요"
 * 질문이 없는 제도는 unclear (판단할 근거가 없으므로 기관 안내를 보게 한다)
 */
export type Diagnosis = "likely" | "unclear" | "mismatch";

export function diagnose(
  questions: readonly PolicyQuestion[],
  answers: readonly (Answer | null | undefined)[],
): Diagnosis {
  if (questions.length === 0) return "unclear";
  let open = false;
  for (let i = 0; i < questions.length; i += 1) {
    const a = answers[i];
    if (a === "yes" || a === "no") {
      if (a !== questions[i].expect) return "mismatch";
    } else {
      open = true;
    }
  }
  return open ? "unclear" : "likely";
}

// ─────────────── 목록 ───────────────

/** 지역 필터. region이 null이면 전체. 전국(빈 배열) 제도는 언제나 보인다. */
export function filterByRegion<T extends Pick<PolicyRow, "regions">>(
  policies: readonly T[],
  region: PolicyRegion | null,
): T[] {
  if (!region) return [...policies];
  return policies.filter(
    (p) => p.regions.length === 0 || p.regions.includes(region),
  );
}

/**
 * 화면 순서: 최근 체크인이 "쉬는 중"이면 resting_priority 제도를 맨 앞에 (설계서 "체크인 '쉬는 중' 응답자에게 우선 안내").
 * 나머지는 이름순. 원래 배열은 바꾸지 않는다.
 */
export function orderPolicies<T extends Pick<PolicyRow, "guide_mode" | "name">>(
  policies: readonly T[],
  opts: { resting: boolean },
): T[] {
  const rank = (p: T) =>
    opts.resting && p.guide_mode === "resting_priority" ? 0 : 1;
  return [...policies].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "ko"),
  );
}

/** 이 졸업생에게 우선 안내할 제도인가 */
export function isPriorityFor(
  p: Pick<PolicyRow, "guide_mode">,
  opts: { resting: boolean },
): boolean {
  return opts.resting && p.guide_mode === "resting_priority";
}

/** 졸업생 기본 지역: 최근 체크인 희망 지역 (무관·없음이면 전체) */
export function defaultRegion(
  desired: string | null | undefined,
): PolicyRegion | null {
  return isPolicyRegion(desired) ? desired : null;
}

// ─────────────── 날짜 ───────────────

const DAY_MS = 86_400_000;

/** 한국 날짜 "YYYY-MM-DD" (now 기준) */
export function kstToday(now: Date): string {
  return new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

/** 마지막 확인 날짜부터 오늘(한국 날짜)까지 지난 날 수 */
export function daysSinceChecked(lastChecked: string, now: Date): number {
  const a = Date.parse(`${lastChecked}T00:00:00Z`);
  const b = Date.parse(`${kstToday(now)}T00:00:00Z`);
  if (Number.isNaN(a)) return Number.POSITIVE_INFINITY;
  return Math.round((b - a) / DAY_MS);
}

/** 마지막 확인 뒤 reviewDays(설정 policies.review_days, 기본 90일)가 지났나 */
export function isReviewDue(
  lastChecked: string,
  now: Date,
  reviewDays: number,
): boolean {
  return daysSinceChecked(lastChecked, now) >= reviewDays;
}

// ─────────────── 추천 카드 표시 ───────────────

/**
 * 추천 카드에 "훈련비 지원 가능"을 붙일지 (설계서: 국민내일배움카드 → 추천 카드 표시).
 * 켜진 recommend_badge 제도가 있고, 추천 항목이 교육(training) 프로그램일 때 (임의 규칙: 직업훈련 프로그램을 골라 추천받은 것을
 * "직업훈련 희망"으로 본다). 지역이 정해진 제도는 졸업생 지역과 맞아야 한다.
 */
export function showsTrainingBadge(
  item: { itemType: string; kind: string },
  policies: readonly Pick<PolicyRow, "guide_mode" | "regions" | "active">[],
  region: PolicyRegion | null,
): boolean {
  if (item.itemType !== "program" || item.kind !== "training") return false;
  return policies.some(
    (p) =>
      p.active &&
      p.guide_mode === "recommend_badge" &&
      (p.regions.length === 0 ||
        (region !== null && p.regions.includes(region))),
  );
}
