"use server";

/** 앱 안 알림함 읽음 처리 (mark_notifications_read RPC, 20261216003000) */
import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { getT } from "@/lib/i18n-server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  errorResult,
  invalidResult,
  type ActionResult,
} from "@/lib/support/errors";

const MAX_IDS = 500;

const idsInput = z.array(z.uuid()).max(MAX_IDS).nullable();

/** ids가 null이면 내 안 읽은 알림 전부 */
export async function markNotificationsReadAction(
  ids: string[] | null,
): Promise<ActionResult<{ unread: number }>> {
  await requireRole(["graduate"], "/notifications");
  const t = await getT();
  const parsed = idsInput.safeParse(ids);
  if (!parsed.success) return invalidResult(undefined, undefined, t);

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("mark_notifications_read", {
    p_ids: parsed.data,
  });
  if (error) return errorResult(error, t);
  refresh();
  return { ok: true, data: { unread: (data as { unread: number }).unread } };
}
