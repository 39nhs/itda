/**
 * 졸업생 프로그램·신청 화면이 주고받는 데이터 모양 (서버·클라이언트 공용, 직렬화 가능한 값만).
 * 이름은 DB 컬럼 이름을 그대로 쓴다. 시각은 DB가 준 ISO 문자열 그대로 둔다(UTC).
 */
import type { Eligibility } from "@/lib/scoring/types";
import type { ScoreDetail } from "@/lib/scoring/selection";

/** programs 행 중 화면에 쓰는 열 */
export interface ProgramRow {
  id: string;
  type: string;
  title: string;
  org_name: string | null;
  job_tags: string[];
  selection_type: string;
  capacity: number;
  waitlist_limit: number | null;
  wish_opens_at: string | null;
  apply_opens_at: string;
  apply_closes_at: string;
  confirm_hours: number;
  cancel_deadline: string | null;
  starts_at: string | null;
  ends_at: string | null;
  eligibility: Eligibility | null;
  description: string | null;
  location: string | null;
  region: string | null;
  employment_type: string | null;
  status: string;
  created_at: string | null;
  series_id: string | null;
}

/** program_stats 뷰 한 행 (신청 엔진 마이그레이션에서 보강한 열 포함) */
export interface ProgramStatsRow {
  program_id: string;
  wish_count: number;
  applied_count: number;
  confirmed_count: number;
  waitlist_count: number;
  capacity: number;
  ratio: number | null;
  expected_ratio: number | null;
  remaining: number;
  series_id: string | null;
  prev_program_id: string | null;
  prev_ratio: number | null;
  prev_cutoff_score: number | null;
  /** 대기 한도까지 남은 자리. 한도가 없으면 null, 0이면 "대기 마감" */
  waitlist_remaining: number | null;
}

/** 본인 신청 한 건 (applications 행) */
export interface MyApplication {
  id: string;
  program_id: string;
  status: string;
  waitlist_no: number | null;
  applied_at: string;
  decided_at: string | null;
  confirm_due_at: string | null;
  confirmed_at: string | null;
  late_cancel: boolean;
  score: number | null;
  score_detail: ScoreDetail | null;
}

/** 본인 추천 한 건 (recommendations 행, item_type = program) */
export interface ProgramRecommendation {
  rank: number | null;
  score: number | null;
  reason: string | null;
  reason_source: "template" | "ai";
}

/** 자격 판정에 쓰는 본인 정보 (graduates 행) */
export interface GraduateProfile {
  dept: string | null;
  degree: string | null;
  grad_date: string | null;
  approval_status: string;
  /** 체류 자격 코드 (확장 X15). 없으면 내국인 */
  residence_status?: string | null;
}

/** 목록·상세·신청 화면 카드 하나 */
export interface ProgramCardData {
  program: ProgramRow;
  stats: ProgramStatsRow;
  wished: boolean;
  application: MyApplication | null;
  recommendation: ProgramRecommendation | null;
  /** 자격 미달 이유 문구 (비었으면 자격 충족 또는 알 수 없음) */
  ineligibleReasons: string[];
}

/** 신청 제한 (penalties 행) */
export interface PenaltyRow {
  id: string;
  reason: string;
  until: string | null;
  application_id: string | null;
  lifted_at: string | null;
  created_at: string;
}

/** 이의 신청 (appeals 행) */
export interface AppealRow {
  id: string;
  penalty_id: string | null;
  application_id: string | null;
  reason: string;
  file_url: string | null;
  status: "pending" | "accepted" | "rejected";
  answer_reason: string | null;
  answered_at: string | null;
  created_at: string;
}

/**
 * 졸업생 화면에 보여 줄 규칙 숫자 (settings). 읽지 못하면 null이고, 화면은 숫자 없는 문구를 쓴다.
 * 숫자를 코드에 박지 않는다 (CLAUDE.md).
 */
export interface PublicRules {
  wishlistLimit: number | null;
  selectiveLimit: number | null;
  cancelDeadlineDays: number | null;
  lateCancelLimit: number | null;
  /** 선발 점수 배점 (settings selection.weights). 없으면 null */
  selectionWeights: SelectionWeights | null;
}

export interface SelectionWeights {
  job_match_max: number;
  eligibility_max: number;
  unemployed_period_max: number;
  unemployed_period_step_months: number;
  unemployed_period_step_points: number;
  recent_engagement_max: number;
  recent_engagement_months: number;
  recent_selective_penalty: number;
  recent_selective_months: number;
}

/** RPC application_json 결과 */
export interface ApplicationResult {
  application_id: string;
  program_id: string;
  status: string;
  waitlist_no: number | null;
  applied_at: string;
  decided_at: string | null;
  confirm_due_at: string | null;
  confirmed_at: string | null;
  late_cancel: boolean;
}

/** cancel_application 결과 */
export interface CancelResult extends ApplicationResult {
  penalized: boolean;
  reapply_allowed: boolean;
}
