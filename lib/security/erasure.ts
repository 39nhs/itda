/**
 * 탈퇴·파기 뒤 DB 밖에 남는 것 정리: 로그인 계정(Supabase Auth)과 올린 파일(proofs 버킷 <uid>/).
 *
 * - 파기 RPC가 할 일을 erasure_cleanups에 남긴다 (20261219004000). 계정은 바로, 파일은 보관 기간
 *   (settings retention.file_months, 3~6개월)이 끝난 뒤 지운다.
 * - 예약 작업 finish_erasures가 성공할 때까지 매일 다시 한다. 다시 해도 결과가 같다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobDb } from "@/lib/jobs/db";
import { PROOF_BUCKET } from "@/lib/support/files";

export interface FolderEntry {
  name: string;
  isFolder: boolean;
}

export interface ErasureBackend {
  /** 폴더 안 항목. 읽지 못하면 예외를 던진다 (빈 폴더와 구분해야 파일이 남지 않는다) */
  listFolder: (prefix: string) => Promise<FolderEntry[]>;
  removeFiles: (paths: string[]) => Promise<{ error: string | null }>;
  /** 로그인 계정 soft delete. 이미 지운 계정이면 성공으로 본다 */
  deleteAuthUser: (userId: string) => Promise<{ error: string | null }>;
}

const PAGE = 100;
const MAX_DEPTH = 5;

/** service role 클라이언트로 만든다. 서버에서만 부른다. */
export function createErasureBackend(service: SupabaseClient): ErasureBackend {
  const bucket = service.storage.from(PROOF_BUCKET);
  return {
    async listFolder(prefix) {
      const entries: FolderEntry[] = [];
      for (let offset = 0; ; offset += PAGE) {
        const { data, error } = await bucket.list(prefix, {
          limit: PAGE,
          offset,
        });
        if (error) throw new Error(`list: ${error.message}`);
        // Storage list는 하위 폴더를 id 없는 항목으로 돌려준다
        entries.push(
          ...(data ?? []).map((f) => ({
            name: f.name,
            isFolder: f.id == null,
          })),
        );
        if ((data?.length ?? 0) < PAGE) return entries;
      }
    },
    async removeFiles(paths) {
      const { error } = await bucket.remove(paths);
      return { error: error ? error.message : null };
    },
    async deleteAuthUser(userId) {
      const { error } = await service.auth.admin.deleteUser(userId, true);
      if (error && error.status !== 404) return { error: error.message };
      return { error: null };
    },
  };
}

/** 본인 폴더(<uid>/) 아래 파일을 전부 지우고 지운 개수를 돌려준다. 실패하면 예외를 던진다. */
export async function deleteUserFiles(
  backend: Pick<ErasureBackend, "listFolder" | "removeFiles">,
  userId: string,
): Promise<number> {
  const files: string[] = [];
  const walk = async (prefix: string, depth: number): Promise<void> => {
    for (const entry of await backend.listFolder(prefix)) {
      const path = `${prefix}/${entry.name}`;
      if (!entry.isFolder) files.push(path);
      else if (depth >= MAX_DEPTH) throw new Error("list: too_deep");
      else await walk(path, depth + 1);
    }
  };
  await walk(userId, 1);
  for (let i = 0; i < files.length; i += PAGE) {
    const { error } = await backend.removeFiles(files.slice(i, i + PAGE));
    if (error) throw new Error(`remove: ${error}`);
  }
  return files.length;
}

/**
 * 파기 RPC가 끝난 뒤 로그인 계정을 바로 지워 본다. 실패해도 예외를 던지지 않는다:
 * 개인 정보 파기와 로그인 차단은 이미 끝났고, 남은 일은 finish_erasures가 다시 한다.
 * @returns 바로 끝났으면 true
 */
export async function deleteLoginNow(
  backend: Pick<ErasureBackend, "deleteAuthUser">,
  record: (done: boolean, error: string | null) => PromiseLike<unknown>,
  userId: string,
): Promise<boolean> {
  let error: string | null;
  try {
    ({ error } = await backend.deleteAuthUser(userId));
  } catch (e) {
    error = e instanceof Error ? e.message : "unknown";
  }
  try {
    await record(error === null, error);
  } catch {
    // 적지 못하면 다음 예약 작업이 한 번 더 지운다 (이미 지운 계정은 성공으로 본다)
  }
  return error === null;
}

export interface FinishErasuresResult {
  processed: number;
  authDeleted: number;
  filesDeleted: number;
  failed: number;
}

/** 예약 작업 finish_erasures 본문. 한 사람이 실패해도 나머지는 계속한다. */
export async function finishErasures(
  db: JobDb,
  backend: ErasureBackend,
  limit = 50,
): Promise<FinishErasuresResult> {
  type Due = { user_id: string; auth_due: boolean; files_due: boolean };
  const rows =
    (await db.rpc<Due[]>("erasure_cleanups_due", { p_limit: limit })) ?? [];
  const out: FinishErasuresResult = {
    processed: rows.length,
    authDeleted: 0,
    filesDeleted: 0,
    failed: 0,
  };
  for (const row of rows) {
    const errors: string[] = [];
    let authDone = false;
    let filesDone = false;
    if (row.auth_due) {
      try {
        const { error } = await backend.deleteAuthUser(row.user_id);
        if (error) errors.push(`auth: ${error}`);
        else {
          authDone = true;
          out.authDeleted += 1;
        }
      } catch (e) {
        errors.push(`auth: ${e instanceof Error ? e.message : "unknown"}`);
      }
    }
    if (row.files_due) {
      try {
        out.filesDeleted += await deleteUserFiles(backend, row.user_id);
        filesDone = true;
      } catch (e) {
        errors.push(e instanceof Error ? e.message : "unknown");
      }
    }
    if (errors.length) out.failed += 1;
    await db.rpc("record_erasure_cleanup", {
      p_user_id: row.user_id,
      p_auth_done: authDone,
      p_files_done: filesDone,
      p_error: errors.length ? errors.join("; ") : null,
    });
  }
  return out;
}
