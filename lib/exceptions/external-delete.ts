/**
 * 사망 등 외부 요청에 의한 삭제 (설계서 "예외 상황 > 사망 등 외부 요청에 의한 삭제": 관리자가 처리, 사유와 처리자를 audit_logs에, 확장 X15).
 *
 * 순서 (탈퇴 lib/security/delete-account.ts와 같은 파기, 처리하는 사람만 관리자)
 *   1. 관리자 세션으로 admin_delete_graduate RPC: 진행 중 신청·상담 예약 취소, anonymize_graduates, 감사 로그(사유·처리자).
 *   2. service role로 Storage 버킷 proofs의 그 졸업생 폴더(<uid>/) 파일을 지운다.
 *   3. service role로 로그인 계정을 soft delete 한다 (hard delete는 통계가 cascade로 사라져서 쓰지 않음).
 * 2~3이 실패해도 1은 끝났으므로 실패 단계를 돌려준다. 다시 부르면 1은 already_deleted로 넘어가고 남은 단계를 다시 한다.
 */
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

export type ExternalDeleteDeps = {
  /** 관리자 세션 RPC 클라이언트 */
  admin: RpcClient;
  listFolder: (
    prefix: string,
  ) => Promise<Array<{ name: string; isFolder: boolean }>>;
  removeFiles: (paths: string[]) => Promise<{ error: string | null }>;
  deleteAuthUser: (userId: string) => Promise<{ error: string | null }>;
};

export type ExternalDeleteResult =
  | {
      ok: true;
      alreadyDeleted: boolean;
      cancelledApplications: number;
      cancelledSessions: number;
      removedFiles: number;
    }
  | {
      ok: false;
      code: string;
      detail?: string | null;
      step: "rpc" | "files" | "auth_user";
    };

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
      return { ok: false, code: e.code, detail: e.detail, step: "rpc" };
    throw e;
  }

  const files: string[] = [];
  const walk = async (prefix: string, depth: number): Promise<void> => {
    for (const entry of await deps.listFolder(prefix)) {
      const path = `${prefix}/${entry.name}`;
      if (!entry.isFolder) files.push(path);
      else if (depth < 3) await walk(path, depth + 1);
    }
  };
  await walk(input.graduateId, 1);
  if (files.length) {
    const { error } = await deps.removeFiles(files);
    if (error)
      return { ok: false, code: "storage_error", detail: error, step: "files" };
  }

  const del = await deps.deleteAuthUser(input.graduateId);
  if (del.error)
    return {
      ok: false,
      code: "auth_error",
      detail: del.error,
      step: "auth_user",
    };

  return {
    ok: true,
    alreadyDeleted: Boolean(r.already_deleted),
    cancelledApplications: Number(r.cancelled_applications ?? 0),
    cancelledSessions: Number(r.cancelled_sessions ?? 0),
    removedFiles: files.length,
  };
}
