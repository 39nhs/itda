import "server-only";
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { CreateMessage } from "./client";
import type { LocalAiConfig } from "./provider";

/**
 * OpenAI 호환 서버(Ollama 등)를 부르는 CreateMessage. 요청과 응답 모양만 바꾸고,
 * 개인정보 검사·시간 제한·기록·응답 검사는 client.ts와 각 기능이 전처럼 한다.
 *
 * - JSON 형식은 response_format(json_schema)으로 넘긴다.
 * - 생각 과정은 끈다: Ollama는 reasoning_effort "none", 채팅 템플릿을 직접 받는 서버는 enable_thinking false.
 *   그래도 <think>가 섞여 오면 떼어 낸다.
 * - 대화 길이(컨텍스트)는 이 API로 정할 수 없다. 서버 쪽에서 정한다 (docs/local-ai.md).
 */

/** 정리 작업이라 낮게 둔다 (임의 값) */
const TEMPERATURE = 0.2;

interface ChatCompletion {
  model?: string;
  choices?: Array<{
    finish_reason?: string | null;
    message?: { content?: string | null };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function stripThinking(text: string): string {
  return text.replace(/^\s*<think>[\s\S]*?<\/think>/, "").trim();
}

export function createLocalMessage(
  config: LocalAiConfig,
  doFetch: typeof fetch = fetch,
): CreateMessage {
  return async (params, options) => {
    const format = params.output_config?.format;
    const res = await doFetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: params.system },
          ...params.messages.map((m) => ({ role: m.role, content: m.content })),
        ],
        max_tokens: params.max_tokens,
        temperature: TEMPERATURE,
        stream: false,
        reasoning_effort: "none",
        chat_template_kwargs: { enable_thinking: false },
        ...(format
          ? {
              response_format: {
                type: "json_schema",
                json_schema: {
                  name: "result",
                  strict: true,
                  schema: format.schema,
                },
              },
            }
          : {}),
      }),
      signal: options.signal,
    });
    // 본문에는 보낸 글이 섞여 올 수 있어 오류에 담지 않는다
    if (!res.ok) throw new Error(`local_ai_http_${res.status}`);

    const data = (await res.json()) as ChatCompletion;
    const choice = data.choices?.[0];
    const text = stripThinking(choice?.message?.content ?? "");
    return {
      id: "local",
      type: "message",
      role: "assistant",
      model: config.model,
      stop_reason:
        choice?.finish_reason === "length" ? "max_tokens" : "end_turn",
      stop_sequence: null,
      content: text ? [{ type: "text", text, citations: null }] : [],
      usage: {
        input_tokens: data.usage?.prompt_tokens ?? 0,
        output_tokens: data.usage?.completion_tokens ?? 0,
      },
    } as unknown as BetaMessage;
  };
}
