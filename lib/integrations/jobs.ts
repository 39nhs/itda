/**
 * 외부 연동 예약 작업 (확장 X9·X10). 이름·시각은 임의로 정했다.
 *
 * 공용 파일(lib/jobs/registry.ts·run.ts, DB job_kind·invoke_job_function, pg_cron 일정)은 이 PR에서 고치지 않는다.
 * 등록할 때는 아래 표대로 한 줄씩 더하고 HANDLERS에 이 파일의 본문을 연결한다 (PR 설명의 "등록이 필요한 것").
 * 두 작업 모두 메일·외부 호출·파일 읽기가 있어 server 작업이다. 기능 스위치가 꺼져 있으면 아무것도 하지 않는다.
 */
import type { JobDeps } from "@/lib/jobs/run";
import { academicSourceFromEnv, syncAcademicRoster } from "./academic";
import { collectWork24Postings, work24SourceFromEnv } from "./work24";

export type IntegrationJobName =
  "collect_work24_postings" | "sync_academic_roster";

export interface IntegrationJob {
  kind: "server";
  /** pg_cron 일정 (UTC) */
  cronUtc: string;
  /** 사람이 읽는 한국 시간 */
  kst: string;
  run(deps: Pick<JobDeps, "db">): Promise<{
    processed: number;
    detail?: Record<string, unknown>;
    error?: string | null;
  }>;
}

export const INTEGRATION_JOBS: Record<IntegrationJobName, IntegrationJob> = {
  // 매일 06:00 KST (공고는 하루 한 번이면 충분하다고 봄. 호출 한도는 공식 명세 확인 필요)
  collect_work24_postings: {
    kind: "server",
    cronUtc: "0 21 * * *",
    kst: "매일 06:00",
    run: (deps) =>
      collectWork24Postings({ db: deps.db, source: work24SourceFromEnv() }),
  },
  // 매일 02:30 KST (purge 작업과 겹치지 않는 새벽)
  sync_academic_roster: {
    kind: "server",
    cronUtc: "30 17 * * *",
    kst: "매일 02:30",
    run: (deps) =>
      syncAcademicRoster({ db: deps.db, source: academicSourceFromEnv() }),
  },
};
