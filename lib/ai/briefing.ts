import "server-only";
import type { AiDeps } from "./client";
import { callExtClaude, type ExtFailureReason } from "./ext-call";
import {
  BRIEFING_JSON_SCHEMA,
  buildBriefingPrompt,
  type BriefingPromptInput,
} from "./ext-prompts";
import { parseBriefing } from "./ext-validate";
import {
  pseudonymize,
  restore,
  type PseudonymizeOptions,
} from "./pseudonymize";

/**
 * 상담 전 브리핑 (설계서 "AI 사용 설계 > 용도": 최근 체크인 3회, 상담 요약, 신청 이력 → "지난 상담 이후 바뀐 점"
 * 3줄, 실패 시 타임라인만 표시). 저장하지 않는다. 예외를 던지지 않는다.
 *
 * 체크인의 마음 상태·자유 메모는 넣지 않는다(임의). 위기 판단에는 AI를 쓰지 않는다는 설계서 원칙을 따른다.
 */
export interface CounselBriefingInput extends BriefingPromptInput {
  /** 호출한 상담사 id */
  userId: string | null;
  /** 상담 요약에 남아 있을 수 있는 졸업생 이름·학번 */
  pii?: PseudonymizeOptions;
}

export type CounselBriefingResult =
  | { changes: string[]; aiGenerated: true; model: string }
  /** 화면은 타임라인만 보여 준다 */
  | { changes: null; aiGenerated: false; fallbackReason: ExtFailureReason };

const BRIEFING_MAX_TOKENS = 4000;

/** 보낼 자료가 하나도 없으면 부르지 않는다 */
export function hasBriefingInput(input: BriefingPromptInput): boolean {
  return (
    input.checkins.length > 0 ||
    input.applications.length > 0 ||
    (input.lastCounseling?.summary.length ?? 0) > 0
  );
}

export async function writeCounselBriefing(
  input: CounselBriefingInput,
  deps: AiDeps = {},
): Promise<CounselBriefingResult> {
  const fail = (fallbackReason: ExtFailureReason): CounselBriefingResult => ({
    changes: null,
    aiGenerated: false,
    fallbackReason,
  });
  try {
    if (!hasBriefingInput(input)) return fail("no_input");

    // 대응표는 한 요청 안에서만 쓴다. 여러 칸이 같은 자리표시자를 쓰도록 한 번에 가명화한다.
    const joined = JSON.stringify({
      lastCounseling: input.lastCounseling,
      checkins: input.checkins,
      applications: input.applications,
    });
    const { masked, mapping } = pseudonymize(joined, input.pii);
    const maskedInput = JSON.parse(masked) as BriefingPromptInput;
    const prompt = buildBriefingPrompt(maskedInput);

    const res = await callExtClaude(
      {
        purpose: "counsel_briefing",
        userId: input.userId,
        system: prompt.system,
        user: prompt.user,
        maxTokens: BRIEFING_MAX_TOKENS,
        format: { type: "json_schema", schema: { ...BRIEFING_JSON_SCHEMA } },
        piiGuard: input.pii,
      },
      deps,
    );
    if (!res.ok) return fail(res.reason);

    const parsed = parseBriefing(res.text);
    if (!parsed) return fail("invalid_response");
    return {
      changes: parsed.changes.map((line) => restore(line, mapping)),
      aiGenerated: true,
      model: res.model,
    };
  } catch {
    return fail("api_error");
  }
}
