import "server-only";

/**
 * 탈퇴 (설계서 "API와 DB 함수 > delete_my_account()" 서버 액션, "예외 상황 > 탈퇴 요청").
 *
 * 순서
 *   1. 사용자 세션으로 delete_my_account RPC: 진행 중 신청·상담 예약 취소, 개인 식별 정보와 본인이 쓴 글 파기
 *      (anonymize_graduates), 감사 로그. 통계용 집계는 익명으로 남는다. 다시 불러도 같은 결과(멱등).
 *      여기까지 끝나면 탈퇴는 된 것이다. 계정도 비활성이 된다.
 *   2. service role로 로그인 계정을 soft delete 한다. 실패하면 예약 작업 finish_erasures가 다시 한다.
 *      hard delete는 public.users → graduates → applications가 cascade로 지워져 통계가 사라지므로 쓰지 않는다.
 *   3. 이 기기의 세션 쿠키를 지운다(signOut local).
 * 올린 파일은 여기서 지우지 않는다. 보관 기간(settings retention.file_months, 3~6개월)이 끝나면 finish_erasures가 지운다.
 */
import {
  createErasureBackend,
  deleteLoginNow,
  type ErasureBackend,
} from "./erasure";
import { enforceRateLimit, RateLimitError } from "./rate-limit";
import { asRpcClient, callRpc, SecurityRpcError, type RpcClient } from "./rpc";

export type DeleteAccountRpcResult = {
  deleted: boolean;
  already_deleted: boolean;
  cancelled_applications: number;
  cancelled_sessions: number;
};

export type DeleteAccountDeps = Pick<ErasureBackend, "deleteAuthUser"> & {
  /** 로그인한 사용자 id */
  userId: string;
  /** 사용자 세션 RPC 클라이언트 */
  user: RpcClient;
  /** service role RPC 클라이언트 (정리 결과 기록) */
  service: RpcClient;
  /** 이 기기 세션 쿠키 지우기 */
  signOutLocal: () => Promise<void>;
};

export type DeleteAccountResult =
  | {
      ok: true;
      alreadyDeleted: boolean;
      cancelledApplications: number;
      cancelledSessions: number;
      /** 로그인 계정까지 바로 지웠는지. false면 예약 작업이 마저 지운다 */
      loginDeleted: boolean;
    }
  | { ok: false; code: string; detail?: string | null };

export async function deleteAccountWith(
  deps: DeleteAccountDeps,
): Promise<DeleteAccountResult> {
  let r: DeleteAccountRpcResult;
  try {
    await enforceRateLimit(deps.user, "account");
    r = await callRpc<DeleteAccountRpcResult>(deps.user, "delete_my_account");
  } catch (e) {
    if (e instanceof RateLimitError) return { ok: false, code: "rate_limited" };
    if (e instanceof SecurityRpcError)
      return { ok: false, code: e.code, detail: e.detail };
    throw e;
  }

  const loginDeleted = await deleteLoginNow(
    deps,
    (done, error) =>
      deps.service.rpc("record_erasure_cleanup", {
        p_user_id: deps.userId,
        p_auth_done: done,
        p_files_done: false,
        p_error: error,
      }),
    deps.userId,
  );
  try {
    await deps.signOutLocal();
  } catch {
    // 쿠키를 지우지 못해도 탈퇴는 끝났다. 비활성 계정이라 화면에 들어올 수 없다
  }
  return {
    ok: true,
    alreadyDeleted: Boolean(r.already_deleted),
    cancelledApplications: Number(r.cancelled_applications ?? 0),
    cancelledSessions: Number(r.cancelled_sessions ?? 0),
    loginDeleted,
  };
}

/** 설정 화면 서버 액션에서 부른다. 로그인하지 않았으면 not_authenticated. */
export async function deleteMyAccount(): Promise<DeleteAccountResult> {
  const { createServerSupabaseClient } = await import("@/lib/supabase/server");
  const { createServiceRoleClient } = await import("@/lib/supabase/admin");
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { ok: false, code: "not_authenticated" };
  const admin = createServiceRoleClient();
  return deleteAccountWith({
    userId: data.user.id,
    user: asRpcClient(supabase),
    service: asRpcClient(admin),
    deleteAuthUser: createErasureBackend(admin).deleteAuthUser,
    signOutLocal: async () => {
      await supabase.auth.signOut({ scope: "local" });
    },
  });
}
