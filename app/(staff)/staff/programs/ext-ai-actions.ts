"use server";

/**
 * 프로그램 자동 태깅 서버 액션 (확장 X13). 제안만 돌려준다. 폼에 적용·저장은 관리자가 한다(upsert_program).
 * 기능 스위치 ai_program_tagging, 하루 한도 ai.program_tagging_daily_limit. 관리자만.
 */
import { runReserved, type ReserveErrorCode } from "@/lib/ai/ext-quota";
import {
  suggestProgramTags,
  TAGGING_DESCRIPTION_MIN,
} from "@/lib/ai/program-tags";
import { CHECKIN_STAGE, JOB_CATEGORY, PROGRAM_TYPE } from "@/lib/codes";
import { loadAiExtQuota, reservationRpc } from "@/lib/data/ext-ai";
import { t, type MessageKey } from "@/lib/i18n";
import type { ActionState } from "@/lib/staff-core/action-state";
import { guardAction } from "@/lib/staff-ops/guard";

export interface TaggingStatus {
  enabled: boolean;
  remaining: number;
}

export interface TagSuggestionData {
  jobTags: string[];
  targetStages: string[];
  reason: string;
  remaining: number;
}

const errorKey = (code: ReserveErrorCode) =>
  `staff.ai.common.errors.${code}` as MessageKey;

/** 폼을 열 때 버튼을 보여 줄지 정한다. 관리자가 아니거나 스위치가 꺼져 있으면 null */
export async function programTaggingStatusAction(): Promise<TaggingStatus | null> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return null;
  const q = await loadAiExtQuota("program_tagging");
  return q?.enabled ? { enabled: true, remaining: q.remaining } : null;
}

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 2000;

export async function suggestProgramTagsAction(input: {
  title: string;
  type: string;
  description: string;
}): Promise<ActionState<TagSuggestionData>> {
  const g = await guardAction(["admin"]);
  if (!g.ok)
    return {
      status: "error",
      message: g.result.message ?? t("staff.ai.common.errors.forbidden"),
    };

  const title = String(input?.title ?? "")
    .trim()
    .slice(0, TITLE_MAX);
  const description = String(input?.description ?? "").trim();
  const type = String(input?.type ?? "");
  if (
    description.length < TAGGING_DESCRIPTION_MIN ||
    description.length > DESCRIPTION_MAX
  ) {
    return {
      status: "error",
      message: t("staff.ai.tagging.needDescription", {
        min: TAGGING_DESCRIPTION_MIN,
      }),
    };
  }

  const r = await runReserved(
    reservationRpc(g.supabase),
    "program_tagging",
    (deps) =>
      suggestProgramTags(
        {
          title,
          type: PROGRAM_TYPE.label(type) ?? "",
          description,
          jobOptions: JOB_CATEGORY.options,
          stageOptions: CHECKIN_STAGE.options,
          userId: g.user.id,
        },
        deps,
      ),
  );
  if (!r.ok) return { status: "error", message: t(errorKey(r.code)) };
  if (!r.result.aiGenerated)
    return { status: "error", message: t("staff.ai.tagging.failed") };
  return {
    status: "ok",
    message: t("staff.ai.tagging.lead"),
    data: { ...r.result.suggestion, remaining: r.remaining },
  };
}
