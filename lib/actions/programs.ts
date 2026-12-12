"use server";

/**
 * 졸업생 프로그램·신청 서버 액션. 상태 변경은 모두 신청 엔진 RPC로 한다 (supabase/migrations 주석의 인자·반환·오류).
 *
 * - 액션마다 requireRole(["graduate"])로 다시 확인한다 (서버 액션은 화면 밖에서도 직접 부를 수 있다).
 * - RPC는 멱등이다: 연타·새로 고침·여러 기기에서 같은 요청을 보내도 결과가 같다.
 * - 오류는 throw하지 않고 { ok: false, error: { code, detail } }로 돌려준다. 문구는 lib/programs/errors.ts.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import type { ActionResult } from "@/lib/programs/errors";
import { parseRpcError } from "@/lib/programs/errors";
import { APPEAL_REASON_MAX, isOwnEvidencePath } from "@/lib/programs/evidence";
import type { ApplicationResult, CancelResult } from "@/lib/programs/types";
import { isApplyBlocked } from "@/lib/data/ext-ops";
import {
  rateLimitedFor,
  type RateLimitAction,
} from "@/lib/security/rate-limit";
import { asRpcClient } from "@/lib/security/rpc";
import { createServerSupabaseClient } from "@/lib/supabase/server";

/** 점검 모드(X14)에서 신청 기능을 막았을 때 거절하는 RPC. DB 트리거도 신청 저장을 막는다 */
const MAINTENANCE_BLOCKED = new Set([
  "apply_to_program",
  "confirm_selection",
  "choose_between",
]);

const uuid = z.uuid();

function invalid<T>(): ActionResult<T> {
  return { ok: false, error: { code: "invalid_input", detail: null } };
}

/**
 * 계정당 속도 제한 (docs/security.md "계정당 요청 속도 제한"). settings security.rate_limits의 action 키.
 * 신청은 프로그램 id를 함께 넘겨 오픈 직후 반복 요청을 기록한다.
 */
type Limit = { action: RateLimitAction; subject?: string | null };

async function callRpc<T>(
  fn: string,
  args: Record<string, unknown>,
  limit: Limit,
): Promise<ActionResult<T>> {
  await requireRole(["graduate"]);
  if (MAINTENANCE_BLOCKED.has(fn) && (await isApplyBlocked()))
    return { ok: false, error: { code: "paused", detail: "maintenance" } };
  try {
    const supabase = await createServerSupabaseClient();
    const wait = await rateLimitedFor(
      asRpcClient(supabase),
      limit.action,
      limit.subject,
    );
    if (wait !== null)
      return {
        ok: false,
        error: { code: "rate_limited", detail: String(wait) },
      };
    const { data, error } = await supabase.rpc(fn, args);
    if (error) return { ok: false, error: parseRpcError(error) };
    return { ok: true, data: data as T };
  } catch (e) {
    // 서버에서 DB까지 연결이 끊긴 경우
    console.error(`[programs] ${fn} 호출 실패`, e);
    return { ok: false, error: { code: "network", detail: null } };
  }
}

/** 서버 시각(ms). 신청 화면 카운트다운 보정용 */
export async function getServerTime(): Promise<number> {
  return Date.now();
}

/** 관심 담기/빼기 (toggle_wishlist). 반환: {program_id, wished, wish_count} */
export async function toggleWishlistAction(
  programId: string,
): Promise<
  ActionResult<{ program_id: string; wished: boolean; wish_count: number }>
> {
  if (!uuid.safeParse(programId).success) return invalid();
  const result = await callRpc<{
    program_id: string;
    wished: boolean;
    wish_count: number;
  }>("toggle_wishlist", { p_program_id: programId }, { action: "wishlist" });
  if (result.ok) refresh();
  return result;
}

/**
 * 신청 (apply_to_program). 신청 화면이 담기 목록을 차례로 보내므로 여기서는 화면을 새로 고치지 않는다
 * (다 보낸 뒤 화면이 router.refresh()).
 */
export async function applyToProgramAction(
  programId: string,
): Promise<ActionResult<ApplicationResult>> {
  if (!uuid.safeParse(programId).success) return invalid();
  return callRpc<ApplicationResult>(
    "apply_to_program",
    { p_program_id: programId },
    { action: "apply", subject: programId },
  );
}

/** 신청 취소 (cancel_application). 늦은 취소·제한 여부를 함께 돌려준다 */
export async function cancelApplicationAction(
  applicationId: string,
): Promise<ActionResult<CancelResult>> {
  if (!uuid.safeParse(applicationId).success) return invalid();
  const result = await callRpc<CancelResult>(
    "cancel_application",
    { p_application_id: applicationId },
    { action: "default" },
  );
  if (result.ok) refresh();
  return result;
}

/** 참여 확정 (confirm_selection). schedule_conflict면 detail에 겹치는 신청 id */
export async function confirmSelectionAction(
  applicationId: string,
): Promise<ActionResult<ApplicationResult>> {
  if (!uuid.safeParse(applicationId).success) return invalid();
  const result = await callRpc<ApplicationResult>(
    "confirm_selection",
    { p_application_id: applicationId },
    { action: "default" },
  );
  if (result.ok) refresh();
  return result;
}

/** 일정이 겹치는 두 신청 중 하나 고르기 (choose_between) */
export async function chooseBetweenAction(
  keepId: string,
  dropId: string,
): Promise<ActionResult<{ keep: ApplicationResult; drop: CancelResult }>> {
  if (
    !uuid.safeParse(keepId).success ||
    !uuid.safeParse(dropId).success ||
    keepId === dropId
  )
    return invalid();
  const result = await callRpc<{ keep: ApplicationResult; drop: CancelResult }>(
    "choose_between",
    {
      p_keep_id: keepId,
      p_drop_id: dropId,
    },
    { action: "default" },
  );
  if (result.ok) refresh();
  return result;
}

/** "다음 회차 알림 받기" (request_next_round_alert). 여러 번 눌러도 1건 */
export async function requestNextRoundAlertAction(
  programId: string,
): Promise<
  ActionResult<{ program_id: string; series_id: string; requested: boolean }>
> {
  if (!uuid.safeParse(programId).success) return invalid();
  return callRpc(
    "request_next_round_alert",
    { p_program_id: programId },
    { action: "default" },
  );
}

/**
 * 불참 제한 이의 신청 (submit_appeal). 증빙 파일은 브라우저가 Storage에 먼저 올리고 경로만 넘긴다.
 * 경로는 본인 uid 폴더여야 한다 (RPC도 다시 확인한다).
 */
export async function submitAppealAction(input: {
  penaltyId: string;
  reason: string;
  filePath: string | null;
}): Promise<
  ActionResult<{
    appeal_id: string;
    penalty_id: string;
    status: string;
    file_url: string | null;
  }>
> {
  const user = await requireRole(["graduate"]);
  if (!uuid.safeParse(input.penaltyId).success) return invalid();
  const reason = (input.reason ?? "").trim();
  if (!reason)
    return { ok: false, error: { code: "reason_required", detail: null } };
  if (reason.length > APPEAL_REASON_MAX)
    return {
      ok: false,
      error: { code: "invalid_input", detail: "reason_too_long" },
    };
  if (input.filePath && !isOwnEvidencePath(user.id, input.filePath)) {
    return { ok: false, error: { code: "invalid_file", detail: null } };
  }
  const result = await callRpc<{
    appeal_id: string;
    penalty_id: string;
    status: string;
    file_url: string | null;
  }>(
    "submit_appeal",
    {
      p_penalty_id: input.penaltyId,
      p_reason: reason,
      p_file: input.filePath ?? null,
    },
    { action: "upload" },
  );
  if (result.ok) refresh();
  return result;
}
