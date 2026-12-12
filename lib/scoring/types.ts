/**
 * 점수 계산 입력 타입. 이름은 설계서 "데이터 모델" 표의 테이블·컬럼 이름을 따른다.
 * 값(선택지 문자열)은 설계서 표의 한국어 문구를 그대로 쓴다.
 * DB가 다른 코드값을 쓰게 되면 호출하는 쪽에서 이 값으로 바꿔 넘긴다.
 */

/** DB에서 문자열(ISO)로 오든 Date로 오든 받는다. */
export type DateLike = string | Date;

/** 체크인 1번 "지금 어떤 상태인가요?" 선택지 10개 (checkins.status) */
export const CHECKIN_STATUSES = [
  "구직 중",
  "취업 준비(시험·자격증)",
  "공무원·공기업 준비",
  "진학 준비",
  "창업·프리랜서",
  "군 복무 중",
  "해외 체류",
  "잠시 쉬는 중",
  "취업했어요",
  "취업했지만 이직 준비 중",
] as const;
export type CheckinStatus = (typeof CHECKIN_STATUSES)[number];

/** 체크인 3번 "지금 어느 단계인가요?" 선택지 5개 (checkins.stage) */
export const CHECKIN_STAGES = [
  "방향 탐색",
  "서류 준비",
  "지원 중",
  "면접 진행 중",
  "최종 결과 대기",
] as const;
export type CheckinStage = (typeof CHECKIN_STAGES)[number];

/** 체크인 4번 "어떤 도움이 필요하세요?" 선택지 (checkins.needs[]) */
export const CHECKIN_NEEDS = [
  "진로 상담",
  "서류 첨삭",
  "면접 연습",
  "직무 교육",
  "채용 정보",
  "인턴십·일경험",
  "생활·심리 지원",
  "아직 모르겠어요",
] as const;
export type CheckinNeed = (typeof CHECKIN_NEEDS)[number];

/** 체크인 2번 희망 지역 (checkins.desired_region) */
export const DESIRED_REGIONS = [
  "대구·경북",
  "수도권",
  "기타 지역",
  "무관",
] as const;
export type DesiredRegion = (typeof DESIRED_REGIONS)[number];

/** 체크인 2번 희망 고용형태 (checkins.desired_employment_type) */
export const EMPLOYMENT_TYPES = ["정규직", "계약직", "인턴", "무관"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

/** 졸업생 상태 라이프사이클 8개 (graduates.status) */
export const GRADUATE_STATUSES = [
  "초대됨",
  "활동 중",
  "휴식",
  "면접 중",
  "연락 끊김",
  "취업 확인 대기",
  "취업",
  "종결",
] as const;
export type GraduateStatus = (typeof GRADUATE_STATUSES)[number];

/** programs.type */
export const PROGRAM_TYPES = [
  "인턴십",
  "현장실습",
  "채용추천",
  "교육",
  "캠프",
] as const;
export type ProgramType = (typeof PROGRAM_TYPES)[number];

/** programs.selection_type */
export type SelectionType = "선착순" | "선발형" | "추천형";

/** programs.status (추가 컬럼). 운영 취소된 프로그램은 추천하지 않는다. */
export type ProgramStatus = "운영" | "신청 일시 중지" | "운영 취소";

/** applications.status */
export const APPLICATION_STATUSES = [
  "접수",
  "선발",
  "확정",
  "대기",
  "탈락",
  "취소",
  "포기",
  "운영 취소",
  "수료",
  "불참",
  "기업 사정 취소",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** 추천 점수에서 "유형"으로 다루는 단위: 프로그램 유형 5개 + 채용공고 */
export type ItemKind = ProgramType | "채용공고";

/** recommendations.item_type */
export type RecommendationItemType = "program" | "job_posting";

/**
 * programs.eligibility(json) 모양. 설계서에는 "졸업 연도·학과·전공(학위) 조건"만 있고
 * json 모양은 없어서 임의로 정했다. 비어 있는 키는 조건 없음.
 */
export interface Eligibility {
  /** 졸업 연도 목록 (예: [2025, 2026]) */
  grad_years?: number[];
  /** 졸업 후 N개월 이내 (예: 24 = "졸업 2년 이내만 가능") */
  grad_within_months?: number;
  /** 학과(전공) 목록 */
  depts?: string[];
  /** 학위 목록 (graduates.degree 값) */
  degrees?: string[];
  /** 체류 자격 목록 (graduates.residence_status 코드, lib/scoring/residence.ts). 확장: 외국인 유학생 */
  residence_statuses?: string[];
}

export interface Graduate {
  user_id: string;
  dept: string;
  degree: string;
  grad_date: DateLike;
  status: GraduateStatus;
  /** 체류 자격 코드. 없으면 내국인 (확장) */
  residence_status?: string | null;
}

export interface Checkin {
  status: CheckinStatus;
  desired_jobs: string[];
  desired_region: DesiredRegion | null;
  desired_employment_type: EmploymentType | null;
  stage: CheckinStage | null;
  needs: CheckinNeed[];
  mood: number | null;
  created_at: DateLike;
}

export interface Program {
  id: string;
  type: ProgramType;
  title: string;
  job_tags: string[];
  selection_type: SelectionType;
  capacity: number;
  apply_opens_at: DateLike;
  apply_closes_at: DateLike;
  starts_at: DateLike | null;
  ends_at: DateLike | null;
  eligibility: Eligibility | null;
  /**
   * 아래 세 컬럼은 데이터 모델 표의 programs에 없다. 추천 규칙(지역 일치, 고용형태 일치,
   * 최근 등록 순)에 필요해서 선택 입력으로 둔다. region "온라인"은 항상 지역 일치.
   */
  region?: string | null;
  employment_type?: EmploymentType | null;
  created_at?: DateLike | null;
  /** programs.status. 없으면 운영 중으로 본다. "운영 취소"는 추천에서 마감(closed)으로 뺀다. */
  status?: ProgramStatus | null;
}

export interface JobPosting {
  id: string;
  company: string;
  title: string;
  tags: string[];
  region: string | null;
  deadline: DateLike | null;
  /** 데이터 모델 표의 job_postings에 없는 선택 입력 */
  employment_type?: EmploymentType | null;
  created_at?: DateLike | null;
}

/** program_stats 뷰 */
export interface ProgramStats {
  program_id: string;
  wish_count: number;
  applied_count: number;
  confirmed_count: number;
  waitlist_count: number;
  capacity: number;
}

export interface Application {
  id: string;
  program_id: string;
  graduate_id: string;
  status: ApplicationStatus;
  applied_at: DateLike;
}

/** 신청 한 건과 그 프로그램의 일정·선발 방식 (applications ⨝ programs) */
export interface ApplicationWithProgram {
  program_id: string;
  status: ApplicationStatus;
  selection_type: SelectionType;
  starts_at: DateLike | null;
  ends_at: DateLike | null;
}

export interface Penalty {
  id: string;
  graduate_id: string;
  until: DateLike;
}
