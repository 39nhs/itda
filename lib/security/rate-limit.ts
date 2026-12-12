/**
 * 계정당 요청 속도 제한 (설계서 "보안 기능 > 신청 남용 방지").
 *
 * 상태를 바꾸는 서버 액션이 RPC를 부르기 전에 `enforceRateLimit(supabase, "apply", programId)`를 부른다.
 * DB의 check_rate_limit RPC가 (사용자, action)의 고정 창 카운터를 올리고 허용 여부를 돌려준다.
 * 한도는 settings의 security.rate_limits에서 action별로 읽는다(없는 action은 default).
 * 대상이 프로그램 id면 오픈 직후 비정상적으로 빠른 반복 요청을 security_events에 기록한다(자동 차단은 확장).
 *
 * 사용자 세션 클라이언트로 불러야 한다(본인 카운터만 올라간다). 서버·브라우저 어디서나 import할 수 있지만
 * 브라우저에서 부르면 우회할 수 있으므로 서버 액션에서 부른다.
 */
import { callRpc, type RpcClient } from "./rpc";

/** settings security.rate_limits의 키. 새 action을 쓰면 settings에도 한도를 넣는다(없으면 default). */
export type RateLimitAction =
  | "apply"
  | "wishlist"
  | "checkin"
  | "counseling"
  | "employment"
  | "upload"
  | "export"
  | "account"
  | "default";

export type RateLimitResult = {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  windowSeconds: number;
  /** 창이 바뀌는 시각(UTC ISO) */
  resetAt: string;
  /** 다시 시도할 수 있을 때까지 남은 초 (허용이면 0) */
  retryAfterSeconds: number;
};

type Row = {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  window_seconds: number;
  reset_at: string;
};

export async function checkRateLimit(
  client: RpcClient,
  action: RateLimitAction | (string & {}),
  subject?: string | null,
  now: Date = new Date(),
): Promise<RateLimitResult> {
  const r = await callRpc<Row>(client, "check_rate_limit", {
    p_action: action,
    p_subject: subject ?? null,
  });
  const resetAt = new Date(r.reset_at);
  return {
    allowed: Boolean(r.allowed),
    count: Number(r.count),
    limit: Number(r.limit),
    remaining: Number(r.remaining),
    windowSeconds: Number(r.window_seconds),
    resetAt: resetAt.toISOString(),
    retryAfterSeconds: r.allowed
      ? 0
      : Math.max(0, Math.ceil((resetAt.getTime() - now.getTime()) / 1000)),
  };
}

/** 한도를 넘었을 때 던지는 오류. 화면은 code("rate_limited")로 "잠시 뒤에 다시 시도해 주세요"를 보여 준다. */
export class RateLimitError extends Error {
  readonly code = "rate_limited";
  constructor(readonly result: RateLimitResult) {
    super("rate_limited");
    this.name = "RateLimitError";
  }
}

/** 넘었으면 RateLimitError를 던지고, 아니면 결과를 돌려준다. */
export async function enforceRateLimit(
  client: RpcClient,
  action: RateLimitAction | (string & {}),
  subject?: string | null,
): Promise<RateLimitResult> {
  const r = await checkRateLimit(client, action, subject);
  if (!r.allowed) throw new RateLimitError(r);
  return r;
}

/**
 * 서버 액션용 짧은 꼴: enforceRateLimit을 부르고, 한도를 넘었으면 다시 시도까지 남은 초(1 이상)를, 아니면 null을 돌려준다.
 * RPC 자체가 실패하면(SecurityRpcError) 그대로 던진다. 화면 문구는 각 영역 messages의 rateLimited 키.
 */
export async function rateLimitedFor(
  client: RpcClient,
  action: RateLimitAction | (string & {}),
  subject?: string | null,
): Promise<number | null> {
  try {
    await enforceRateLimit(client, action, subject);
    return null;
  } catch (e) {
    if (e instanceof RateLimitError)
      return Math.max(1, e.result.retryAfterSeconds);
    throw e;
  }
}
