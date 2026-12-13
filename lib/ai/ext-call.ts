import "server-only";
import {
  callClaude,
  type AiDeps,
  type AiFailureReason,
  type AiPurpose,
  type CallRequest,
  type CallResult,
} from "./client";

/**
 * 확장 X13 AI 기능의 공용 호출 (설계서 "AI 사용 설계 > 용도"의 확장 행).
 * 가명화 검사·시간 제한·오류 처리는 client.ts의 callClaude를 그대로 쓴다.
 */

/** ai_calls.purpose 값. DB 함수 ai_ext_* (20261218005000_ext_ai.sql)의 용도 이름과 같다. */
export type ExtAiPurpose =
  | "counsel_briefing"
  | "program_tagging"
  | "interview_questions"
  | "faq_assistant";

export const EXT_AI_PURPOSES: readonly ExtAiPurpose[] = [
  "counsel_briefing",
  "program_tagging",
  "interview_questions",
  "faq_assistant",
];

/** AI를 부르지 않고 대체 결과를 쓴 이유. no_input: 보낼 내용이 없어 부르지 않았다. */
export type ExtFailureReason = AiFailureReason | "no_input";

export type ExtCallRequest = Omit<CallRequest, "purpose"> & {
  purpose: ExtAiPurpose;
};

/**
 * callClaude는 AiPurpose(MVP 용도)만 받는다. 공용 파일 client.ts의 타입을 고치면 다른 확장과 겹치므로
 * 여기서 넓혀 넘긴다. purpose는 onCall 기록에만 쓰이고, 확장 기록은 ai_ext_finish가 맡는다.
 */
export function callExtClaude(
  req: ExtCallRequest,
  deps: AiDeps = {},
): Promise<CallResult> {
  return callClaude(
    { ...req, purpose: req.purpose as unknown as AiPurpose },
    deps,
  );
}

/** 응답 텍스트가 ```json 울타리로 감싸져 와도 읽는다. 읽지 못하면 undefined. */
export function parseJson(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  try {
    return JSON.parse(fenced ? fenced[1] : trimmed);
  } catch {
    return undefined;
  }
}
