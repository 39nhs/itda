import "server-only";
/**
 * 운영 환경의 예약 작업 의존성: service role 클라이언트, Resend 발송기, 추천 이유 AI.
 * 서버 경로와 관리자 서버 액션이 함께 쓴다.
 */
import { createErasureBackend } from "@/lib/security/erasure";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { createResendSender, senderConfigFromEnv } from "@/lib/notify/resend";
import { jobDbFromSupabase } from "./db";
import { fillRecommendationReasons } from "./recommendation-reasons";
import type { JobDeps } from "./run";

/** 메일 속 링크의 기준 주소. APP_URL이 없으면 로컬 주소. */
export function appUrlFromEnv(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.APP_URL?.trim() || "http://localhost:3000";
}

export function createJobDeps(): JobDeps {
  const service = createServiceRoleClient();
  return {
    db: jobDbFromSupabase(service),
    sender: createResendSender(senderConfigFromEnv()),
    appUrl: appUrlFromEnv(),
    fillReasons: async (d) => ({ ...(await fillRecommendationReasons(d)) }),
    erasure: createErasureBackend(service),
  };
}
