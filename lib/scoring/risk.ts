/**
 * 위험도 규칙 (설계서 "위험도 규칙"). AI가 아니라 규칙으로 계산하고, 결과에 조건 태그를 붙인다.
 * DB 함수(recompute_risk 등)는 이 함수와 risk.test.ts 사례와 같은 결과를 내야 한다.
 */
import { DAY_MS, isUnemployed, monthsBetween, toTime } from "./common";
import type { Checkin, CheckinStatus, DateLike, Graduate } from "./types";

export type RiskLevel = "관심" | "주의" | "긴급";

export type RiskConditionCode =
  | "unemployed_6m"
  | "unemployed_12m"
  | "no_response_60d"
  | "low_mood"
  | "resting"
  | "no_counseling"
  | "crisis_signal";

/** 경과 기간 점수로 보고 군 복무·해외 체류 중 멈출 수 있는 항목 */
export type ElapsedItem = "unemployed" | "no_response";

export interface RiskConfig {
  /** 졸업 후 N개월 이상 미취업 */
  unemployedMonths: number;
  unemployedPoints: number;
  /** 졸업 후 N개월 이상 미취업이면 위 점수 대신 */
  longUnemployedMonths: number;
  longUnemployedPoints: number;
  /** 마지막 체크인 후 N일 이상 무응답 */
  noResponseDays: number;
  noResponsePoints: number;
  /** 마음 상태 N 이하 */
  lowMoodMax: number;
  lowMoodPoints: number;
  restingPoints: number;
  noCounselingPoints: number;
  /** 합계가 이 값 이상이면 주의 */
  cautionMin: number;
  /** 합계가 이 값 이상이면 긴급 (설계서 예외 상황: 관리자 설정값으로 조정) */
  urgentMin: number;
  /** 이 체크인 상태에서는 pausedItems 점수를 멈춘다 */
  pauseStatuses: CheckinStatus[];
  /**
   * 멈추는 "경과 기간 점수" 항목.
   * TODO: 설계서는 "경과 기간 점수"가 어떤 항목인지 밝히지 않는다. 일단 6개월 미취업 항목에만
   * 적용한다. 60일 무응답도 포함할지(리마인드가 90일 주기라 60일 무응답이 생김)는 진로취업지원팀에 확인.
   * TODO: 복무·체류를 마친 뒤 그 기간을 미취업 개월 수에서 뺄지도 정해지지 않았다. 지금은 해당
   * 상태인 동안만 0점이고, 끝나면 졸업일부터 다시 센다.
   */
  pausedItems: ElapsedItem[];
}

export const RISK_DEFAULTS: RiskConfig = {
  unemployedMonths: 6,
  unemployedPoints: 2,
  longUnemployedMonths: 12,
  longUnemployedPoints: 3,
  noResponseDays: 60,
  noResponsePoints: 2,
  lowMoodMax: 2,
  lowMoodPoints: 3,
  restingPoints: 2,
  noCounselingPoints: 1,
  cautionMin: 3,
  urgentMin: 6,
  pauseStatuses: ["군 복무 중", "해외 체류"],
  pausedItems: ["unemployed"],
};

/** 상담사 화면의 조건 태그 문구 */
export const RISK_CONDITION_LABELS: Record<RiskConditionCode, string> = {
  unemployed_6m: "6개월 이상 미취업",
  unemployed_12m: "12개월 이상 미취업",
  no_response_60d: "60일 이상 무응답",
  low_mood: "마음 상태 낮음",
  resting: "쉬는 중",
  no_counseling: "상담 이력 없음",
  crisis_signal: "위기 신호",
};

export interface RiskInput {
  graduate: Pick<Graduate, "grad_date" | "status"> & {
    consent_at?: DateLike | null;
  };
  /** 가장 최근 체크인 1건 (없으면 null) */
  /** 마음 상태 공유에 동의하지 않았으면 mood를 null로 넘긴다 (DB compute_risk_base와 같은 규칙) */
  latestCheckin: Pick<Checkin, "status" | "mood" | "created_at"> | null;
  /** 상담 이력으로 인정하는 counseling_sessions 수 (어떤 상태를 셀지는 호출하는 쪽이 정한다) */
  counselingCount: number;
  /**
   * 위기 대응 프로토콜: 마음 상태 1 또는 위기 표현 뒤 상담사가 아직 연락(위기 연락 할 일 완료)하지 않았으면 true.
   * 점수는 더하지 않고 등급만 긴급으로 올린다("대시보드 '긴급'"). 이유 태그 crisis_signal(0점)을 붙인다.
   */
  crisisOpen?: boolean;
  now: DateLike;
}

export interface RiskCondition {
  code: RiskConditionCode;
  label: string;
  points: number;
}

export interface RiskResult {
  score: number;
  level: RiskLevel;
  /** risk_scores.reasons에 그대로 저장한다 */
  reasons: RiskCondition[];
  /** 군 복무·해외 체류로 멈춘 항목 */
  paused: ElapsedItem[];
}

export function riskLevel(
  score: number,
  config: Partial<RiskConfig> = {},
): RiskLevel {
  const c = { ...RISK_DEFAULTS, ...config };
  if (score >= c.urgentMin) return "긴급";
  if (score >= c.cautionMin) return "주의";
  return "관심";
}

export function computeRisk(
  input: RiskInput,
  config: Partial<RiskConfig> = {},
): RiskResult {
  const c: RiskConfig = { ...RISK_DEFAULTS, ...config };
  const { graduate, latestCheckin, now } = input;
  const reasons: RiskCondition[] = [];
  const add = (code: RiskConditionCode, points: number) =>
    reasons.push({ code, label: RISK_CONDITION_LABELS[code], points });

  const pausedNow =
    latestCheckin != null && c.pauseStatuses.includes(latestCheckin.status);
  const paused: ElapsedItem[] = pausedNow ? [...c.pausedItems] : [];

  // 1. 졸업 후 6개월(12개월) 이상 미취업
  if (isUnemployed(graduate, latestCheckin) && !paused.includes("unemployed")) {
    const months = monthsBetween(graduate.grad_date, now);
    if (months >= c.longUnemployedMonths)
      add("unemployed_12m", c.longUnemployedPoints);
    else if (months >= c.unemployedMonths)
      add("unemployed_6m", c.unemployedPoints);
  }

  // 2. 마지막 체크인 후 60일 이상 무응답.
  // 체크인이 한 번도 없으면 가입 시각(consent_at)부터 센다. 둘 다 없으면(초대됨) 적용하지 않는다. (임의 규칙)
  const since = latestCheckin?.created_at ?? graduate.consent_at ?? null;
  if (since != null && !paused.includes("no_response")) {
    if (toTime(now) - toTime(since) >= c.noResponseDays * DAY_MS) {
      add("no_response_60d", c.noResponsePoints);
    }
  }

  // 3. 마음 상태 2 이하
  if (latestCheckin?.mood != null && latestCheckin.mood <= c.lowMoodMax) {
    add("low_mood", c.lowMoodPoints);
  }

  // 4. 구직 단계 "쉬는 중": 체크인 답 "잠시 쉬는 중" 또는 라이프사이클 상태 "휴식"
  if (latestCheckin?.status === "잠시 쉬는 중" || graduate.status === "휴식") {
    add("resting", c.restingPoints);
  }

  // 5. 상담 이력 없음
  if (input.counselingCount <= 0) add("no_counseling", c.noCounselingPoints);

  // 6. 위기 신호 (점수 없음, 등급만 긴급)
  if (input.crisisOpen) add("crisis_signal", 0);

  const score = reasons.reduce((s, r) => s + r.points, 0);
  const level = input.crisisOpen ? "긴급" : riskLevel(score, c);
  return { score, level, reasons, paused };
}
