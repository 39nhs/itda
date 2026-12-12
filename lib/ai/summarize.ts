import "server-only";
import { callClaude, type AiDeps, type AiFailureReason } from "./client";
import { checkDailyLimit, type DailyQuota } from "./limits";
import { buildSummaryPrompt, SUMMARY_JSON_SCHEMA } from "./prompts";
import {
  pseudonymize,
  restore,
  type PseudonymizeOptions,
} from "./pseudonymize";
import { parseNoteSummary, type NoteSummary } from "./validate";

export interface SummarizeNoteInput extends PseudonymizeOptions {
  /** 상담사가 붙여넣은 메모 원문. */
  note: string;
  /** 호출한 상담사 id (ai_calls.user_id). */
  userId: string | null;
  /** 넘기면 한도를 넘었을 때 호출하지 않는다. */
  quota?: DailyQuota;
}

export type SummarizeNoteResult =
  | { summary: NoteSummary; aiGenerated: true; model: string }
  /** 요약 없이 메모만 저장한다. 나중에 "다시 요약"을 누를 수 있다. */
  | { summary: null; aiGenerated: false; fallbackReason: AiFailureReason };

const SUMMARY_MAX_TOKENS = 8000;

/**
 * 상담 메모 요약 초안. 저장은 하지 않는다. 상담사가 확인·수정한 뒤 저장한다.
 * 예외를 던지지 않는다.
 */
export async function summarizeNote(
  input: SummarizeNoteInput,
  deps: AiDeps = {},
): Promise<SummarizeNoteResult> {
  const fail = (fallbackReason: AiFailureReason): SummarizeNoteResult => ({
    summary: null,
    aiGenerated: false,
    fallbackReason,
  });

  try {
    if (input.quota && !checkDailyLimit(input.quota).allowed)
      return fail("daily_limit");

    // 대응표는 이 함수 안에서만 산다.
    const { masked, mapping } = pseudonymize(input.note, input);
    const prompt = buildSummaryPrompt(masked);

    const res = await callClaude(
      {
        purpose: "note_summary",
        userId: input.userId,
        system: prompt.system,
        user: prompt.user,
        maxTokens: SUMMARY_MAX_TOKENS,
        format: { type: "json_schema", schema: { ...SUMMARY_JSON_SCHEMA } },
        piiGuard: input,
      },
      deps,
    );
    if (!res.ok) return fail(res.reason);

    const parsed = parseNoteSummary(res.text);
    if (!parsed) return fail("invalid_response");

    return {
      summary: {
        summary: parsed.summary.map((s) => restore(s, mapping)),
        next_actions: parsed.next_actions.map((s) => restore(s, mapping)),
        follow_up_days: parsed.follow_up_days,
      },
      aiGenerated: true,
      model: res.model,
    };
  } catch {
    return fail("api_error");
  }
}
