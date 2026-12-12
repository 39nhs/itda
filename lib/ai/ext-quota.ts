import type { AiCallRecord, AiDeps } from "./client";
import type { ExtAiPurpose } from "./ext-call";

/**
 * 확장 AI 호출의 하루 한도 (설계서 "비용·호출 제한": 사용자당 하루 호출 한도를 settings에 둔다).
 *
 * 흐름: ai_ext_reserve로 한 번을 먼저 잡는다(기능 스위치·역할·한도 확인) → AI 호출 → ai_ext_finish로 토큰 수를
 * 적는다. 실제로 보내지 않았으면(키 없음·개인정보 검사 실패·보낼 내용 없음) 잡은 줄을 지워 한도에서 빼 준다.
 * DB 접근은 인자로 받아 단위 테스트에서 가짜로 바꾼다.
 */

export type ReserveErrorCode =
  | "not_authenticated"
  | "forbidden"
  | "feature_disabled"
  | "daily_limit"
  | "unknown";

export interface ReservationRpc {
  reserve(
    purpose: ExtAiPurpose,
  ): Promise<
    | { ok: true; callId: string; remaining: number }
    | { ok: false; code: ReserveErrorCode }
  >;
  finish(
    callId: string,
    sent: boolean,
    tokensIn: number,
    tokensOut: number,
  ): Promise<void>;
}

export type ReservedResult<R> =
  | { ok: true; result: R; remaining: number; sent: boolean }
  | { ok: false; code: ReserveErrorCode };

const KNOWN: readonly ReserveErrorCode[] = [
  "not_authenticated",
  "forbidden",
  "feature_disabled",
  "daily_limit",
];

/** RPC 오류 메시지에서 오류 코드를 찾는다 */
export function reserveErrorCode(
  message: string | undefined,
): ReserveErrorCode {
  const m = message ?? "";
  return KNOWN.find((code) => m.includes(code)) ?? "unknown";
}

export async function runReserved<R>(
  rpc: ReservationRpc,
  purpose: ExtAiPurpose,
  run: (deps: Pick<AiDeps, "onCall">) => Promise<R>,
): Promise<ReservedResult<R>> {
  const reserved = await rpc.reserve(purpose);
  if (!reserved.ok) return reserved;

  let sent = false;
  let tokensIn = 0;
  let tokensOut = 0;
  const onCall = (rec: AiCallRecord) => {
    // callClaude는 실제로 보냈을 때만 onCall을 부른다 (본문은 받지 않는다)
    sent = true;
    tokensIn += rec.tokensIn;
    tokensOut += rec.tokensOut;
  };

  try {
    const result = await run({ onCall });
    // 보내지 않았으면 잡은 한 번을 돌려받는다
    const remaining = sent ? reserved.remaining : reserved.remaining + 1;
    return { ok: true, result, remaining, sent };
  } finally {
    try {
      await rpc.finish(reserved.callId, sent, tokensIn, tokensOut);
    } catch {
      // 기록 실패가 화면을 막지 않게 삼킨다. 잡아 둔 줄은 한도에 그대로 남는다(덜 쓰는 쪽이 안전).
    }
  }
}
