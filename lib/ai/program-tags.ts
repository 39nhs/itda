import "server-only";
import type { AiDeps } from "./client";
import { callExtClaude, type ExtFailureReason } from "./ext-call";
import {
  buildTaggingPrompt,
  taggingJsonSchema,
  type TaggingPromptInput,
} from "./ext-prompts";
import { parseTagSuggestion, type TagSuggestion } from "./ext-validate";
import { pseudonymize } from "./pseudonymize";

/**
 * 프로그램 자동 태깅 (설계서 "AI 사용 설계 > 용도": 프로그램 안내문 → 직무 태그·대상 단계 제안, 관리자가 확인,
 * 실패 시 수동 태깅). 제안만 돌려준다. 폼에 적용하고 저장하는 것은 관리자가 한다. 예외를 던지지 않는다.
 */
export interface ProgramTagInput extends TaggingPromptInput {
  userId: string | null;
}

export type ProgramTagResult =
  | { suggestion: TagSuggestion; aiGenerated: true; model: string }
  /** 관리자가 직접 고른다 */
  | { suggestion: null; aiGenerated: false; fallbackReason: ExtFailureReason };

/** 안내문이 이보다 짧으면 근거가 부족해 부르지 않는다 (임의 값) */
export const TAGGING_DESCRIPTION_MIN = 20;
const TAGGING_MAX_TOKENS = 2000;

export async function suggestProgramTags(
  input: ProgramTagInput,
  deps: AiDeps = {},
): Promise<ProgramTagResult> {
  const fail = (fallbackReason: ExtFailureReason): ProgramTagResult => ({
    suggestion: null,
    aiGenerated: false,
    fallbackReason,
  });
  try {
    if (input.description.trim().length < TAGGING_DESCRIPTION_MIN)
      return fail("no_input");

    // 안내문에 담당자 연락처가 들어 있을 수 있다. 태그 코드만 받으므로 되돌릴 필요는 없다.
    const mask = (s: string) => pseudonymize(s).masked;
    const prompt = buildTaggingPrompt({
      ...input,
      title: mask(input.title),
      description: mask(input.description),
    });

    const res = await callExtClaude(
      {
        purpose: "program_tagging",
        userId: input.userId,
        system: prompt.system,
        user: prompt.user,
        maxTokens: TAGGING_MAX_TOKENS,
        format: { type: "json_schema", schema: taggingJsonSchema(input) },
      },
      deps,
    );
    if (!res.ok) return fail(res.reason);

    const suggestion = parseTagSuggestion(res.text, {
      jobs: input.jobOptions.map((o) => o.value),
      stages: input.stageOptions.map((o) => o.value),
    });
    if (!suggestion) return fail("invalid_response");
    return { suggestion, aiGenerated: true, model: res.model };
  } catch {
    return fail("api_error");
  }
}
