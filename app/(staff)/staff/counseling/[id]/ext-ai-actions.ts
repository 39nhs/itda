"use server";

/**
 * 상담 전 브리핑 서버 액션 (확장 X13). 저장하지 않는다. 버튼을 눌렀을 때만 AI를 부른다(임의: 화면을 열 때마다
 * 부르지 않아 비용을 아낀다). 기능 스위치 ai_counsel_briefing, 하루 한도 ai.counsel_briefing_daily_limit.
 */
import { hasBriefingInput, writeCounselBriefing } from "@/lib/ai/briefing";
import { runReserved, type ReserveErrorCode } from "@/lib/ai/ext-quota";
import { loadCounselBriefingSource, reservationRpc } from "@/lib/data/ext-ai";
import { t, type MessageKey } from "@/lib/i18n";
import type { ActionState } from "@/lib/staff-core/action-state";
import { requireStaffForAction } from "@/lib/staff-core/rpc";
import { isUuid } from "@/lib/security/validation";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export interface CounselBriefingData {
  changes: string[];
  remaining: number;
}

const errorKey = (code: ReserveErrorCode | "not_found") =>
  `staff.ai.common.errors.${code}` as MessageKey;

export async function counselBriefingAction(
  sessionId: string,
): Promise<ActionState<CounselBriefingData>> {
  const auth = await requireStaffForAction();
  if (!auth.ok) {
    const code =
      auth.error.code === "not_authenticated" ? auth.error.code : "forbidden";
    return { status: "error", message: t(errorKey(code)) };
  }
  if (!isUuid(sessionId))
    return { status: "error", message: t(errorKey("not_found")) };

  const supabase = await createServerSupabaseClient();
  const source = await loadCounselBriefingSource(supabase, sessionId);
  if (!source) return { status: "error", message: t(errorKey("not_found")) };
  // 보낼 자료가 없으면 한도를 쓰지 않는다
  if (!hasBriefingInput(source.prompt))
    return { status: "error", message: t("staff.ai.briefing.noInput") };

  const r = await runReserved(
    reservationRpc(supabase),
    "counsel_briefing",
    (deps) =>
      writeCounselBriefing(
        {
          ...source.prompt,
          userId: auth.user.id,
          pii: {
            graduateName: source.graduateName ?? undefined,
            studentIds: source.studentNo ? [source.studentNo] : [],
          },
        },
        deps,
      ),
  );
  if (!r.ok) return { status: "error", message: t(errorKey(r.code)) };
  if (!r.result.aiGenerated)
    return { status: "error", message: t("staff.ai.briefing.failed") };
  return {
    status: "ok",
    message: t("staff.ai.briefing.changesTitle"),
    data: { changes: r.result.changes, remaining: r.remaining },
  };
}
