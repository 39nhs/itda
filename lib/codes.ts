/**
 * DB 영어 코드 ↔ 설계서 한국어 라벨 변환표.
 *
 * - DB(check 제약, RPC 인자·결과)는 영어 코드를 쓰고, 설계서 표와 lib/scoring 입력은 한국어 라벨을 쓴다.
 * - 코드 목록은 supabase/migrations의 check 제약 주석과 같다. SQL 쪽 라벨(public.code_label)은
 *   tests/db/checkin-*.test.ts가 이 파일과 같은지 확인한다.
 * - "(임의)" 표시가 붙은 표는 설계서에 이름이나 값이 없어 임의로 정했다.
 * - 졸업생 화면 문구는 messages/ko.json이 기준이다. 여기 라벨은 설계서 표의 이름이고, 화면에 그대로 쓸 때는
 *   문구 가이드(“미취업자”, “위험도” 같은 말 금지)를 다시 확인한다.
 */
import type {
  ApplicationStatus,
  ApplicationWithProgram,
  Checkin,
  CheckinNeed,
  CheckinStage,
  CheckinStatus,
  DateLike,
  DesiredRegion,
  Eligibility,
  EmploymentType,
  Graduate,
  GraduateStatus,
  ItemKind,
  JobPosting,
  Program,
  ProgramStats,
  ProgramStatus,
  ProgramType,
  SelectionType,
} from "./scoring/types";
import type { RiskLevel } from "./scoring/risk";

export interface CodeTable<C extends string, L extends string> {
  /** 코드 목록 (설계서 표 순서) */
  readonly codes: readonly C[];
  readonly labels: Readonly<Record<C, L>>;
  /** 선택지 렌더링용 [{ value: 코드, label: 라벨 }] */
  readonly options: readonly { value: C; label: L }[];
  isCode(v: unknown): v is C;
  /** 코드 → 라벨. 모르는 코드면 undefined */
  label(code: string): L | undefined;
  /** 라벨 → 코드. 모르는 라벨이면 undefined */
  code(label: string): C | undefined;
  /** 코드 → 라벨. 모르는 코드면 오류 */
  toLabel(code: string): L;
  /** 라벨 → 코드. 모르는 라벨이면 오류 */
  toCode(label: string): C;
}

function defineCodes<const T extends Record<string, string>>(
  name: string,
  labels: T,
): CodeTable<Extract<keyof T, string>, T[keyof T]> {
  type C = Extract<keyof T, string>;
  type L = T[keyof T];
  const codes = Object.keys(labels) as C[];
  const byLabel = new Map<string, C>();
  for (const c of codes) {
    if (byLabel.has(labels[c])) {
      throw new Error(`${name}: 라벨 중복 ${labels[c]}`);
    }
    byLabel.set(labels[c], c);
  }
  const isCode = (v: unknown): v is C =>
    typeof v === "string" && Object.prototype.hasOwnProperty.call(labels, v);
  return {
    codes,
    labels: labels as unknown as Record<C, L>,
    options: codes.map((c) => ({ value: c, label: labels[c] as L })),
    isCode,
    label: (code) => (isCode(code) ? (labels[code] as L) : undefined),
    code: (label) => byLabel.get(label),
    toLabel: (code) => {
      if (!isCode(code)) throw new Error(`${name}: 모르는 코드 ${code}`);
      return labels[code] as L;
    },
    toCode: (label) => {
      const c = byLabel.get(label);
      if (c === undefined) throw new Error(`${name}: 모르는 라벨 ${label}`);
      return c;
    },
  };
}

/** 코드 타입 꺼내기: type X = CodeOf<typeof TABLE> */
export type CodeOf<T> = T extends CodeTable<infer C, string> ? C : never;
/** 라벨 타입 꺼내기 */
export type LabelOf<T> = T extends CodeTable<string, infer L> ? L : never;

// ═════════════ 3분 체크인 문항 ═════════════

/** 체크인 1번 "지금 어떤 상태인가요?" 10개 (checkins.status) */
export const CHECKIN_STATUS = defineCodes("checkin_status", {
  job_seeking: "구직 중",
  exam_prep: "취업 준비(시험·자격증)",
  public_sector_prep: "공무원·공기업 준비",
  further_study: "진학 준비",
  startup_freelance: "창업·프리랜서",
  military: "군 복무 중",
  abroad: "해외 체류",
  resting: "잠시 쉬는 중",
  employed: "취업했어요",
  employed_job_changing: "취업했지만 이직 준비 중",
} as const satisfies Record<string, CheckinStatus>);
export type CheckinStatusCode = CodeOf<typeof CHECKIN_STATUS>;

/**
 * 체크인 2번 직무 대분류 12개 (checkins.desired_jobs[], programs.job_tags[], job_postings.tags[]).
 * (임의) 설계서에 "직무 대분류 12개"라는 개수만 있고 이름이 없어 임의로 정했다.
 * "기획·마케팅·영업"은 설계서 추천 이유 예시("희망하신 마케팅 직무")와 scoring 테스트에 맞춰 따로 뒀다.
 * 진로취업지원팀이 쓰는 분류가 정해지면 이 표와 public.code_label('job', ...)을 함께 바꾼다.
 */
export const JOB_CATEGORY = defineCodes("job_category", {
  office: "경영·사무",
  planning: "기획",
  marketing: "마케팅",
  sales: "영업",
  it: "IT·개발",
  design: "디자인",
  production: "생산·제조",
  research: "연구개발",
  education: "교육",
  healthcare: "보건·의료",
  media: "미디어·문화",
  public_service: "공공·복지",
} as const);
export type JobCategoryCode = CodeOf<typeof JOB_CATEGORY>;
/** 희망 직무 최대 개수 */
export const MAX_DESIRED_JOBS = 3;

/** 체크인 2번 희망 지역 (checkins.desired_region) */
export const DESIRED_REGION = defineCodes("desired_region", {
  daegu_gyeongbuk: "대구·경북",
  capital: "수도권",
  other: "기타 지역",
  any: "무관",
} as const satisfies Record<string, DesiredRegion>);
export type DesiredRegionCode = CodeOf<typeof DESIRED_REGION>;

/** 체크인 2번 희망 고용형태 (checkins.desired_employment_type) */
export const DESIRED_EMPLOYMENT_TYPE = defineCodes("desired_employment_type", {
  full_time: "정규직",
  contract: "계약직",
  intern: "인턴",
  any: "무관",
} as const satisfies Record<string, EmploymentType>);
export type DesiredEmploymentTypeCode = CodeOf<typeof DESIRED_EMPLOYMENT_TYPE>;

/** 체크인 3번 "지금 어느 단계인가요?" 5개 (checkins.stage) */
export const CHECKIN_STAGE = defineCodes("checkin_stage", {
  exploring: "방향 탐색",
  documents: "서류 준비",
  applying: "지원 중",
  interviewing: "면접 진행 중",
  awaiting_result: "최종 결과 대기",
} as const satisfies Record<string, CheckinStage>);
export type CheckinStageCode = CodeOf<typeof CHECKIN_STAGE>;

/** 체크인 4번 "어떤 도움이 필요하세요?" 8개 (checkins.needs[]) */
export const CHECKIN_NEED = defineCodes("checkin_need", {
  counseling: "진로 상담",
  document_review: "서류 첨삭",
  interview_practice: "면접 연습",
  job_training: "직무 교육",
  job_info: "채용 정보",
  internship: "인턴십·일경험",
  wellbeing: "생활·심리 지원",
  unsure: "아직 모르겠어요",
} as const satisfies Record<string, CheckinNeed>);
export type CheckinNeedCode = CodeOf<typeof CHECKIN_NEED>;

/** 체크인 5번 마음 상태 1~5. 양 끝만 설계서에 문구가 있다. */
export const MOOD_LABELS: Readonly<Record<1 | 5, string>> = {
  1: "많이 지쳤어요",
  5: "괜찮아요",
};
/** 자유 입력 최대 글자 수 */
export const MEMO_MAX_LENGTH = 200;

/** 체크인 0번(첫 회) 연락 선호 채널. 알림톡은 확장이라 뺐다. (graduates.contact_prefs.channel) */
export const CONTACT_CHANNEL_PREF = defineCodes("contact_channel_pref", {
  email: "메일",
  phone: "전화",
} as const);

/** (임의) 체크인 0번 연락 가능 시간대 (graduates.contact_prefs.available_time). 설계서에 선택지가 없다. */
export const CONTACT_TIME = defineCodes("contact_time", {
  morning: "오전 (9~12시)",
  afternoon: "오후 (12~18시)",
  evening: "저녁 (18~21시)",
  any: "무관",
} as const);

/** 온보딩 4단계 연락 빈도 (graduates.contact_prefs.frequency) */
export const CONTACT_FREQUENCY = defineCodes("contact_frequency", {
  monthly: "월 1회",
  biweekly: "격주",
  as_needed: "필요할 때만",
} as const);

// ═════════════ 졸업생·계정 ═════════════

/** 졸업생 상태 라이프사이클 8개 (graduates.status) */
export const GRADUATE_STATUS = defineCodes("graduate_status", {
  invited: "초대됨",
  active: "활동 중",
  resting: "휴식",
  interviewing: "면접 중",
  lost_contact: "연락 끊김",
  pending_employment: "취업 확인 대기",
  employed: "취업",
  closed: "종결",
} as const satisfies Record<string, GraduateStatus>);
export type GraduateStatusCode = CodeOf<typeof GRADUATE_STATUS>;

/** 상태를 바꾼 주체 (status_history.actor_type) */
export const STATUS_ACTOR = defineCodes("status_actor", {
  self: "본인",
  counselor: "상담사",
  system: "시스템",
} as const);

/** users.role */
export const USER_ROLE = defineCodes("user_role", {
  graduate: "졸업생",
  counselor: "상담사",
  admin: "관리자",
  professor: "학과 교수·조교", // 확장 X5
  partner: "기업 담당자", // 확장 X11
} as const);

/** graduates.degree, graduate_roster.degree */
export const DEGREE = defineCodes("degree", {
  bachelor: "학사",
  master: "석사",
  doctor: "박사",
} as const);

/** graduates.approval_status (명단에 없는 가입자의 "확인 대기") */
export const APPROVAL_STATUS = defineCodes("approval_status", {
  approved: "승인",
  pending: "확인 대기",
  rejected: "거절",
} as const);

// ═════════════ 위험도 ═════════════

/** risk_scores.level */
export const RISK_LEVEL = defineCodes("risk_level", {
  watch: "관심",
  caution: "주의",
  urgent: "긴급",
} as const satisfies Record<string, RiskLevel>);
export type RiskLevelCode = CodeOf<typeof RISK_LEVEL>;

// ═════════════ 프로그램·신청·추천 ═════════════

/** programs.type */
export const PROGRAM_TYPE = defineCodes("program_type", {
  internship: "인턴십",
  field_practice: "현장실습",
  job_referral: "채용추천",
  training: "교육",
  camp: "캠프",
} as const satisfies Record<string, ProgramType>);
export type ProgramTypeCode = CodeOf<typeof PROGRAM_TYPE>;

/** programs.selection_type */
export const SELECTION_TYPE = defineCodes("selection_type", {
  first_come: "선착순",
  selective: "선발형",
  referral: "추천형",
} as const satisfies Record<string, SelectionType>);
export type SelectionTypeCode = CodeOf<typeof SELECTION_TYPE>;

/** programs.status (추가 컬럼, 임의) */
export const PROGRAM_STATUS = defineCodes("program_status", {
  active: "운영",
  paused: "신청 일시 중지",
  cancelled: "운영 취소",
} as const satisfies Record<string, ProgramStatus>);

/** programs.region, job_postings.region: 희망 지역 코드 + 온라인 (무관은 없음) */
export const ITEM_REGION = defineCodes("item_region", {
  daegu_gyeongbuk: "대구·경북",
  capital: "수도권",
  other: "기타 지역",
  online: "온라인",
} as const);
export type ItemRegionCode = CodeOf<typeof ITEM_REGION>;

/** programs.employment_type (무관은 없음) */
export const ITEM_EMPLOYMENT_TYPE = defineCodes("item_employment_type", {
  full_time: "정규직",
  contract: "계약직",
  intern: "인턴",
} as const satisfies Record<string, EmploymentType>);

/** applications.status */
export const APPLICATION_STATUS = defineCodes("application_status", {
  submitted: "접수",
  selected: "선발",
  confirmed: "확정",
  waitlisted: "대기",
  rejected: "탈락",
  cancelled: "취소",
  forfeited: "포기",
  op_cancelled: "운영 취소",
  completed: "수료",
  no_show: "불참",
  company_cancelled: "기업 사정 취소", // 확장(X15): 제한·감점 없음
} as const satisfies Record<string, ApplicationStatus>);
export type ApplicationStatusCode = CodeOf<typeof APPLICATION_STATUS>;

/** appeals.status */
export const APPEAL_STATUS = defineCodes("appeal_status", {
  pending: "대기",
  accepted: "받아들임",
  rejected: "받아들이지 않음",
} as const);

/** recommendations.item_type */
export const RECOMMENDATION_ITEM_TYPE = defineCodes(
  "recommendation_item_type",
  {
    program: "프로그램",
    job_posting: "채용공고",
  } as const,
);

/**
 * 추천 점수의 "유형" (프로그램 유형 5개 + 채용공고). settings recommend.stage_kinds·need_kinds가 쓰는 코드.
 * 채용공고는 recommendations.item_type 값(job_posting)을 그대로 쓴다.
 */
export const ITEM_KIND = defineCodes("item_kind", {
  ...PROGRAM_TYPE.labels,
  job_posting: "채용공고",
} as const satisfies Record<string, ItemKind>);
export type ItemKindCode = CodeOf<typeof ITEM_KIND>;

// ═════════════ 상담·연락·할 일 ═════════════

/** counseling_sessions.channel, counselor_slots.channel */
export const COUNSELING_CHANNEL = defineCodes("counseling_channel", {
  in_person: "대면",
  phone: "전화",
  video: "화상",
} as const);

/** counseling_sessions.status */
export const COUNSELING_STATUS = defineCodes("counseling_status", {
  booked: "예약",
  completed: "완료",
  cancelled: "취소",
  late_cancelled: "늦은 취소",
  no_show: "노쇼",
} as const);

/** counseling_sessions.kind (상담 유형) */
export const COUNSELING_KIND = defineCodes("counseling_kind", {
  career: "진로 상담",
  documents: "서류 상담",
  mock_interview: "모의면접",
  wellbeing: "마음 상태 상담",
} as const);

/** contacts.channel */
export const CONTACT_CHANNEL = defineCodes("contact_channel", {
  email: "메일",
  phone: "전화",
  sms: "문자",
  in_person: "대면",
  video: "화상",
  other: "기타",
} as const);

/** contacts.result */
export const CONTACT_RESULT = defineCodes("contact_result", {
  reached: "통화",
  no_answer: "부재",
  replied: "회신",
  referred: "연계",
} as const);

/** counselor_tasks.kind */
export const TASK_KIND = defineCodes("task_kind", {
  next_contact: "다음 연락",
  employment_verify: "취업 확인",
  interview_result: "면접 결과",
  crisis_contact: "위기 연락",
  followup_risk: "사후관리 확인", // X4 (임의)
} as const);

/** crisis_signals.sources (임의) */
export const CRISIS_SOURCE = defineCodes("crisis_source", {
  mood: "마음 상태 1",
  keyword: "위기 표현",
} as const);

// ═════════════ 알림 ═════════════

/** notifications.channel, notification_prefs.channel */
export const NOTIFICATION_CHANNEL = defineCodes("notification_channel", {
  email: "메일",
  in_app: "앱 안 알림",
  alimtalk: "알림톡",
} as const);

/** notifications.status */
export const NOTIFICATION_STATUS = defineCodes("notification_status", {
  pending: "예약",
  sent: "발송",
  failed: "실패",
  skipped: "건너뜀",
} as const);

// ═════════════ lib/scoring 입력으로 바꾸기 ═════════════
// DB 행(영어 코드)을 lib/scoring 입력(한국어 라벨)으로 바꾼다. 모르는 상태 코드는 오류를 던지고,
// 직무 태그처럼 자유롭게 늘 수 있는 값은 모르는 코드를 그대로 넘긴다.

const jobLabel = (code: string) => JOB_CATEGORY.label(code) ?? code;

export interface GraduateRow {
  user_id: string;
  dept: string | null;
  /** graduates.degree 코드. eligibility.degrees도 같은 코드를 쓰므로 바꾸지 않는다. */
  degree: string | null;
  grad_date: DateLike | null;
  status: string;
  consent_at?: DateLike | null;
}

/**
 * graduates 행 → scoring Graduate.
 * 졸업일이 없으면 빈 문자열을 넘긴다: 날짜 계산이 NaN이 되어 미취업 기간 점수는 붙지 않고 졸업 조건은
 * 불통과가 된다. SQL(public.compute_risk, scoring_eligibility_failures)도 null을 같은 결과로 다룬다.
 */
export function toScoringGraduate(
  row: GraduateRow,
): Graduate & { consent_at: DateLike | null } {
  return {
    user_id: row.user_id,
    dept: row.dept ?? "",
    degree: row.degree ?? "",
    grad_date: row.grad_date ?? "",
    status: GRADUATE_STATUS.toLabel(row.status),
    consent_at: row.consent_at ?? null,
  };
}

export interface CheckinRow {
  status: string;
  desired_jobs: string[] | null;
  desired_region: string | null;
  desired_employment_type: string | null;
  stage: string | null;
  needs: string[] | null;
  mood: number | null;
  created_at: DateLike;
}

/** checkins 행 → scoring Checkin */
export function toScoringCheckin(row: CheckinRow): Checkin {
  return {
    status: CHECKIN_STATUS.toLabel(row.status),
    desired_jobs: (row.desired_jobs ?? []).map(jobLabel),
    desired_region:
      row.desired_region == null
        ? null
        : DESIRED_REGION.toLabel(row.desired_region),
    desired_employment_type:
      row.desired_employment_type == null
        ? null
        : DESIRED_EMPLOYMENT_TYPE.toLabel(row.desired_employment_type),
    stage: row.stage == null ? null : CHECKIN_STAGE.toLabel(row.stage),
    needs: (row.needs ?? []).map((n) => CHECKIN_NEED.toLabel(n)),
    mood: row.mood,
    created_at: row.created_at,
  };
}

export interface ProgramRow {
  id: string;
  type: string;
  title: string;
  job_tags: string[] | null;
  selection_type: string;
  capacity: number;
  apply_opens_at: DateLike;
  apply_closes_at: DateLike;
  starts_at: DateLike | null;
  ends_at: DateLike | null;
  eligibility: Eligibility | null;
  region?: string | null;
  employment_type?: string | null;
  status?: string | null;
  created_at?: DateLike | null;
}

/** programs 행 (+ program_stats 행) → scoring Program */
export function toScoringProgram(
  row: ProgramRow,
  stats?: ProgramStats | null,
): Program & { stats?: ProgramStats | null } {
  return {
    id: row.id,
    type: PROGRAM_TYPE.toLabel(row.type),
    title: row.title,
    job_tags: (row.job_tags ?? []).map(jobLabel),
    selection_type: SELECTION_TYPE.toLabel(row.selection_type),
    capacity: row.capacity,
    apply_opens_at: row.apply_opens_at,
    apply_closes_at: row.apply_closes_at,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    eligibility: row.eligibility,
    region: row.region == null ? null : ITEM_REGION.toLabel(row.region),
    employment_type:
      row.employment_type == null
        ? null
        : ITEM_EMPLOYMENT_TYPE.toLabel(row.employment_type),
    status: row.status == null ? null : PROGRAM_STATUS.toLabel(row.status),
    created_at: row.created_at ?? null,
    ...(stats !== undefined ? { stats } : {}),
  };
}

export interface JobPostingRow {
  id: string;
  company: string;
  title: string;
  tags: string[] | null;
  region: string | null;
  deadline: DateLike | null;
  created_at?: DateLike | null;
}

/** job_postings 행 → scoring JobPosting (DB에 고용형태 컬럼이 없어 비워 둔다) */
export function toScoringJobPosting(row: JobPostingRow): JobPosting {
  return {
    id: row.id,
    company: row.company,
    title: row.title,
    tags: (row.tags ?? []).map(jobLabel),
    region: row.region == null ? null : ITEM_REGION.toLabel(row.region),
    deadline: row.deadline,
    employment_type: null,
    created_at: row.created_at ?? null,
  };
}

export interface ApplicationWithProgramRow {
  program_id: string;
  status: string;
  selection_type: string;
  starts_at: DateLike | null;
  ends_at: DateLike | null;
}

/** applications ⨝ programs 행 → scoring ApplicationWithProgram */
export function toScoringApplication(
  row: ApplicationWithProgramRow,
): ApplicationWithProgram {
  return {
    program_id: row.program_id,
    status: APPLICATION_STATUS.toLabel(row.status),
    selection_type: SELECTION_TYPE.toLabel(row.selection_type),
    starts_at: row.starts_at,
    ends_at: row.ends_at,
  };
}

/** 추천 유형 코드(프로그램 유형 코드 또는 job_posting) → scoring ItemKind */
export function toScoringItemKind(code: string): ItemKind {
  return ITEM_KIND.toLabel(code);
}

/** scoring ItemKind → 추천 유형 코드 */
export function fromScoringItemKind(kind: ItemKind): ItemKindCode {
  return ITEM_KIND.toCode(kind);
}

/** scoring RiskLevel(관심·주의·긴급) → risk_scores.level 코드 */
export function fromScoringRiskLevel(level: RiskLevel): RiskLevelCode {
  return RISK_LEVEL.toCode(level);
}

/** risk_scores.level 코드 → scoring RiskLevel */
export function toScoringRiskLevel(code: string): RiskLevel {
  return RISK_LEVEL.toLabel(code);
}
