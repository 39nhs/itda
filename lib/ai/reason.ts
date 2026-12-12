import "server-only";
import { callClaude, type AiDeps, type AiFailureReason } from "./client";
import { checkDailyLimit, type DailyQuota } from "./limits";
import { buildReasonPrompt, type ReasonPromptInput } from "./prompts";
import { pseudonymize, type PseudonymizeOptions } from "./pseudonymize";
import { parseRecommendationReason } from "./validate";

export interface RecommendationReasonInput extends ReasonPromptInput {
  /** 실패 시 쓸 규칙 기반 템플릿 문장 (일치한 요소를 이어 붙인 문장). */
  fallbackText: string;
  /** 추천을 받는 졸업생 계정 id (ai_calls.user_id). */
  userId: string | null;
  quota?: DailyQuota;
  /** 체크인 자유 입력에 섞였을 수 있는 졸업생 이름·학번. */
  pii?: PseudonymizeOptions;
}

export type RecommendationReasonResult =
  | { text: string; aiGenerated: true; model: string }
  | { text: string; aiGenerated: false; fallbackReason: AiFailureReason };

const REASON_MAX_TOKENS = 4000;

/**
 * 추천 이유 한 문장. 실패하면 호출자가 넘긴 템플릿 문장을 그대로 돌려준다.
 * 캐시는 호출하는 쪽이 recommendationReasonCacheKey로 확인한 뒤 부른다.
 */
export async function writeRecommendationReason(
  input: RecommendationReasonInput,
  deps: AiDeps = {},
): Promise<RecommendationReasonResult> {
  const fail = (
    fallbackReason: AiFailureReason,
  ): RecommendationReasonResult => ({
    text: input.fallbackText,
    aiGenerated: false,
    fallbackReason,
  });

  try {
    if (input.quota && !checkDailyLimit(input.quota).allowed)
      return fail("daily_limit");

    const mask = (s: string) => pseudonymize(s, input.pii).masked;
    const prompt = buildReasonPrompt({
      jobs: input.jobs.map(mask),
      stage: mask(input.stage),
      needs: input.needs?.map(mask),
      programTitle: mask(input.programTitle),
      programType: mask(input.programType),
      matchedFactors: input.matchedFactors.map(mask),
    });

    const res = await callClaude(
      {
        purpose: "recommendation_reason",
        userId: input.userId,
        system: prompt.system,
        user: prompt.user,
        maxTokens: REASON_MAX_TOKENS,
        piiGuard: input.pii,
      },
      deps,
    );
    if (!res.ok) return fail(res.reason);

    const text = parseRecommendationReason(res.text);
    if (!text) return fail("invalid_response");
    return { text, aiGenerated: true, model: res.model };
  } catch {
    return fail("api_error");
  }
}
