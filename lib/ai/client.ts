import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaJSONOutputFormat,
  BetaMessage,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { EXAMPLE_MODEL } from "./example";
import { createLocalMessage } from "./local";
import { findMock } from "./mock";
import {
  DEFAULT_LOCAL_TIMEOUT_MS,
  localConfigFromEnv,
  resolveProvider,
  resolveTimeoutMs,
  type AiProvider,
} from "./provider";
import { findPii, type PseudonymizeOptions } from "./pseudonymize";

/**
 * AI 호출 래퍼 (계획서 "AI 처리 흐름" 3~4번). 모든 AI 기능이 이 함수 하나를 지난다.
 *
 * - 어떤 모델로 보낼지는 AI_PROVIDER가 정한다 (provider.ts). 어느 쪽이든 개인정보 검사를 먼저 거친다.
 * - 서버 전용. 브라우저 코드에서 import하면 빌드가 실패한다(server-only).
 * - 예외를 던지지 않는다. 키가 없거나, 개인정보가 남았거나, 시간 초과·API 오류면
 *   `{ ok: false, reason }`을 돌려주고 호출한 쪽이 대체 결과를 쓴다.
 * - onCall은 모델이 일을 했을 때만 부른다(답을 받았거나 시간 초과). 하루 한도는 이 호출로 센다.
 * - 보낸 본문과 응답 본문은 기록하지 않는다. onCall 콜백에는 시각·용도·토큰 수만 넘긴다.
 */

/** 짧은 요약·한 문장 작성에 맞춘 비용 대비 최신 모델. ANTHROPIC_MODEL로 바꾼다. */
export const DEFAULT_MODEL = "claude-sonnet-5-5";
export const DEFAULT_TIMEOUT_MS = 20_000;

/** ai_calls.purpose 값. X6 서류·모의면접(documents.ts), X13 확장 네 가지(ext-call.ts) */
export type AiPurpose =
  | "note_summary"
  | "recommendation_reason"
  | "document_check"
  | "mock_interview_feedback"
  | "counsel_briefing"
  | "program_tagging"
  | "interview_questions"
  | "faq_assistant";

/** ai_calls 테이블 한 행에 들어갈 값. 본문은 넣지 않는다. */
export interface AiCallRecord {
  userId: string | null;
  purpose: AiPurpose;
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** UTC */
  createdAt: Date;
  ok: boolean;
}

export type AiCallLogger = (record: AiCallRecord) => void | Promise<void>;

export type CreateMessage = (
  params: MessageCreateParamsNonStreaming,
  options: { signal: AbortSignal; timeout: number },
) => Promise<BetaMessage>;

export interface AiDeps {
  /** 기본값 AI_PROVIDER. apiKey나 createMessage를 넘기면 claude로 본다 (테스트). */
  provider?: AiProvider;
  /** 테스트에서 로컬 모델 서버를 가짜로 바꾼다. */
  fetch?: typeof fetch;
  /** 기본값 process.env.ANTHROPIC_API_KEY. 비어 있으면 호출하지 않고 대체 결과를 쓴다. */
  apiKey?: string;
  /** 기본값 process.env.ANTHROPIC_MODEL, 없으면 DEFAULT_MODEL. */
  model?: string;
  timeoutMs?: number;
  /** 테스트에서 가짜로 바꾼다. 기본값은 @anthropic-ai/sdk 호출. */
  createMessage?: CreateMessage;
  onCall?: AiCallLogger;
  now?: () => Date;
}

export type AiFailureReason =
  | "no_api_key"
  /** AI_PROVIDER=off, 또는 local인데 모델 이름이 없음 */
  | "ai_off"
  /** 목업에 저장해 둔 입력이 아님 */
  | "no_example"
  | "daily_limit"
  | "pii_detected"
  | "timeout"
  | "api_error"
  | "refusal"
  | "truncated"
  | "empty_response"
  | "invalid_response";

export type CallResult =
  | { ok: true; text: string; model: string }
  | { ok: false; reason: AiFailureReason };

export interface CallRequest {
  purpose: AiPurpose;
  userId: string | null;
  system: string;
  user: string;
  maxTokens: number;
  format?: BetaJSONOutputFormat;
  /** 보내기 직전 개인정보 검사에 쓸 값 (졸업생 이름·학번 등). */
  piiGuard?: PseudonymizeOptions;
}

export function resolveModel(
  env: Record<string, string | undefined> = process.env,
): string {
  const value = env.ANTHROPIC_MODEL?.trim();
  return value ? value : DEFAULT_MODEL;
}

const clients = new Map<string, Anthropic>();

function defaultCreateMessage(apiKey: string): CreateMessage {
  return (params, options) => {
    let client = clients.get(apiKey);
    if (!client) {
      // 재시도 1번까지. 전체 시간은 signal로 끊는다.
      client = new Anthropic({ apiKey, maxRetries: 1 });
      clients.set(apiKey, client);
    }
    return client.beta.messages.create(params, options);
  };
}

class TimeoutError extends Error {}

export async function callClaude(
  req: CallRequest,
  deps: AiDeps = {},
): Promise<CallResult> {
  const provider =
    deps.provider ??
    (deps.createMessage || deps.apiKey !== undefined
      ? "claude"
      : resolveProvider());
  const apiKey = (deps.apiKey ?? process.env.ANTHROPIC_API_KEY ?? "").trim();
  const local = provider === "local" ? localConfigFromEnv(req.purpose) : null;
  if (provider === "off" || (provider === "local" && !local))
    return { ok: false, reason: "ai_off" };
  if (provider === "claude" && !apiKey)
    return { ok: false, reason: "no_api_key" };

  // 3. 검사: 보낼 본문 전체에 개인정보 패턴이 남아 있으면 보내지 않는다.
  if (findPii(`${req.system}\n${req.user}`, req.piiGuard).length > 0) {
    return { ok: false, reason: "pii_detected" };
  }

  // 목업은 보내지 않으므로 onCall(호출 기록·한도)도 부르지 않는다.
  if (provider === "mock") {
    const text = findMock(req.purpose, req.user);
    return text
      ? { ok: true, text, model: EXAMPLE_MODEL }
      : { ok: false, reason: "no_example" };
  }

  const model = local?.model ?? (deps.model?.trim() || resolveModel());
  const timeoutMs =
    deps.timeoutMs ??
    resolveTimeoutMs(local ? DEFAULT_LOCAL_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
  const createMessage =
    deps.createMessage ??
    (local
      ? createLocalMessage(local, deps.fetch)
      : defaultCreateMessage(apiKey));
  const now = deps.now ?? (() => new Date());

  const params: MessageCreateParamsNonStreaming = {
    model,
    max_tokens: req.maxTokens,
    system: req.system,
    messages: [{ role: "user", content: req.user }],
    // 짧은 정리 작업이라 effort를 낮춰 토큰을 아낀다.
    output_config: {
      effort: "low",
      ...(req.format ? { format: req.format } : {}),
    },
    // 안전 분류기가 거절하면 서버가 다른 모델로 다시 시도한다. 지원하지 않는 모델은 그대로 실행된다.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  };

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError());
    }, timeoutMs);
  });

  let message: BetaMessage;
  try {
    message = await Promise.race([
      createMessage(params, { signal: controller.signal, timeout: timeoutMs }),
      timeout,
    ]);
  } catch (error) {
    const timedOut =
      error instanceof TimeoutError ||
      error instanceof Anthropic.APIConnectionTimeoutError;
    // 모델에 닿지 못했거나 서버가 오류를 돌려준 호출은 세지 않는다(하루 한도가 줄지 않게).
    // 시간 초과는 모델이 일을 했으므로 센다. 느린 로컬 모델에 요청이 끝없이 쌓이는 것도 막는다.
    if (!timedOut) return { ok: false, reason: "api_error" };
    await log(deps.onCall, {
      userId: req.userId,
      purpose: req.purpose,
      model,
      tokensIn: 0,
      tokensOut: 0,
      createdAt: now(),
      ok: false,
    });
    return { ok: false, reason: "timeout" };
  } finally {
    clearTimeout(timer);
  }

  const usage = message.usage;
  const tokensIn =
    (usage?.input_tokens ?? 0) +
    (usage?.cache_creation_input_tokens ?? 0) +
    (usage?.cache_read_input_tokens ?? 0);
  const tokensOut = usage?.output_tokens ?? 0;

  let result: CallResult;
  if (message.stop_reason === "refusal") {
    result = { ok: false, reason: "refusal" };
  } else if (message.stop_reason === "max_tokens") {
    result = { ok: false, reason: "truncated" };
  } else {
    const text = message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
    result = text
      ? { ok: true, text, model: message.model ?? model }
      : { ok: false, reason: "empty_response" };
  }

  await log(deps.onCall, {
    userId: req.userId,
    purpose: req.purpose,
    model,
    tokensIn,
    tokensOut,
    createdAt: now(),
    ok: result.ok,
  });
  return result;
}

async function log(
  logger: AiCallLogger | undefined,
  record: AiCallRecord,
): Promise<void> {
  if (!logger) return;
  try {
    await logger(record);
  } catch {
    // 기록 실패가 상담사 화면을 막지 않게 삼킨다.
  }
}
