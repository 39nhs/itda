import "server-only";

/**
 * 가입·로그인·체크인 서버 액션이 함께 쓰는 서버 도우미.
 */
import { headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 메일 링크에 넣을 이 사이트의 주소. 서버 액션 요청의 Origin 머리말을 쓴다
 * (Next.js가 서버 액션의 Origin과 Host가 같은지 확인한다). 없으면 Host로 만든다.
 * Supabase Auth는 허용 목록(site_url, additional_redirect_urls)에 없는 주소로는 보내지 않는다.
 */
export async function requestOrigin(): Promise<string> {
  const h = await headers();
  const origin = h.get("origin");
  if (origin && /^https?:\/\/[^/\s]+$/.test(origin)) return origin;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto =
    h.get("x-forwarded-proto") ??
    (host.startsWith("localhost") || host.startsWith("127.")
      ? "http"
      : "https");
  return `${proto}://${host}`;
}

export type OnboardingEvent =
  "onboarding_step_viewed" | "onboarding_step_completed" | "checkin_started";

/**
 * 분석 이벤트 기록 (track_event RPC). 로그인한 사용자만 남길 수 있다.
 * 이벤트 기록이 실패해도 화면 흐름은 막지 않는다.
 */
export async function trackEvent(
  supabase: SupabaseClient,
  name: OnboardingEvent,
  props: Record<string, string | number | boolean | null>,
): Promise<void> {
  try {
    await supabase.rpc("track_event", { p_name: name, p_props: props });
  } catch {
    // 무시: 분석 이벤트는 사용자 흐름보다 덜 중요하다
  }
}
