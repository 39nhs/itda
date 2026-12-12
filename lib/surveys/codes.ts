/**
 * 프로그램 평가·사후관리 코드와 순수 함수 (서버·클라이언트 공용).
 * DB 값은 supabase/migrations/20261217002000_surveys_followups.sql의 check 제약과 같다.
 */

/** 종료 설문 "도움이 된 점" 선택지 (임의 값). 문구 키: graduate.surveys.choices.<code> */
export const SURVEY_CHOICES = [
  "job_understanding",
  "documents",
  "interview",
  "practical",
  "network",
  "confidence",
] as const;
export type SurveyChoice = (typeof SURVEY_CHOICES)[number];

export function isSurveyChoice(v: unknown): v is SurveyChoice {
  return (
    typeof v === "string" && (SURVEY_CHOICES as readonly string[]).includes(v)
  );
}

/** 한 줄 의견 최대 글자 수 (임의 값, DB check와 같음) */
export const SURVEY_COMMENT_MAX = 100;

/** 사후관리 "계속 다닐 생각" (설계서: 예/고민 중/아니오) */
export const FOLLOWUP_INTENTS = ["yes", "considering", "no"] as const;
export type FollowupIntent = (typeof FOLLOWUP_INTENTS)[number];

/** 3개월 "필요한 도움" (설계서: 이직 준비, 자격증, 없음) */
export const FOLLOWUP_HELP = ["job_change", "certificate", "none"] as const;
export type FollowupHelp = (typeof FOLLOWUP_HELP)[number];

/** 설계서 사후관리 시점 (settings followup.milestones 기본값) */
export const DEFAULT_MILESTONES = [1, 3, 6] as const;

/**
 * 시점마다 2문항 뒤에 붙는 문항.
 * 마지막 시점은 멘토 의향, 1보다 큰 첫 시점(3개월)은 필요한 도움. DB submit_followup과 같은 규칙이다.
 */
export function followupExtraQuestion(
  milestone: number,
  milestones: readonly number[] = DEFAULT_MILESTONES,
): "help" | "mentor" | null {
  if (milestones.length === 0) return null;
  const final = Math.max(...milestones);
  if (milestone === final) return "mentor";
  const later = milestones.filter((m) => m > 1);
  const helpAt = later.length > 0 ? Math.min(...later) : null;
  return milestone === helpAt ? "help" : null;
}

/** 위험 신호: 만족도가 기준 이하이거나 "아니오" (설계서: 만족도 2 이하 또는 "아니오") */
export function isFollowupRisk(
  satisfaction: number,
  intent: FollowupIntent,
  satisfactionMax = 2,
): boolean {
  return satisfaction <= satisfactionMax || intent === "no";
}

export type FollowupState =
  "upcoming" | "open" | "answered" | "missed" | "stopped";

/** my_followups의 state 계산과 같은 규칙 (화면 테스트용) */
export function followupState(
  row: {
    due_at: string;
    closes_at: string;
    answered_at: string | null;
    stopped?: boolean;
  },
  now: Date = new Date(),
): FollowupState {
  if (row.answered_at) return "answered";
  if (row.stopped) return "stopped";
  const t = now.getTime();
  if (t >= Date.parse(row.closes_at)) return "missed";
  if (t < Date.parse(row.due_at)) return "upcoming";
  return "open";
}
