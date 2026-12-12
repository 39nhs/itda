import "server-only";

/**
 * 외부 연동 화면의 DB 읽기 (확장 X2·X9·X10).
 * - 졸업생 설정 화면·관리자 연동 상태 화면: 요청한 사용자의 세션으로 읽는다 (RPC 안에서 역할 확인).
 * - 로그인 화면의 SSO 버튼: 로그인 전이라 세션이 없으므로 서버에서 service role로 스위치만 읽는다
 *   (새 함수를 anon에게 열지 않기 위해). 환경변수가 없으면 DB를 부르지 않는다.
 */
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { parseMyNotifyChannel, type MyNotifyChannel } from "./notify-channel";
import { ssoConfigFromEnv } from "./sso";

export type IntegrationSwitches = {
  kakao_alimtalk: boolean;
  sso_login: boolean;
  academic_roster_sync: boolean;
  work24_jobs: boolean;
};

export function parseSwitches(raw: unknown): IntegrationSwitches {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  return {
    kakao_alimtalk: r.kakao_alimtalk === true,
    sso_login: r.sso_login === true,
    academic_roster_sync: r.academic_roster_sync === true,
    work24_jobs: r.work24_jobs === true,
  };
}

/** 졸업생: 내 알림 받는 방법. 읽지 못하면 null (화면에서 구역을 숨긴다) */
export async function getMyNotifyChannel(): Promise<MyNotifyChannel | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("my_notify_channel");
  if (error) return null;
  return parseMyNotifyChannel(data);
}

/** 관리자: 연동 스위치 (RPC가 관리자만 허용) */
export async function getIntegrationSwitches(): Promise<IntegrationSwitches> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("integration_switches");
  if (error) throw new Error(`integration_switches: ${error.message}`);
  return parseSwitches(data);
}

/** 로그인 화면: SSO 버튼을 보일지 (환경변수 + 스위치 sso_login). 실패하면 숨긴다 */
export async function isSsoLoginEnabled(): Promise<boolean> {
  if (!ssoConfigFromEnv() || !isSupabaseConfigured()) return false;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return false;
  try {
    const { data, error } = await createServiceRoleClient().rpc(
      "integration_switches",
    );
    if (error) return false;
    return parseSwitches(data).sso_login;
  } catch {
    return false;
  }
}
