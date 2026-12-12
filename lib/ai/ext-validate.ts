import "server-only";
import { z } from "zod";
import { parseJson } from "./ext-call";
import { INTERVIEW_QUESTION_COUNT } from "./ext-prompts";

/**
 * 확장 X13 AI 응답 검증 (계획서 "AI 처리 흐름" 5번). 형식·길이·금지 표현이 맞지 않으면 null을 돌려주고
 * 호출한 쪽이 대체 결과를 쓴다. 길이 숫자는 화면 배치 기준으로 정한 임의 값이다.
 */
export const BRIEFING_LINE_MAX = 120;
export const TAG_REASON_MAX = 100;
export const TAG_MAX = 3;
export const INTERVIEW_QUESTION_MAX = 150;
export const INTERVIEW_POINT_MAX = 100;
export const FAQ_ANSWER_MAX = 300;
export const FAQ_SOURCES_MAX = 3;

/** AI 출력에 나오면 안 되는 판단 표현 (validate.ts와 같은 기준). */
const JUDGMENT =
  /(합격|불합격|선발|탈락)\s*(가능성|확률|예상|전망|가능|어려)|위험도|위험군/;
/** 졸업생 화면에 쓰지 않는 말 (설계서 문구 가이드). */
const GRADUATE_BANNED = /미취업|위험도|위험군|취약|관리\s?대상/;
/** 되돌리지 못한 자리표시자 ([전화1] 등). 졸업생 화면 출력에는 남으면 안 된다. */
const PLACEHOLDER = /\[[^\]]*\d\]/;

const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\r\n]/.test(s), "한 줄이어야 합니다")
    .refine((s) => !JUDGMENT.test(s), "판단 표현이 들어 있습니다");

const graduateLine = (max: number) =>
  oneLine(max)
    .refine((s) => !GRADUATE_BANNED.test(s), "쓰지 않는 말이 들어 있습니다")
    .refine((s) => !PLACEHOLDER.test(s), "자리표시자가 남아 있습니다");

function parseWith<T>(schema: z.ZodType<T>, raw: string): T | null {
  const data = parseJson(raw);
  if (data === undefined) return null;
  const result = schema.safeParse(data);
  return result.success ? result.data : null;
}

// ─────────────── 상담 전 브리핑 ───────────────

export const briefingSchema = z.object({
  changes: z.array(oneLine(BRIEFING_LINE_MAX)).min(1).max(3),
});

export type Briefing = z.infer<typeof briefingSchema>;

export function parseBriefing(raw: string): Briefing | null {
  return parseWith(briefingSchema, raw);
}

// ─────────────── 프로그램 자동 태깅 ───────────────

export interface TagSuggestion {
  jobTags: string[];
  targetStages: string[];
  reason: string;
}

/** 목록에 있는 코드만, 중복 없이, 최대 TAG_MAX개. 하나도 남지 않으면 실패로 본다. */
export function parseTagSuggestion(
  raw: string,
  allowed: { jobs: readonly string[]; stages: readonly string[] },
): TagSuggestion | null {
  const schema = z.object({
    job_tags: z.array(z.string()).max(12),
    target_stages: z.array(z.string()).max(5),
    reason: oneLine(TAG_REASON_MAX),
  });
  const parsed = parseWith(schema, raw);
  if (!parsed) return null;
  const pick = (values: string[], ok: readonly string[]) => {
    // 목록 밖 코드가 하나라도 있으면 지어낸 것으로 보고 전체를 버린다
    if (values.some((v) => !ok.includes(v))) return null;
    return [...new Set(values)].slice(0, TAG_MAX);
  };
  const jobTags = pick(parsed.job_tags, allowed.jobs);
  const targetStages = pick(parsed.target_stages, allowed.stages);
  if (!jobTags || !targetStages) return null;
  if (jobTags.length === 0 && targetStages.length === 0) return null;
  return { jobTags, targetStages, reason: parsed.reason };
}

// ─────────────── 면접 예상 질문 ───────────────

export const interviewSchema = z.object({
  questions: z
    .array(
      z.object({
        question: graduateLine(INTERVIEW_QUESTION_MAX),
        points: z.array(graduateLine(INTERVIEW_POINT_MAX)).min(1).max(3),
      }),
    )
    .length(INTERVIEW_QUESTION_COUNT),
});

export type InterviewQuestions = z.infer<typeof interviewSchema>["questions"];

export function parseInterviewQuestions(
  raw: string,
): InterviewQuestions | null {
  const parsed = parseWith(interviewSchema, raw);
  if (!parsed) return null;
  const seen = new Set(parsed.questions.map((q) => q.question));
  // 같은 질문을 되풀이하면 10개를 채운 것으로 보지 않는다
  return seen.size === parsed.questions.length ? parsed.questions : null;
}

// ─────────────── 자주 묻는 질문 도우미 ───────────────

export type FaqAnswer =
  { found: true; faqIds: string[]; answer: string } | { found: false };

const NUMBER = /\d+(?:\.\d+)?/g;

/**
 * FAQ 목록만 근거로 답했는지 확인한다.
 * - found = true면 목록에 있는 FAQ id를 1~3개 인용해야 한다. 목록 밖 id가 하나라도 있으면 버린다.
 * - 답에 나온 숫자는 인용한 FAQ 답에 있는 숫자여야 한다 (목록 밖 규칙을 지어내지 않게).
 * - found = false면 상담 예약 안내로 넘긴다.
 * 형식이 맞지 않으면 null (호출한 쪽이 상담 예약 안내를 쓴다).
 */
export function parseFaqAnswer(
  raw: string,
  faq: readonly { id: string; answer: string }[],
): FaqAnswer | null {
  const schema = z.object({
    found: z.boolean(),
    faq_ids: z.array(z.string()).max(12),
    answer: z.string(),
  });
  const parsed = parseWith(schema, raw);
  if (!parsed) return null;
  if (!parsed.found) return { found: false };

  const byId = new Map(faq.map((f) => [f.id, f.answer]));
  const ids = [...new Set(parsed.faq_ids)];
  if (ids.length === 0 || ids.length > FAQ_SOURCES_MAX) return null;
  if (ids.some((id) => !byId.has(id))) return null;

  const answer = graduateLine(FAQ_ANSWER_MAX).safeParse(
    parsed.answer.replace(/\s*\n+\s*/g, " "),
  );
  if (!answer.success) return null;

  const allowedNumbers = new Set(
    ids.flatMap((id) => byId.get(id)?.match(NUMBER) ?? []),
  );
  const used = answer.data.match(NUMBER) ?? [];
  if (used.some((n) => !allowedNumbers.has(n))) return null;

  return { found: true, faqIds: ids, answer: answer.data };
}
