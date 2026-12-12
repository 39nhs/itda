import "server-only";
import { JOB_CATEGORY } from "@/lib/codes";
import type { AiDeps } from "./client";
import { callExtClaude, type ExtFailureReason } from "./ext-call";
import {
  buildInterviewPrompt,
  INTERVIEW_JSON_SCHEMA,
  type InterviewPromptInput,
} from "./ext-prompts";
import {
  parseInterviewQuestions,
  type InterviewQuestions,
} from "./ext-validate";
import { pseudonymize, type PseudonymizeOptions } from "./pseudonymize";

/**
 * 면접 예상 질문 (설계서 "AI 사용 설계 > 용도": 지원 직무·프로그램 설명 → 질문 10개와 답변 포인트).
 * 설계서의 "실패 시" 칸은 "–"(대체 결과 없음)라서, 실패하면 질문 없이 안내 문구만 보여 준다.
 * 저장하지 않는다. 예외를 던지지 않는다.
 */
export interface InterviewQuestionsInput extends InterviewPromptInput {
  /** 요청한 졸업생 id */
  userId: string | null;
  /** 프로그램 설명에 섞였을 수 있는 이름 (요청한 졸업생 이름 등) */
  pii?: PseudonymizeOptions;
}

export type InterviewQuestionsResult =
  | { questions: InterviewQuestions; aiGenerated: true; model: string }
  | { questions: null; aiGenerated: false; fallbackReason: ExtFailureReason };

const INTERVIEW_MAX_TOKENS = 8000;

/**
 * 지원 직무 (라벨, 최대 3개): 희망 직무 중 프로그램 직무 태그와 겹치는 것 → 없으면 프로그램 태그 → 없으면 희망 직무.
 */
export function pickInterviewJobs(
  desired: readonly string[],
  programTags: readonly string[],
): string[] {
  const both = desired.filter((j) => programTags.includes(j));
  const codes = both.length ? both : programTags.length ? programTags : desired;
  return [...new Set(codes)].slice(0, 3).map((c) => JOB_CATEGORY.label(c) ?? c);
}

export async function writeInterviewQuestions(
  input: InterviewQuestionsInput,
  deps: AiDeps = {},
): Promise<InterviewQuestionsResult> {
  const fail = (
    fallbackReason: ExtFailureReason,
  ): InterviewQuestionsResult => ({
    questions: null,
    aiGenerated: false,
    fallbackReason,
  });
  try {
    if (!input.programTitle.trim()) return fail("no_input");

    // 졸업생 화면에 보일 글이라 자리표시자를 되돌리지 않는다. 남아 있으면 검증에서 실패로 본다.
    const mask = (s: string) => pseudonymize(s, input.pii).masked;
    const prompt = buildInterviewPrompt({
      jobs: input.jobs.map(mask),
      programTitle: mask(input.programTitle),
      programType: mask(input.programType),
      orgName: input.orgName ? mask(input.orgName) : null,
      description: mask(input.description),
    });

    const res = await callExtClaude(
      {
        purpose: "interview_questions",
        userId: input.userId,
        system: prompt.system,
        user: prompt.user,
        maxTokens: INTERVIEW_MAX_TOKENS,
        format: { type: "json_schema", schema: { ...INTERVIEW_JSON_SCHEMA } },
        piiGuard: input.pii,
      },
      deps,
    );
    if (!res.ok) return fail(res.reason);

    const questions = parseInterviewQuestions(res.text);
    if (!questions) return fail("invalid_response");
    return { questions, aiGenerated: true, model: res.model };
  } catch {
    return fail("api_error");
  }
}
