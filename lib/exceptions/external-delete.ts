/**
 * 사망 등 외부 요청에 의한 삭제 (설계서 "예외 상황 > 사망 등 외부 요청에 의한 삭제": 관리자가 처리, 사유와 처리자를 audit_logs에, 확장 X15).
 *
 * 순서 (탈퇴 lib/security/delete-account.ts와 같은 파기, 처리하는 사람만 관리자)
 *   1. 관리자 세션으로 admin_delete_graduate RPC: 진행 중 신청·상담 예약 취소, anonymize_graduates, 감사 로그(사유·처리자).
 *   2. service role로 로그인 계정을 soft delete 한다 (hard delete는 통계가 cascade로 사라져서 쓰지 않음).
 * 2가 실패해도 파기와 로그인 차단은 끝났고, 예약 작업 finish_erasures가 다시 한다.
 * 올린 파일은 보관 기간(settings retention.file_months, 3~6개월)이 끝나면 같은 작업이 지운다.
 */
import { deleteLoginNow, type ErasureBackend } from "@/lib/security/erasure";
import type { RpcClient } from "@/lib/security/rpc";
import { callRpc, SecurityRpcError } from "@/lib/security/rpc";

export const EXTERNAL_DELETE_REASON_CODES = [
  "deceased",
  "legal_request",
  "representative_request",
  "other",
] as const;
export type ExternalDeleteReasonCode =
  (typeof EXTERNAL_DELETE_REASON_CODES)[number];

export function isExternalDeleteReasonCode(
  v: unknown,
): v is ExternalDeleteReasonCode {
  return (
    typeof v === "string" &&
    (EXTERNAL_DELETE_REASON_CODES as readonly string[]).includes(v)
  );
}

export type ExternalDeleteDeps = Pick<ErasureBackend, "deleteAuthUser"> & {
  /** 관리자 세션 RPC 클라이언트 */
  admin: RpcClient;
  /** service role RPC 클라이언트 (정리 결과 기록) */
  service: RpcClient;
};

export type ExternalDeleteResult =
  | {
      ok: true;
      alreadyDeleted: boolean;
      cancelledApplications: number;
      cancelledSessions: number;
      /** 로그인 계정까지 바로 지웠는지. false면 예약 작업이 마저 지운다 */
      loginDeleted: boolean;
    }
  | { ok: false; code: string; detail?: string | null };

type RpcResult = {
  already_deleted: boolean;
  cancelled_applications: number;
  cancelled_sessions: number;
};

export async function deleteGraduateByExternalRequest(
  deps: ExternalDeleteDeps,
  input: {
    graduateId: string;
    reasonCode: ExternalDeleteReasonCode;
    reason: string;
  },
): Promise<ExternalDeleteResult> {
  let r: RpcResult;
  try {
    r = await callRpc<RpcResult>(deps.admin, "admin_delete_graduate", {
      p_graduate_id: input.graduateId,
      p_reason_code: input.reasonCode,
      p_reason: input.reason,
    });
  } catch (e) {
    if (e instanceof SecurityRpcError)
      return { ok: false, code: e.code, detail: e.detail };
    throw e;
  }

  const loginDeleted = await deleteLoginNow(
    deps,
    (done, error) =>
      deps.service.rpc("record_erasure_cleanup", {
        p_user_id: input.graduateId,
        p_auth_done: done,
        p_files_done: false,
        p_error: error,
      }),
    input.graduateId,
  );

  return {
    ok: true,
    alreadyDeleted: Boolean(r.already_deleted),
    cancelledApplications: Number(r.cancelled_applications ?? 0),
    cancelledSessions: Number(r.cancelled_sessions ?? 0),
    loginDeleted,
  };
}
