/**
 * 관리자 시스템 메뉴의 "다시 실행" (설계서 시스템 유지보수 기능 > 예약 작업 관리, E19).
 * 서버 액션(app/(staff)/staff/system/actions.ts)이 로그인 세션으로 관리자 여부를 확인하는 함수를 넘겨 부른다.
 * 관리자 확인 → 감사 로그 → 예약 실행과 같은 runJob(force: 기능 스위치 무시, 동시 실행 막기는 유지).
 */
import { isJobName, type JobName } from "./registry";
import type { JobOutcome, RunOptions } from "./run";

export type RerunResult =
  | { ok: true; outcome: JobOutcome }
  | {
      ok: false;
      error: "not_authenticated" | "forbidden" | "unknown_job" | "failed";
      outcome?: JobOutcome;
      message?: string;
    };

export interface RerunDeps {
  /** 로그인한 사용자 id (없으면 null) */
  currentUserId: () => Promise<string | null>;
  /** 로그인한 사용자가 활성 관리자인가 (RPC is_admin, 사용자 세션으로) */
  isAdmin: () => Promise<boolean>;
  /** 감사 로그 (RPC log_audit, 사용자 세션으로) */
  audit: (action: string, target: string) => Promise<void>;
  run: (name: JobName, options: RunOptions) => Promise<JobOutcome>;
}

export async function rerunJobAsAdmin(
  jobName: unknown,
  deps: RerunDeps,
): Promise<RerunResult> {
  if (!isJobName(jobName)) return { ok: false, error: "unknown_job" };
  const userId = await deps.currentUserId();
  if (!userId) return { ok: false, error: "not_authenticated" };
  if (!(await deps.isAdmin())) return { ok: false, error: "forbidden" };

  try {
    // 감사 로그를 남기지 못하면 실행하지 않는다 (시스템 메뉴의 모든 조작은 감사 로그에 남긴다).
    await deps.audit("job_rerun", jobName);
    const outcome = await deps.run(jobName, {
      force: true,
      triggeredBy: userId,
    });
    return outcome.status === "error"
      ? { ok: false, error: "failed", outcome }
      : { ok: true, outcome };
  } catch (error) {
    return {
      ok: false,
      error: "failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
