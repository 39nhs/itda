"use server";

/**
 * 외부 연동 서버 액션 (확장 X2·X9).
 * - setNotifyChannelAction: 졸업생 알림 받는 방법 (RPC set_notify_channel, 같은 값이면 그대로)
 * - startSsoLoginAction: 학교 통합로그인 시작 (Supabase Auth signInWithSSO → 학교 로그인 화면으로 이동)
 */
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { safeNextPath } from "@/lib/onboarding/safe-next";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSsoLoginEnabled } from "./data";
import {
  isNotifyChannel,
  notifyChannelErrorMessage,
  type NotifyChannel,
} from "./notify-channel";
import { ssoConfigFromEnv, ssoRedirectTo, ssoSignInParams } from "./sso";

export type NotifyChannelResult =
  { ok: true; channel: NotifyChannel } | { ok: false; message: string };

export async function setNotifyChannelAction(
  channel: string,
): Promise<NotifyChannelResult> {
  await requireRole(["graduate"], "/settings");
  if (!isNotifyChannel(channel))
    return { ok: false, message: notifyChannelErrorMessage(null) };
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("set_notify_channel", {
    p_channel: channel,
  });
  if (error)
    return { ok: false, message: notifyChannelErrorMessage(error.message) };
  refresh();
  const saved = (data as { channel?: unknown } | null)?.channel;
  return { ok: true, channel: isNotifyChannel(saved) ? saved : channel };
}

/** 로그인 화면의 학교 통합로그인 버튼. 꺼져 있거나 실패하면 /login?error=sso 로 돌아간다 */
export async function startSsoLoginAction(form: FormData): Promise<void> {
  const config = ssoConfigFromEnv();
  if (!config || !(await isSsoLoginEnabled())) redirect("/login?error=sso");
  const next = safeNextPath(
    typeof form.get("next") === "string" ? String(form.get("next")) : null,
  );
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signInWithSSO(
    ssoSignInParams(
      config,
      ssoRedirectTo(
        process.env.APP_URL?.trim() || "http://localhost:3000",
        next,
      ),
    ),
  );
  if (error || !data?.url) redirect("/login?error=sso");
  redirect(data.url);
}
