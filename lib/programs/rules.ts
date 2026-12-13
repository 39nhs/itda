/**
 * 선발 점수 공개 규칙 (설계서 "선발 점수 (선발형)") 표를 화면에 보일 줄로 만든다.
 * 배점은 settings selection.weights에서 읽고, 읽지 못하면 lib/scoring/selection.ts의 기본값(설계서 숫자)을 쓴다.
 * 졸업생 화면이라 "미취업 기간" 대신 "졸업 후 기간"이라고 쓴다 (문구 가이드).
 */
import { koT, type T } from "@/lib/i18n";
import { SELECTION_DEFAULTS } from "@/lib/scoring/selection";
import type { SelectionWeights } from "./types";

export function selectionWeightsOrDefault(
  w: Partial<SelectionWeights> | null,
): SelectionWeights {
  const d = SELECTION_DEFAULTS;
  const fallback: SelectionWeights = {
    job_match_max: d.jobMatchMax,
    eligibility_max: d.eligibilityPoints,
    unemployed_period_max: d.unemployedMax,
    unemployed_period_step_months: d.unemployedStepMonths,
    unemployed_period_step_points: d.unemployedStepPoints,
    recent_engagement_max: d.checkinMax + d.counselingMax,
    recent_engagement_months: Math.round(d.engagementWindowDays / 30),
    recent_selective_penalty: d.recentParticipationPoints,
    recent_selective_months: Math.round(d.recentWindowDays / 30),
  };
  if (!w) return fallback;
  const pick = (k: keyof SelectionWeights) =>
    typeof w[k] === "number" ? (w[k] as number) : fallback[k];
  return {
    job_match_max: pick("job_match_max"),
    eligibility_max: pick("eligibility_max"),
    unemployed_period_max: pick("unemployed_period_max"),
    unemployed_period_step_months: pick("unemployed_period_step_months"),
    unemployed_period_step_points: pick("unemployed_period_step_points"),
    recent_engagement_max: pick("recent_engagement_max"),
    recent_engagement_months: pick("recent_engagement_months"),
    recent_selective_penalty: pick("recent_selective_penalty"),
    recent_selective_months: pick("recent_selective_months"),
  };
}

/** 공개 규칙 표의 줄: 항목과 배점 */
export function scoreRuleRows(
  w: SelectionWeights,
  t: T = koT,
): { label: string; points: string }[] {
  const P = "graduate.programs.detail.scoreRule";
  const max = (points: number) => t(`${P}.max`, { points });
  return [
    { label: t(`${P}.jobMatch`), points: max(w.job_match_max) },
    { label: t(`${P}.eligibility`), points: max(w.eligibility_max) },
    {
      label: t(`${P}.gradPeriod`, {
        step: w.unemployed_period_step_months,
        points: w.unemployed_period_step_points,
      }),
      points: max(w.unemployed_period_max),
    },
    {
      label: t(`${P}.engagement`, { months: w.recent_engagement_months }),
      points: max(w.recent_engagement_max),
    },
    {
      label: t(`${P}.recentParticipation`, {
        months: w.recent_selective_months,
      }),
      points: t(`${P}.points`, { points: w.recent_selective_penalty }),
    },
  ];
}
