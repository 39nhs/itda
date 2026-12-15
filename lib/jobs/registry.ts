/**
 * 예약 작업 목록 (계획서 "데이터·예약 작업 파이프라인" 표 11개 + extend_counselor_slots + purge_expired_invites).
 * DB 함수 public.job_kind와 같은 분류다. 바꾸면 두 곳을 같이 고친다.
 *
 * - sql: DB 안에서 끝난다. 서버는 RPC run_job 하나만 부른다 (pg_cron도 같은 함수를 부른다).
 * - server: 메일·AI가 필요해 서버(app/api/cron/[job])가 처리한다.
 */
export const JOBS = {
  expire_confirmations: "sql",
  send_due_notifications: "server",
  recompute_risk: "sql",
  refresh_recommendations: "server",
  send_checkin_reminders: "server",
  weekly_digest: "server",
  purge_expired_data: "sql",
  send_invites: "server",
  update_lifecycle: "sql",
  crisis_followup_check: "sql",
  monthly_report: "server",
  // 표에 없음: E13 상담 슬롯 반복 일정의 2주 창을 매일 앞으로 민다 (이름·시각은 임의)
  extend_counselor_slots: "sql",
  // 확장 X3 재학생 연계: 진로 확인 요청·학위수여일 계정 전환·환영 메일 (이름·시각 임의)
  students_lifecycle: "sql",
  // 확장 X8 외부 지원사업: 마지막 확인 90일 경과 → 관리자 갱신 알림 (이름·시각 임의)
  policies_review_check: "sql",
  // X14 데이터 정리: 만료된 초대 링크 정리 (purge_expired_data 옆, 매월 1일. 이름·시각은 임의)
  purge_expired_invites: "sql",
  // 확장 B~D (이름·시각은 각 확장의 임의 값, 등록은 20261218009000)
  study_groups_dormancy: "sql",
  partner_result_overdue_check: "sql",
  partner_lock_inactive: "sql",
  mentoring_expire: "sql",
  review_deadline_check: "sql",
  collect_work24_postings: "server",
  sync_academic_roster: "server",
  // 탈퇴·파기 뒤 남은 로그인 계정과 보관 기간이 끝난 파일 정리 (20261219004000, 시각은 임의)
  finish_erasures: "server",
} as const;

export type JobName = keyof typeof JOBS;
export type JobKind = (typeof JOBS)[JobName];

export const JOB_NAMES = Object.keys(JOBS) as JobName[];

export function isJobName(value: unknown): value is JobName {
  return typeof value === "string" && Object.hasOwn(JOBS, value);
}

export function jobKind(name: JobName): JobKind {
  return JOBS[name];
}
