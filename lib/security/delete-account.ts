import "server-only";

/**
 * 탈퇴 (설계서 "API와 DB 함수 > delete_my_account()" 서버 액션, "예외 상황 > 탈퇴 요청").
 *
 * 순서
 *   1. 사용자 세션으로 delete_my_account RPC: 진행 중 신청·상담 예약 취소, 개인 식별 정보 파기(purge_expired_data와 같은
 *      anonymize_graduates), 감사 로그. 통계용 집계는 익명으로 남는다. 다시 불러도 같은 결과(멱등).
 *   2. service role로 Storage 버킷 proofs의 증빙 파일(<uid>/ 아래 전부)을 지운다.
 *   3. service role로 로그인 계정을 soft delete 한다(auth.admin.deleteUser(uid, true)).
 *      hard delete는 public.users → graduates → applications가 cascade로 지워져 통계가 사라지므로 쓰지 않는다.
 *      soft delete는 이메일·전화를 지우고 로그인 수단(identities)과 세션을 없앤다.
 *   4. 이 기기의 세션 쿠키를 지운다(signOut local).
 * 2~3이 실패해도 1은 이미 끝났으므로 결과에 실패한 단계를 담아 돌려준다. 다시 부르면 남은 단계를 다시 한다.
 *
 * 화면(설정 > 탈퇴)의 서버 액션:
 *   const r = await deleteMyAccount();
 *   if (r.ok) redirect("/?deleted=1");
 */
import { enforceRateLimit, RateLimitError } from "./rate-limit";
import { asRpcClient, callRpc, SecurityRpcError, type RpcClient } from "./rpc";
import { PROOF_BUCKET } from "@/lib/support/files";

export type DeleteAccountRpcResult = {
  deleted: boolean;
  already_deleted: boolean;
  cancelled_applications: number;
  cancelled_sessions: number;
};

export type DeleteAccountDeps = {
  /** 로그인한 사용자 id */
  userId: string;
  /** 사용자 세션 RPC 클라이언트 */
  user: RpcClient;
  /** service role: 폴더 안 항목 (Storage list는 하위 폴더를 id 없는 항목으로 돌려준다) */
  listFolder: (
    prefix: string,
  ) => Promise<Array<{ name: string; isFolder: boolean }>>;
  removeFiles: (paths: string[]) => Promise<{ error: string | null }>;
  /** service role: auth 사용자 soft delete */
  deleteAuthUser: (userId: string) => Promise<{ error: string | null }>;
  /** 이 기기 세션 쿠키 지우기 */
  signOutLocal: () => Promise<void>;
};

export type DeleteAccountResult =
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

export async function deleteAccountWith(
  deps: DeleteAccountDeps,
): Promise<DeleteAccountResult> {
  let r: DeleteAccountRpcResult;
  try {
    await enforceRateLimit(deps.user, "account");
    r = await callRpc<DeleteAccountRpcResult>(deps.user, "delete_my_account");
  } catch (e) {
    if (e instanceof RateLimitError)
      return { ok: false, code: "rate_limited", step: "rpc" };
    if (e instanceof SecurityRpcError)
      return { ok: false, code: e.code, detail: e.detail, step: "rpc" };
    throw e;
  }

  let removed = 0;
  // 본인 폴더(<uid>/) 아래 파일 전부 (employment/, appeals/ 등). 폴더 깊이는 3단까지만 본다.
  const files: string[] = [];
  const walk = async (prefix: string, depth: number): Promise<void> => {
    for (const entry of await deps.listFolder(prefix)) {
      const path = `${prefix}/${entry.name}`;
      if (!entry.isFolder) files.push(path);
      else if (depth < 3) await walk(path, depth + 1);
    }
  };
  await walk(deps.userId, 1);
  if (files.length) {
    const { error } = await deps.removeFiles(files);
    if (error)
      return { ok: false, code: "storage_error", detail: error, step: "files" };
    removed = files.length;
  }

  const del = await deps.deleteAuthUser(deps.userId);
  if (del.error)
    return {
      ok: false,
      code: "auth_error",
      detail: del.error,
      step: "auth_user",
    };

  await deps.signOutLocal();
  return {
    ok: true,
    alreadyDeleted: Boolean(r.already_deleted),
    cancelledApplications: Number(r.cancelled_applications ?? 0),
    cancelledSessions: Number(r.cancelled_sessions ?? 0),
    removedFiles: removed,
  };
}

/** 설정 화면 서버 액션에서 부른다. 로그인하지 않았으면 not_authenticated. */
export async function deleteMyAccount(): Promise<DeleteAccountResult> {
  const { createServerSupabaseClient } = await import("@/lib/supabase/server");
  const { createServiceRoleClient } = await import("@/lib/supabase/admin");
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { ok: false, code: "not_authenticated", step: "rpc" };
  const admin = createServiceRoleClient();
  const bucket = admin.storage.from(PROOF_BUCKET);

  return deleteAccountWith({
    userId: data.user.id,
    user: asRpcClient(supabase),
    listFolder: async (prefix) => {
      const entries: Array<{ name: string; isFolder: boolean }> = [];
      for (let offset = 0; ; offset += 100) {
        const { data: page, error } = await bucket.list(prefix, {
          limit: 100,
          offset,
        });
        if (error || !page?.length) break;
        entries.push(
          ...page.map((f) => ({ name: f.name, isFolder: f.id == null })),
        );
        if (page.length < 100) break;
      }
      return entries;
    },
    removeFiles: async (paths) => {
      const { error } = await bucket.remove(paths);
      return { error: error ? error.message : null };
    },
    deleteAuthUser: async (userId) => {
      const { error } = await admin.auth.admin.deleteUser(userId, true);
      // 이미 지운 계정이면 성공으로 본다(멱등)
      if (error && error.status !== 404) return { error: error.message };
      return { error: null };
    },
    signOutLocal: async () => {
      await supabase.auth.signOut({ scope: "local" });
    },
  });
}
