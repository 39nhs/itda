/**
 * 예약 작업 서버 경로(app/api/cron/[job])의 본문. 라우트 파일은 환경변수로 의존성을 만들어 이 함수를 부르기만 한다.
 *
 * - 호출자 확인: `Authorization: Bearer <CRON_SECRET>` 또는 `x-cron-secret: <CRON_SECRET>`.
 *   CRON_SECRET이 비어 있으면 모두 거절한다. 틀리면 401 (작업 이름이 맞는지 알려 주지 않도록 이름 확인보다 먼저).
 * - 계획서 예약 작업 표에 없는 이름이면 404.
 * - 결과: 200 성공·건너뜀(꺼짐), 409 이미 실행 중, 500 실패. 본문은 JobOutcome JSON.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { isJobName } from "./registry";
import { runJob, type JobDeps, type JobOutcome, type RunOptions } from "./run";

export interface CronHandlerDeps {
  /** process.env.CRON_SECRET */
  secret: string | undefined;
  /** 비밀 값과 작업 이름을 확인한 뒤에만 만든다 (service role 클라이언트) */
  createJobDeps: () => JobDeps;
  run?: (
    name: Parameters<typeof runJob>[0],
    deps: JobDeps,
    options?: RunOptions,
  ) => Promise<JobOutcome>;
}

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

export function presentedSecret(headers: Headers): string | null {
  const auth = headers.get("authorization");
  if (auth) {
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (m) return m[1].trim();
  }
  return headers.get("x-cron-secret")?.trim() || null;
}

/** 길이와 상관없이 같은 시간에 비교한다. */
export function isAuthorized(
  headers: Headers,
  secret: string | undefined,
): boolean {
  const expected = secret?.trim();
  if (!expected) return false;
  const got = presentedSecret(headers);
  if (!got) return false;
  return timingSafeEqual(digest(got), digest(expected));
}

export async function handleCronRequest(
  request: Request,
  job: string,
  deps: CronHandlerDeps,
): Promise<Response> {
  if (!isAuthorized(request.headers, deps.secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!isJobName(job)) {
    return Response.json({ error: "unknown_job", job }, { status: 404 });
  }

  const run = deps.run ?? runJob;
  try {
    const outcome = await run(job, deps.createJobDeps());
    const status =
      outcome.status === "error"
        ? 500
        : outcome.skipped === "job_running"
          ? 409
          : 200;
    return Response.json(outcome, { status });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[cron] ${job} 실행 실패`, message);
    return Response.json(
      { job, status: "error", error: message },
      { status: 500 },
    );
  }
}
