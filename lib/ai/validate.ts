import "server-only";
import { z } from "zod";

/**
 * 응답 검증 (계획서 "AI 처리 흐름" 5번). 형식이나 길이가 맞지 않으면 null을 돌려주고,
 * 호출하는 쪽이 대체 결과를 쓴다. 길이 숫자는 화면 배치 기준으로 임의로 정한 값이다.
 */
export const SUMMARY_LINE_MAX = 120;
export const NEXT_ACTION_MAX = 100;
export const FOLLOW_UP_DAYS_MAX = 90;
/** 추천 이유: "40자 안팎". 너무 짧거나 길면 템플릿 문장을 쓴다. */
export const REASON_MIN = 10;
export const REASON_MAX = 60;

/** AI 출력에 나오면 안 되는 판단 표현. */
const JUDGMENT =
  /(합격|불합격|선발|탈락)\s*(가능성|확률|예상|전망|가능|어려)|위험도|위험군/;
/** 졸업생 화면에 쓰지 않는 말 (CLAUDE.md 규칙). */
const GRADUATE_BANNED = /미취업|위험도/;

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !s.includes("\n"), "한 줄이어야 합니다")
    .refine((s) => !JUDGMENT.test(s), "판단 표현이 들어 있습니다");

export const noteSummarySchema = z.object({
  summary: z.array(line(SUMMARY_LINE_MAX)).min(1).max(3),
  next_actions: z.array(line(NEXT_ACTION_MAX)).min(1).max(3),
  follow_up_days: z.number().int().min(1).max(FOLLOW_UP_DAYS_MAX),
});

export type NoteSummary = z.infer<typeof noteSummarySchema>;

export function parseNoteSummary(raw: string): NoteSummary | null {
  let data: unknown;
  try {
    data = JSON.parse(stripCodeFence(raw));
  } catch {
    return null;
  }
  const result = noteSummarySchema.safeParse(data);
  return result.success ? result.data : null;
}

export const recommendationReasonSchema = z
  .string()
  .transform((s) =>
    s
      .trim()
      .replace(/^["'“”‘’「」]+|["'“”‘’「」]+$/g, "")
      .trim(),
  )
  .pipe(
    z
      .string()
      .min(REASON_MIN)
      .max(REASON_MAX)
      .refine((s) => !/[\r\n]/.test(s), "한 문장이어야 합니다")
      // 문장 끝 부호가 중간에 또 있으면 두 문장 이상이다.
      .refine((s) => !/[.!?。][\s]*\S/.test(s), "한 문장이어야 합니다")
      .refine((s) => !GRADUATE_BANNED.test(s), "쓰지 않는 말이 들어 있습니다")
      .refine((s) => !JUDGMENT.test(s), "판단 표현이 들어 있습니다")
      .refine((s) => !/\[[^\]]*\d\]/.test(s), "자리표시자가 남아 있습니다"),
  );

export function parseRecommendationReason(raw: string): string | null {
  const result = recommendationReasonSchema.safeParse(raw);
  return result.success ? result.data : null;
}

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  return fenced ? fenced[1] : trimmed;
}
