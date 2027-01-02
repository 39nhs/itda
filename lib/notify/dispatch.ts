/**
 * send_due_notifications 본문: DB가 고른 알림을 메일로 보내고 결과를 기록한다.
 *
 * 1. claim_due_notifications(RPC): 동의·연락 중단·야간 금지·하루 한도를 DB가 판정하고, 건너뜀·미룸·앱 안 알림은 바로 기록
 * 2. decision = send 인 건만 템플릿으로 메일을 만들어 보낸다
 * 3. record_notification_result(RPC): sent / failed(재시도) / bounced(반송) / skipped
 *
 * 템플릿이 없는 type은 기본 템플릿으로 보내고 경고 로그를 남긴다 (다른 에픽이 다른 이름을 쓸 수 있음).
 * 관리자가 편집한 DB 템플릿(notification_templates, X14)이 있으면 그것을 먼저 쓴다. 회차마다 한 번 읽고,
 * 읽기에 실패하면 코드 템플릿으로 보낸다.
 * 한 건이 실패해도 나머지는 계속 보낸다.
 * 채널(메일·알림톡)은 lib/notify/channels가 고른다 (X2). 알림톡 설정이 없으면 모두 메일.
 */
import type { JobDb } from "@/lib/jobs/db";
import {
  createChannelRouter,
  type ChannelRouter,
  type ChannelSummary,
} from "./channels";
import { isRateLimited, type EmailSender } from "./resend";
import { renderEmail } from "./templates";

export interface ClaimedNotification {
  id: string;
  user_id: string;
  type: string;
  target_id: string | null;
  channel: string;
  email: string | null;
  name: string | null;
  role: string | null;
  payload: Record<string, unknown> | null;
  retry_count: number;
  decision: "send" | "deferred" | "skipped" | "in_app";
  reason: string | null;
  next_at: string | null;
}

export interface DispatchSummary {
  claimed: number;
  sent: number;
  failed: number;
  bounced: number;
  skipped: number;
  deferred: number;
  inApp: number;
  /** 템플릿이 없어 기본 템플릿으로 보낸 type 목록 */
  defaultTemplateTypes: string[];
  /** 시간이 다 됐거나 발송 한도에 걸려 다음 회차로 넘긴 건수. 대기 상태 그대로라 다시 골라진다 */
  remaining: number;
  /** 결과 기록(RPC)에 실패한 건수 */
  recordErrors: number;
  /** 채널별 건수 (X2 알림톡) */
  channels?: ChannelSummary;
}

export interface Logger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export const consoleLogger: Logger = {
  info: (m, meta) => console.info(`[notify] ${m}`, meta ?? ""),
  warn: (m, meta) => console.warn(`[notify] ${m}`, meta ?? ""),
  error: (m, meta) => console.error(`[notify] ${m}`, meta ?? ""),
};

export interface DispatchDeps {
  db: JobDb;
  sender: EmailSender;
  appUrl: string;
  logger?: Logger;
  /** 한 번에 고를 최대 건수. 없으면 settings notify.batch_size */
  limit?: number | null;
  /** 테스트용 기준 시각 (ISO). 없으면 DB now() */
  now?: string;
  /** 채널 고르기 (X2). 없으면 환경변수로 만든다 (알림톡 설정이 없으면 모두 메일) */
  channels?: ChannelRouter;
  /** 이 시각(ms)이 지나면 새로 보내지 않는다. 서버 제한 시간에 걸려 도중에 죽지 않게 한다 */
  deadline?: number;
  clock?: () => number;
}

export async function dispatchDueNotifications(
  deps: DispatchDeps,
): Promise<DispatchSummary> {
  const log = deps.logger ?? consoleLogger;
  const args: Record<string, unknown> = { p_limit: deps.limit ?? null };
  if (deps.now) args.p_now = deps.now;
  const rows =
    (await deps.db.rpc<ClaimedNotification[]>(
      "claim_due_notifications",
      args,
    )) ?? [];

  // 보낼 메일이 있을 때만 읽는다
  const overrides = rows.some((r) => r.decision === "send")
    ? await loadTemplateOverrides(deps.db, log)
    : new Map<string, TemplateOverride>();
  const channels =
    deps.channels ??
    createChannelRouter({ db: deps.db, appUrl: deps.appUrl, logger: log });
  await channels.prepare(rows.filter((r) => r.decision === "send"));

  const summary: DispatchSummary = {
    claimed: rows.length,
    sent: 0,
    failed: 0,
    bounced: 0,
    skipped: 0,
    deferred: 0,
    inApp: 0,
    remaining: 0,
    defaultTemplateTypes: [],
    recordErrors: 0,
  };

  const clock = deps.clock ?? Date.now;
  let stopped = false;

  for (const row of rows) {
    if (row.decision === "deferred") {
      summary.deferred += 1;
      continue;
    }
    if (row.decision === "skipped") {
      summary.skipped += 1;
      continue;
    }
    if (row.decision === "in_app") {
      summary.inApp += 1;
      continue;
    }

    if (stopped || (deps.deadline !== undefined && clock() >= deps.deadline)) {
      stopped = true;
      summary.remaining += 1;
      continue;
    }

    const email = renderEmail(row.type, row.payload, {
      appUrl: deps.appUrl,
      recipientName: row.name,
      recipientRole: row.role,
      override: overrides.get(row.type) ?? null,
    });
    if (email.usedDefault && !email.overridden) {
      if (!summary.defaultTemplateTypes.includes(row.type))
        summary.defaultTemplateTypes.push(row.type);
      log.warn("템플릿이 없는 알림 type이라 기본 템플릿으로 보냅니다", {
        type: row.type,
        notificationId: row.id,
      });
    }

    const message = {
      to: row.email ?? "",
      subject: email.subject,
      text: email.text,
      html: email.html,
      idempotencyKey: `notification:${row.id}:${row.retry_count}`,
    };
    const result = await channels.deliver(row, message, deps.sender);
    if (isRateLimited(result)) {
      log.warn("메일 발송 한도에 걸려 남은 알림을 다음 회차로 넘깁니다", {
        reason: result.status === "failed" ? result.reason : null,
      });
      stopped = true;
      summary.remaining += 1;
      continue;
    }

    let p_result: "sent" | "failed" | "bounced" | "skipped";
    let p_reason: string | null = null;
    let p_provider_id: string | null = null;
    if (result.status === "sent") {
      p_result = "sent";
      p_provider_id = result.providerId;
      summary.sent += 1;
    } else if (result.status === "skipped") {
      p_result = "skipped";
      p_reason = result.reason;
      summary.skipped += 1;
    } else if (result.permanent) {
      p_result = "bounced";
      p_reason = result.reason;
      summary.bounced += 1;
    } else {
      p_result = "failed";
      p_reason = result.reason;
      summary.failed += 1;
    }

    try {
      await deps.db.rpc("record_notification_result", {
        p_id: row.id,
        p_result,
        p_reason,
        p_provider_id,
      });
    } catch (error) {
      summary.recordErrors += 1;
      log.error("발송 결과 기록 실패", {
        notificationId: row.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  summary.channels = channels.summary();
  return summary;
}

export type TemplateOverride = { subject: string; body: string };

/** 관리자가 편집한 템플릿 (RPC notification_template_overrides). 없거나 실패하면 빈 표. */
export async function loadTemplateOverrides(
  db: JobDb,
  log: Logger = consoleLogger,
): Promise<Map<string, TemplateOverride>> {
  try {
    const rows =
      (await db.rpc<{ type: string; subject: string; body: string }[]>(
        "notification_template_overrides",
        {},
      )) ?? [];
    return new Map(
      rows.map((r) => [r.type, { subject: r.subject, body: r.body }]),
    );
  } catch (error) {
    log.warn("편집한 알림 문구를 읽지 못해 기본 문구로 보냅니다", {
      error: error instanceof Error ? error.message : String(error),
    });
    return new Map();
  }
}
