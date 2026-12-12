import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { CreateMessage } from "./client";

/**
 * 테스트용 가짜 Claude 호출. 네트워크를 쓰지 않는다. 보낸 요청을 sent에 모은다.
 * `reply`가 문자열이면 text 블록 하나로, 함수면 요청을 보고 응답을 만든다.
 */
export function fakeCreateMessage(
  reply:
    | string
    | ((params: Parameters<CreateMessage>[0]) => Partial<BetaMessage> | string),
) {
  const sent: Array<Parameters<CreateMessage>[0]> = [];
  const createMessage: CreateMessage = async (params) => {
    sent.push(params);
    const out = typeof reply === "function" ? reply(params) : reply;
    const partial: Partial<BetaMessage> =
      typeof out === "string" ? { content: [textBlock(out)] } : out;
    return {
      id: "msg_fake",
      type: "message",
      role: "assistant",
      model: params.model,
      stop_reason: "end_turn",
      stop_sequence: null,
      content: [],
      usage: { input_tokens: 100, output_tokens: 20 },
      ...partial,
    } as BetaMessage;
  };
  return { createMessage, sent };
}

export function textBlock(text: string) {
  return {
    type: "text",
    text,
    citations: null,
  } as unknown as BetaMessage["content"][number];
}
