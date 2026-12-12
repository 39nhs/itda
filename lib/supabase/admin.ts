import "server-only";

/**
 * service role 클라이언트. RLS를 건너뛰므로 서버 전용이다.
 *
 * - 브라우저 코드에서 import하면 `server-only`가 빌드를 멈춘다 (CLAUDE.md 금지 규칙).
 * - 예약 작업(app/api/cron), 명단 업로드처럼 사용자 세션 밖에서 도는 일에만 쓴다.
 * - 사용자 요청을 처리할 때는 `createServerSupabaseClient()`를 쓰고 RLS에 맡긴다.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseEnv } from "./env";

export function createServiceRoleClient(): SupabaseClient {
  const { url } = requireSupabaseEnv();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY가 없습니다. 서버 환경변수에만 넣으세요.",
    );
  }
  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
