import "server-only";
import type { AiDeps } from "./client";
import { callExtClaude, type ExtFailureReason } from "./ext-call";
import { buildFaqPrompt, faqJsonSchema } from "./ext-prompts";
import { parseFaqAnswer } from "./ext-validate";
import { pseudonymize, type PseudonymizeOptions } from "./pseudonymize";

/**
 * 자주 묻는 질문 도우미 (설계서 "AI 사용 설계 > 용도"와 "졸업생 FAQ").
 * - 설계서 FAQ 목록만 근거로 답한다. 응답은 근거 FAQ id를 반드시 인용해야 하고, 목록 밖 id·숫자가 있으면 버린다.
 * - 목록에 없는 질문, 검증 실패, AI 장애는 모두 상담 예약 안내로 넘긴다 (설계서 "실패 시: 상담 연결").
 * 예외를 던지지 않는다.
 */
export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
}

export interface FaqAssistantInput {
  question: string;
  faq: readonly FaqEntry[];
  userId: string | null;
  /** 질문에 들어 있을 수 있는 본인 이름·학번 */
  pii?: PseudonymizeOptions;
}

export type FaqAssistantResult =
  | {
      kind: "answer";
      answer: string;
      /** 근거 FAQ (인용 순서대로). 화면에서 원문 링크로 보여 준다 */
      sources: FaqEntry[];
      aiGenerated: true;
      model: string;
    }
  | {
      /** 상담 예약 안내 */
      kind: "counsel";
      aiGenerated: false;
      /** not_in_faq: AI가 목록에 답이 없다고 했다 */
      reason: ExtFailureReason | "not_in_faq";
    };

/** 질문 길이 한도 (임의 값) */
export const FAQ_QUESTION_MAX = 200;
const FAQ_MAX_TOKENS = 2000;

export async function answerFaqQuestion(
  input: FaqAssistantInput,
  deps: AiDeps = {},
): Promise<FaqAssistantResult> {
  const counsel = (
    reason: ExtFailureReason | "not_in_faq",
  ): FaqAssistantResult => ({ kind: "counsel", aiGenerated: false, reason });
  try {
    const question = input.question.trim();
    if (!question || question.length > FAQ_QUESTION_MAX || !input.faq.length)
      return counsel("no_input");

    const { masked } = pseudonymize(question, input.pii);
    const prompt = buildFaqPrompt({ question: masked, faq: input.faq });

    const res = await callExtClaude(
      {
        purpose: "faq_assistant",
        userId: input.userId,
        system: prompt.system,
        user: prompt.user,
        maxTokens: FAQ_MAX_TOKENS,
        format: {
          type: "json_schema",
          schema: faqJsonSchema(input.faq.map((f) => f.id)),
        },
        piiGuard: input.pii,
      },
      deps,
    );
    if (!res.ok) return counsel(res.reason);

    const parsed = parseFaqAnswer(res.text, input.faq);
    if (!parsed) return counsel("invalid_response");
    if (!parsed.found) return counsel("not_in_faq");

    const byId = new Map(input.faq.map((f) => [f.id, f]));
    return {
      kind: "answer",
      answer: parsed.answer,
      sources: parsed.faqIds.flatMap((id) => {
        const f = byId.get(id);
        return f ? [f] : [];
      }),
      aiGenerated: true,
      model: res.model,
    };
  } catch {
    return counsel("api_error");
  }
}
