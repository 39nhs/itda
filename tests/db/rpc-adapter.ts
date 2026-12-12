import type { RpcClient } from "@/lib/security/rpc";
import type { TestDb } from "./harness";

/**
 * lib/security의 RPC 클라이언트 자리에 PGlite를 붙이는 가짜 클라이언트.
 * supabase-js의 `rpc(fn, {p_a: 1})`을 `select public.fn(p_a => $1) as r`로 바꿔 실행한다.
 * 오류는 supabase-js처럼 {message, details, code}로 돌려준다.
 */
type Run = (sql: string, params: unknown[]) => Promise<Array<{ r: unknown }>>;

export function rpcAdapter(run: Run): RpcClient {
  return {
    async rpc(fn, args = {}) {
      if (!/^[a-z_][a-z0-9_]*$/.test(fn))
        throw new Error(`bad function name ${fn}`);
      const keys = Object.keys(args);
      const params = keys.map((k) => {
        const v = args[k];
        return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
      });
      const call = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
      try {
        const rows = await run(`select public.${fn}(${call}) as r`, params);
        return { data: rows[0]?.r ?? null, error: null };
      } catch (e) {
        const err = e as { message: string; detail?: string; code?: string };
        return {
          data: null,
          error: {
            message: err.message,
            details: err.detail ?? null,
            code: err.code,
          },
        };
      }
    },
  };
}

export const serviceRpc = (t: TestDb) =>
  rpcAdapter((sql, p) => t.asService(sql, p));
export const userRpc = (t: TestDb, uid: string) =>
  rpcAdapter((sql, p) => t.asUser(uid, sql, p));
