/**
 * 예약 작업 진입점. pg_cron이 pg_net으로 POST한다 (supabase/migrations/20261215005100_cron_schedule.sql).
 * 확인·실행은 lib/jobs/cron-handler.ts. 로그인 확인 대상이 아니다(proxy가 /api/*를 통과시킴). CRON_SECRET으로 확인한다.
 */
import { handleCronRequest } from "@/lib/jobs/cron-handler";
import { createJobDeps } from "@/lib/jobs/deps";

// 알림 발송·AI 문장 채우기가 한 요청 안에서 끝나야 한다 (pg_net 제한 시간 55초).
export const maxDuration = 60;

async function handle(request: Request, ctx: RouteContext<"/api/cron/[job]">) {
  const { job } = await ctx.params;
  return handleCronRequest(request, job, {
    secret: process.env.CRON_SECRET,
    createJobDeps,
  });
}

export const POST = handle;
// Vercel Cron 등 GET으로 부르는 도구도 같은 확인을 거친다.
export const GET = handle;
