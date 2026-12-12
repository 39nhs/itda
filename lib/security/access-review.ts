/**
 * 분기 권한 점검 (설계서 "보안 기능 > 정기 점검": 분기 1회 권한 점검, 그만둔 상담사 계정 비활성화).
 * DB staff_access_review(관리자·service role) 결과 모양과 읽기 도우미. 화면: /staff/system/access-review.
 * 분기 첫날 관리자 알림(access_review_due)은 DB access_review_notify + pg_cron(20261217007001).
 */
import { callRpc, type RpcClient } from "./rpc";

export type DeactivatedWithAccess = {
  user_id: string;
  name: string | null;
  email: string | null;
  role: "counselor" | "admin";
  assigned_graduates: number;
  operated_programs: number;
  default_departments: number;
  open_tasks: number;
  upcoming_sessions: number;
};

export type InactiveStaff = {
  user_id: string;
  name: string | null;
  email: string | null;
  role: "counselor" | "admin";
  last_sign_in_at: string | null;
  created_at: string;
  assigned_graduates: number;
};

export type AccessReview = {
  generated_at: string;
  inactive_days: number;
  deactivated_with_access: DeactivatedWithAccess[];
  inactive_staff: InactiveStaff[];
  active_staff_count: number;
  active_admin_count: number;
};

/** 관리자 세션으로 부른다(감사 로그 access_review_viewed). 관리자가 아니면 SecurityRpcError(forbidden) */
export function loadAccessReview(client: RpcClient): Promise<AccessReview> {
  return callRpc<AccessReview>(client, "staff_access_review");
}

/** 점검 항목 수 (알림·요약용) */
export function accessReviewFindings(r: AccessReview): number {
  return r.deactivated_with_access.length + r.inactive_staff.length;
}
