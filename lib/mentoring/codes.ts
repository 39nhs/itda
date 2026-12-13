/**
 * 확장 X12 동문 멘토링 코드 목록 (supabase/migrations/20261218004000_ext_mentoring.sql의 check 제약과 같다).
 * 화면 라벨은 messages/ko/ext-mentoring.json (graduate.mentoring.* / staff.mentoring.*).
 */

/** 가능한 주제 (설계서: 직무 소개·서류·면접·이직) */
export const MENTOR_TOPICS = [
  "job_intro",
  "documents",
  "interview",
  "job_change",
] as const;
export type MentorTopic = (typeof MENTOR_TOPICS)[number];

/** 업종 (임의 목록: 설계서에 "업종"만 있고 분류가 없다) */
export const MENTOR_INDUSTRIES = [
  "manufacturing",
  "it",
  "finance",
  "public",
  "education",
  "healthcare",
  "media",
  "service",
  "construction",
  "other",
] as const;
export type MentorIndustry = (typeof MENTOR_INDUSTRIES)[number];

/** 근무 지역 (매칭 "같은 지역"용, 체크인 희망 지역 코드에서 "무관"을 뺀 것) */
export const MENTOR_REGIONS = ["daegu_gyeongbuk", "capital", "other"] as const;
export type MentorRegion = (typeof MENTOR_REGIONS)[number];

/** 멘토 상태 */
export const MENTOR_STATUSES = [
  "invited",
  "pending",
  "approved",
  "rejected",
  "suspended",
] as const;
export type MentorStatus = (typeof MENTOR_STATUSES)[number];

/** 신청의 지금 상태 (public.mentor_request_state) */
export const REQUEST_STATES = [
  "pending",
  "expired",
  "accepted",
  "choosing",
  "scheduled",
  "done",
  "declined",
  "cancelled",
  "stopped",
] as const;
export type RequestState = (typeof REQUEST_STATES)[number];

/** 신고 사유 (금지 사항: 영업·금전·개인 연락처 요구 + 불쾌한 말·행동, 기타) */
export const REPORT_REASONS = [
  "sales",
  "money",
  "contact",
  "harassment",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_SOURCES = ["conversation", "review"] as const;
export type ReportSource = (typeof REPORT_SOURCES)[number];

/** 진행 중으로 세는 상태 (멘티 동시 신청 한도) */
export const OPEN_STATES: readonly RequestState[] = [
  "pending",
  "accepted",
  "choosing",
  "scheduled",
];

/** 후기 별점 문항 수와 한 줄 길이 (설계서 "3문항 별점 + 한 줄", 길이는 임의) */
export const REVIEW_QUESTIONS = 3;
export const REVIEW_COMMENT_MAX = 100;
/** 신청 질문 수 (설계서 3개)와 질문 길이 (임의) */
export const REQUEST_QUESTIONS = 3;
export const QUESTION_MIN = 2;
export const QUESTION_MAX = 200;
export const INTRO_MAX = 200;
export const REPORT_DETAIL_MAX = 500;

export function oneOf<T extends string>(
  v: unknown,
  list: readonly T[],
): T | null {
  return typeof v === "string" && (list as readonly string[]).includes(v)
    ? (v as T)
    : null;
}
