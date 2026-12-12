/**
 * 졸업 유예생·수료생 (설계서 "예외 상황 > 졸업 유예생·수료생": "졸업 예정"으로 가입 허용, 졸업일 전까지 위험도 계산 제외, 확장).
 *
 * 졸업일(grad_date)이 한국 날짜로 아직 오지 않았으면 "졸업 예정"으로 보고 위험도 점수를 매기지 않는다.
 * 위기 신호만은 위기 대응 프로토콜에 따라 그대로 긴급으로 올린다(임의 규칙).
 * SQL: is_before_graduation, compute_risk·recompute_risk_at (20261217005000_ext_exceptions.sql)
 */
import { kstDate } from "./common";
import {
  computeRisk,
  type RiskConfig,
  type RiskInput,
  type RiskResult,
} from "./risk";
import type { DateLike } from "./types";

/** 졸업일이 아직 오지 않았는지 (졸업일 당일부터는 졸업생) */
export function isBeforeGraduation(
  gradDate: DateLike | null | undefined,
  now: DateLike,
): boolean {
  if (gradDate == null || gradDate === "") return false;
  const g = kstDate(gradDate);
  const n = kstDate(now);
  if ([g.y, g.m, g.d].some(Number.isNaN)) return false;
  return g.y * 10000 + g.m * 100 + g.d > n.y * 10000 + n.m * 100 + n.d;
}

/**
 * 졸업 예정자를 뺀 위험도. 졸업 예정이고 위기 신호가 없으면 null(대시보드에서 빠짐),
 * 위기 신호가 있으면 점수 0·긴급·위기 신호 태그만.
 */
export function computeRiskExceptPreGraduation(
  input: RiskInput,
  config: Partial<RiskConfig> = {},
): RiskResult | null {
  if (!isBeforeGraduation(input.graduate.grad_date, input.now))
    return computeRisk(input, config);
  if (!input.crisisOpen) return null;
  return {
    score: 0,
    level: "긴급",
    reasons: [{ code: "crisis_signal", label: "위기 신호", points: 0 }],
    paused: [],
  };
}
