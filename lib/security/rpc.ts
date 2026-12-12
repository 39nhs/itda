/**
 * lib/security 모듈이 쓰는 최소 RPC 클라이언트 모양.
 *
 * 실제로는 `createServerSupabaseClient()`(사용자 세션, RLS 적용)나 `createServiceRoleClient()`(서버 전용)를
 * `asRpcClient()`로 감싸 넘긴다. 테스트는 PGlite에 붙인 가짜 클라이언트를 넘긴다(tests/db/rpc-adapter.ts).
 */
export type RpcError = {
  message: string;
  details?: string | null;
  code?: string;
};

export type RpcResult = { data: unknown; error: RpcError | null };

export interface RpcClient {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<RpcResult>;
}

/** supabase-js 클라이언트(제네릭 rpc)를 RpcClient로 감싼다. */
export function asRpcClient(client: {
  // supabase-js의 rpc는 제네릭이라 구조적으로 맞추기 어려워 넓게 받는다.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rpc: (...args: any[]) => PromiseLike<{ data: unknown; error: unknown }>;
}): RpcClient {
  return {
    rpc: (fn, args) =>
      client.rpc(fn, args ?? {}).then((r) => ({
        data: r.data,
        error: (r.error as RpcError | null) ?? null,
      })),
  };
}

/** RPC 오류. message는 DB 함수가 던진 오류 코드(forbidden, invalid_input 등), detail은 DETAIL. */
export class SecurityRpcError extends Error {
  readonly code: string;
  readonly detail: string | null;
  constructor(error: RpcError) {
    super(error.message);
    this.name = "SecurityRpcError";
    this.code = error.message;
    this.detail = error.details ?? null;
  }
}

/** RPC를 부르고 오류면 SecurityRpcError를 던진다. */
export async function callRpc<T>(
  client: RpcClient,
  fn: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new SecurityRpcError(error);
  return data as T;
}
