"use server";

/**
 * 상담 예약 서버 액션. 상태 변경은 RPC(book_counseling, cancel_counseling)가 하고,
 * 여기서는 로그인·역할을 확인하고 입력을 검사한 뒤 오류 코드를 화면 문구로 바꾼다.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { getT } from "@/lib/i18n-server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  COUNSELING_CHANNELS,
  COUNSELING_KINDS,
  type BookingResult,
} from "@/lib/support/counsel";
import {
  errorResult,
  invalidResult,
  type ActionResult,
} from "@/lib/support/errors";

const QUESTION_MAX = 200;

const bookInput = z.object({
  /** null이면 "오늘 연락드릴게요" 모드 (위험도 긴급, RPC가 판단) */
  slotId: z.uuid().nullable(),
  channel: z.enum(COUNSELING_CHANNELS).nullable(),
  kind: z.enum(COUNSELING_KINDS).nullable(),
  question: z.string().trim().max(QUESTION_MAX).nullable(),
});

export type BookCounselingInput = z.input<typeof bookInput>;

export async function bookCounselingAction(
  input: BookCounselingInput,
): Promise<ActionResult<BookingResult>> {
  await requireRole(["graduate"], "/counsel");
  const t = await getT();
  const parsed = bookInput.safeParse(input);
  if (!parsed.success) return invalidResult(undefined, undefined, t);
  const { slotId, channel, kind, question } = parsed.data;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("book_counseling", {
    p_slot_id: slotId,
    p_channel: channel,
    p_question: question || null,
    p_kind: kind,
  });
  if (error) {
    // 다른 사람이 먼저 잡았거나 마감된 시간은 목록에서 빼 준다
    if (error.message === "slot_taken" || error.message === "booking_closed")
      refresh();
    return errorResult(error, t);
  }
  refresh();
  return { ok: true, data: data as BookingResult };
}

export async function cancelCounselingAction(
  sessionId: string,
): Promise<ActionResult<{ status: string; late: boolean }>> {
  await requireRole(["graduate"], "/counsel");
  const t = await getT();
  const id = z.uuid().safeParse(sessionId);
  if (!id.success) return invalidResult(undefined, undefined, t);

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("cancel_counseling", {
    p_session_id: id.data,
  });
  if (error) return errorResult(error, t);
  refresh();
  const r = data as { status: string; late: boolean };
  return { ok: true, data: { status: r.status, late: r.late } };
}
