/**
 * 예약 작업 실행기. pg_cron이 부르는 서버 경로(app/api/cron/[job])와 관리자 "다시 실행" 서버 액션이 같이 쓴다.
 *
 * - sql 작업: RPC run_job 하나 (job_runs 기록·잠금·기능 스위치는 DB 함수가 맡음)
 * - server 작업: begin_job_run → 본문 → finish_job_run. 본문이 던진 오류는 job_runs.error로 남긴다.
 * - 꺼져 있거나(job_disabled) 이미 돌고 있으면(job_running) 예외 대신 status = "skipped".
 */
import { INTEGRATION_JOBS } from "@/lib/integrations/jobs";
import type { AiDeps } from "@/lib/ai";
import {
  consoleLogger,
  dispatchDueNotifications,
  loadTemplateOverrides,
  type Logger,
} from "@/lib/notify/dispatch";
import { isRateLimited, type EmailSender } from "@/lib/notify/resend";
import { renderEmail } from "@/lib/notify/templates";
import { finishErasures, type ErasureBackend } from "@/lib/security/erasure";
import { isMissingFunction, RpcError, type JobDb } from "./db";
import { jobKind, type JobName } from "./registry";

export interface JobDeps {
  db: JobDb;
  sender: EmailSender;
  appUrl: string;
  logger?: Logger;
  /** 추천 이유 AI 호출 설정 (테스트에서 가짜 createMessage를 넣는다) */
  ai?: AiDeps;
  /** 추천 이유 AI 문장 채우기. 기본은 lib/jobs/recommendation-reasons (server-only라 주입받는다) */
  fillReasons?: (deps: {
    db: JobDb;
    ai?: AiDeps;
  }) => Promise<Record<string, unknown>>;
  /** 파기 뒤 로그인 계정·파일 정리 (finish_erasures). service role이 필요해 주입받는다 */
  erasure?: ErasureBackend;
  /** 이 시각(ms)이 지나면 메일을 새로 보내지 않고 남긴다. 없으면 runJob이 시작 시각으로 정한다 */
  deadline?: number;
  clock?: () => number;
}

/**
 * 메일을 보내는 데 쓰는 시간. 서버 경로 제한(maxDuration 60초)보다 짧게 두어, 마지막 한 통(최대 10초)과
 * 결과 기록까지 끝내고 정상으로 마친다 (임의 값).
 */
export const SEND_BUDGET_MS = 40_000;

/** 초대는 이만큼 보낼 때마다 기록한다. 도중에 죽어도 다시 보내는 사람이 이보다 적다 (임의 값) */
export const INVITE_RECORD_CHUNK = 20;

export interface RunOptions {
  /** 관리자 다시 실행: 기능 스위치를 무시한다 (동시 실행 막기는 그대로) */
  force?: boolean;
  triggeredBy?: string | null;
}

export type JobOutcome = {
  job: JobName;
  status: "ok" | "error" | "skipped";
  runId: string | null;
  processed: number;
  error: string | null;
  skipped?: "job_disabled" | "job_running";
  detail?: Record<string, unknown>;
};

interface HandlerResult {
  processed: number;
  detail?: Record<string, unknown>;
  /** 끝까지 돌았지만 기록할 문제 (예: 다른 에픽 함수가 아직 없음) */
  error?: string | null;
}

type Handler = (deps: JobDeps) => Promise<HandlerResult>;

const SKIP_CODES = new Set(["job_disabled", "job_running"]);

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 알림을 예약한 뒤 바로 보낸다. 발송은 send_due_notifications 작업으로 돌려 같은 알림을 두 곳에서 보내지 않게 한다. */
async function enqueueThenSend(
  deps: JobDeps,
  enqueueFn: string,
): Promise<HandlerResult> {
  const enqueued = await deps.db.rpc<number>(enqueueFn, {});
  const send = await runJob("send_due_notifications", deps);
  return {
    processed: Number(enqueued ?? 0),
    detail: { enqueued, send },
  };
}

/**
 * send_invites (운영자 에픽 E26의 DB 함수를 쓴다):
 *   1. invite_targets() → 오늘 보낼 차례인 명단 (첫 발송 + invite.resend_days 재발송)
 *   2. 초대 메일 발송 (명단의 미가입자는 users 행이 없어 notifications를 거치지 않고 바로 보낸다)
 *   3. 몇 통마다 record_invites_sent(보낸 학번들) → 회차·마지막 발송 시각·링크 만료일 기록 (같은 날 두 번 기록하지 않음)
 * 시간이 다 됐거나 발송 한도에 걸리면 남은 수를 detail.remaining에 적고 끝낸다 → 10분 뒤 이어 보낸다 (send_invites_continue).
 * 3회 무응답("연락 안 됨")은 invite_no_response()가 화면에 보여 준다. 함수가 없으면 not_installed로 끝낸다.
 */
async function sendInvites(deps: JobDeps): Promise<HandlerResult> {
  type Target = {
    student_no: string;
    name: string | null;
    email: string | null;
    round: number | null;
  };
  let targets: Target[];
  try {
    targets =
      (await deps.db.rpc<Target[]>("invite_targets", {
        p_student_nos: null,
      })) ?? [];
  } catch (error) {
    if (isMissingFunction(error))
      return { processed: 0, error: "not_installed: public.invite_targets()" };
    throw error;
  }
  const clock = deps.clock ?? Date.now;
  let unrecorded: string[] = [];
  let sent = 0;
  let recorded = 0;
  let remaining = 0;
  const record = async () => {
    if (unrecorded.length === 0) return;
    const batch = unrecorded;
    unrecorded = [];
    const r = await deps.db.rpc<{ recorded?: number } | null>(
      "record_invites_sent",
      { p_student_nos: batch },
    );
    recorded += r?.recorded ?? 0;
  };
  let skipped = 0;
  let failed = 0;
  // 관리자가 편집한 초대 문구(X14)가 있으면 그것으로 보낸다
  const override = targets.some((x) => x.email)
    ? ((await loadTemplateOverrides(deps.db, deps.logger)).get("invite") ??
      null)
    : null;
  for (const [i, target] of targets.entries()) {
    if (deps.deadline !== undefined && clock() >= deps.deadline) {
      remaining = targets.length - i;
      break;
    }
    if (!target.email) {
      skipped += 1;
      continue;
    }
    const email = renderEmail(
      "invite",
      { invite_url: `${deps.appUrl.replace(/\/+$/, "")}/signup` },
      { appUrl: deps.appUrl, recipientName: target.name, override },
    );
    const res = await deps.sender.send({
      to: target.email,
      subject: email.subject,
      text: email.text,
      html: email.html,
      idempotencyKey: `invite:${target.student_no}:${target.round ?? 0}`,
    });
    if (isRateLimited(res)) {
      remaining = targets.length - i;
      break;
    }
    if (res.status === "sent") {
      sent += 1;
      unrecorded.push(target.student_no);
      if (unrecorded.length >= INVITE_RECORD_CHUNK) await record();
    } else if (res.status === "skipped") skipped += 1;
    else failed += 1;
  }
  await record();
  return {
    processed: targets.length - remaining,
    detail: { sent, skipped, failed, recorded, remaining },
  };
}

const HANDLERS: Record<
  Exclude<
    JobName,
    | "expire_confirmations"
    | "recompute_risk"
    | "purge_expired_data"
    | "update_lifecycle"
    | "crisis_followup_check"
    | "extend_counselor_slots"
    | "students_lifecycle"
    | "policies_review_check"
    | "purge_expired_invites"
    | "study_groups_dormancy"
    | "partner_result_overdue_check"
    | "partner_lock_inactive"
    | "mentoring_expire"
    | "review_deadline_check"
  >,
  Handler
> = {
  // 확장 X10·X9 외부 연동 (lib/integrations/jobs.ts)
  collect_work24_postings: (deps) =>
    INTEGRATION_JOBS.collect_work24_postings.run(deps).then((r) => ({
      processed: r.processed,
      detail: r.detail ?? {},
      error: r.error ?? null,
    })),
  sync_academic_roster: (deps) =>
    INTEGRATION_JOBS.sync_academic_roster.run(deps).then((r) => ({
      processed: r.processed,
      detail: r.detail ?? {},
      error: r.error ?? null,
    })),
  async send_due_notifications(deps) {
    const summary = await dispatchDueNotifications({
      db: deps.db,
      sender: deps.sender,
      appUrl: deps.appUrl,
      logger: deps.logger,
      deadline: deps.deadline,
      clock: deps.clock,
    });
    return {
      processed: summary.claimed - summary.remaining,
      detail: { ...summary },
      error:
        summary.recordErrors > 0
          ? `record_errors: ${summary.recordErrors}`
          : null,
    };
  },
  async send_checkin_reminders(deps) {
    return enqueueThenSend(deps, "enqueue_checkin_reminders");
  },
  async weekly_digest(deps) {
    return enqueueThenSend(deps, "enqueue_weekly_digest");
  },
  async monthly_report(deps) {
    // 확장 X5: 지난달 학과 리포트를 만들고 교수·관리자 알림(dept_report)을 예약한 뒤, 월간 보고와 함께 보낸다
    let deptReports: unknown = null;
    try {
      deptReports = await deps.db.rpc("generate_dept_reports", {});
    } catch (error) {
      if (!isMissingFunction(error)) throw error;
    }
    const out = await enqueueThenSend(deps, "enqueue_monthly_report");
    return { ...out, detail: { ...out.detail, dept_reports: deptReports } };
  },
  async refresh_recommendations(deps) {
    // 1단계: 규칙 점수 (E15 refresh_recommendations, 있으면)
    const scoring = await deps.db.rpc<{
      installed: boolean;
      processed: number | null;
    }>("invoke_job_function", { p_fn: "refresh_recommendations" });
    // 2단계: 추천 이유 AI 문장
    const reasons = deps.fillReasons
      ? await deps.fillReasons({ db: deps.db, ai: deps.ai })
      : null;
    return {
      processed: Number(scoring?.processed ?? 0),
      detail: { scoring, reasons },
      error: scoring?.installed
        ? null
        : "not_installed: public.refresh_recommendations()",
    };
  },
  send_invites: sendInvites,
  async finish_erasures(deps) {
    if (!deps.erasure)
      return { processed: 0, error: "not_configured: erasure" };
    const r = await finishErasures(deps.db, deps.erasure);
    return {
      processed: r.processed,
      detail: { ...r },
      error: r.failed > 0 ? `failed: ${r.failed}` : null,
    };
  },
};

export async function runJob(
  name: JobName,
  baseDeps: JobDeps,
  options: RunOptions = {},
): Promise<JobOutcome> {
  // 작업 안에서 부른 작업(예약한 뒤 바로 발송)은 바깥 작업의 마감을 그대로 쓴다
  const deps: JobDeps = {
    ...baseDeps,
    deadline:
      baseDeps.deadline ?? (baseDeps.clock ?? Date.now)() + SEND_BUDGET_MS,
  };
  const log = deps.logger ?? consoleLogger;
  const force = options.force ?? false;
  const triggeredBy = options.triggeredBy ?? null;

  if (jobKind(name) === "sql") {
    const r = await deps.db.rpc<{
      run_id?: string;
      processed?: number;
      error?: string | null;
      skipped?: "job_disabled" | "job_running";
    }>("run_job", {
      p_job_name: name,
      p_force: force,
      p_triggered_by: triggeredBy,
    });
    if (r?.skipped)
      return {
        job: name,
        status: "skipped",
        runId: null,
        processed: 0,
        error: null,
        skipped: r.skipped,
      };
    return {
      job: name,
      status: r?.error ? "error" : "ok",
      runId: r?.run_id ?? null,
      processed: r?.processed ?? 0,
      error: r?.error ?? null,
    };
  }

  let runId: string;
  try {
    runId = await deps.db.rpc<string>("begin_job_run", {
      p_job_name: name,
      p_force: force,
      p_triggered_by: triggeredBy,
    });
  } catch (error) {
    if (error instanceof RpcError && SKIP_CODES.has(error.message)) {
      return {
        job: name,
        status: "skipped",
        runId: null,
        processed: 0,
        error: null,
        skipped: error.message as "job_disabled" | "job_running",
      };
    }
    throw error;
  }

  const handler = HANDLERS[name as keyof typeof HANDLERS];
  let result: HandlerResult;
  try {
    result = await handler(deps);
  } catch (error) {
    const err = message(error);
    log.error(`작업 실패: ${name}`, { runId, error: err });
    await deps.db.rpc("finish_job_run", {
      p_run_id: runId,
      p_processed: 0,
      p_error: err,
      p_detail: null,
    });
    return { job: name, status: "error", runId, processed: 0, error: err };
  }

  const err = result.error ?? null;
  await deps.db.rpc("finish_job_run", {
    p_run_id: runId,
    p_processed: result.processed,
    p_error: err,
    p_detail: result.detail ?? null,
  });
  return {
    job: name,
    status: err ? "error" : "ok",
    runId,
    processed: result.processed,
    error: err,
    detail: result.detail,
  };
}
