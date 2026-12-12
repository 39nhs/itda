/**
 * 예약 작업이 DB를 부르는 좁은 창구. 서버 코드는 SupabaseClient 대신 이 인터페이스만 쓰고,
 * 테스트는 가짜를 넣는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface JobDb {
  /** RPC 호출. 실패하면 RpcError를 던진다. */
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>;
  /** 행 하나 추가 (ai_calls 기록 등). 실패하면 RpcError. */
  insert(table: string, row: Record<string, unknown>): Promise<void>;
}

/** DB 오류. message는 함수가 raise한 오류 코드(job_running, invalid_input …)이거나 Postgres 메시지다. */
export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
    readonly detail: string | null = null,
  ) {
    super(message);
    this.name = "RpcError";
  }
}

/** 함수가 없을 때의 오류 코드: PostgREST(PGRST202), Postgres(42883 undefined_function). */
export function isMissingFunction(error: unknown): boolean {
  return (
    error instanceof RpcError &&
    (error.code === "PGRST202" || error.code === "42883")
  );
}

type PgError = {
  message: string;
  code?: string | null;
  details?: string | null;
};

function toRpcError(error: PgError): RpcError {
  return new RpcError(error.message, error.code ?? null, error.details ?? null);
}

export function jobDbFromSupabase(client: SupabaseClient): JobDb {
  return {
    async rpc<T>(fn: string, args?: Record<string, unknown>) {
      const { data, error } = await client.rpc(fn, args ?? {});
      if (error) throw toRpcError(error);
      return data as T;
    },
    async insert(table, row) {
      const { error } = await client.from(table).insert(row);
      if (error) throw toRpcError(error);
    },
  };
}
