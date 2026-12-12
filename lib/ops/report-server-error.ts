import "server-only";

/**
 * 서버 오류 보고를 환경변수·service role에 잇는다. 본문은 lib/ops/error-report.ts.
 *
 * - SENTRY_DSN: 있으면 Sentry로. 없으면 DB error_events(record_error_event)에 기록하고 10분 5번 넘게 → 운영 담당 알림 예약
 * - SUPABASE_SERVICE_ROLE_KEY가 없으면 DB 기록도 건너뛴다(로컬·미리보기)
 *
 * 서버 액션·라우트에서 잡은 오류를 직접 보고할 때: `await reportError(e, { source: "action save_note" })`
 * 잡지 않은 오류는 instrumentation.ts의 onRequestError가 자동으로 보고한다.
 */
import { asRpcClient, type RpcClient } from "@/lib/security/rpc";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import {
  reportServerError,
  type ErrorContext,
  type ReportResult,
} from "./error-report";

let serviceRpc: RpcClient | null = null;

function serviceRpcOrNull(): RpcClient | null {
  if (
    !process.env.SUPABASE_SERVICE_ROLE_KEY ||
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    return null;
  }
  serviceRpc ??= asRpcClient(createServiceRoleClient());
  return serviceRpc;
}

export async function reportError(
  err: unknown,
  ctx: ErrorContext,
): Promise<ReportResult> {
  return reportServerError(err, ctx, {
    sentryDsn: process.env.SENTRY_DSN,
    environment: process.env.APP_ENV ?? process.env.VERCEL_ENV ?? null,
    release: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
    rpc: serviceRpcOrNull,
  });
}
