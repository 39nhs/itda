/**
 * 알림 채널 라우터 (확장 X2). send_due_notifications(dispatch.ts)가 메일 대신 이것을 거쳐 보낸다.
 *
 * - 알림톡 어댑터가 없으면(환경변수 없음) DB를 부르지 않고 모두 메일로 보낸다. 지금까지와 똑같다.
 * - 어댑터가 있으면 회차마다 한 번 alimtalk_dispatch_context(RPC)로 스위치와 받는 사람 설정을 읽는다.
 *   읽기에 실패하면 이번 회차는 모두 메일로 보낸다 (알림이 늦어지지 않게. 임의 판단).
 * - 알림톡이 실패하거나 건너뛰면(skipped) 같은 알림을 메일로 대체한다. 결과 기록(record_notification_result)은
 *   마지막으로 보낸 채널의 결과로 남는다.
 * - 알림톡을 시도한 건만 record_delivery_channel로 실제 채널을 남긴다 (메일만 쓴 건은 DB 호출을 늘리지 않는다).
 */
import type { JobDb } from "@/lib/jobs/db";
import type { SendResult } from "../resend";
import { alimtalkAdapterFromEnv, type AlimtalkAdapter } from "./alimtalk";
import { buildAlimtalkContent, templateCodeFor } from "./alimtalk-templates";
import { selectChannel } from "./select";
import type {
  ChannelDecision,
  ChannelRouter,
  ChannelSummary,
  RoutableNotification,
} from "./types";

type Log = {
  warn(message: string, meta?: Record<string, unknown>): void;
};

export interface ChannelRouterDeps {
  db: JobDb;
  appUrl: string;
  logger?: Log;
  /** 없으면 환경변수로 만든다. null이면 알림톡을 쓰지 않는다 */
  alimtalk?: AlimtalkAdapter | null;
}

type Recipient = { notify_channel: string | null; phone: string | null };

type DispatchContext = {
  enabled?: boolean;
  recipients?: {
    user_id: string;
    notify_channel: string | null;
    phone: string | null;
  }[];
};

export function createChannelRouter(deps: ChannelRouterDeps): ChannelRouter {
  const adapter =
    deps.alimtalk === undefined ? alimtalkAdapterFromEnv() : deps.alimtalk;
  let switchOn = false;
  let recipients = new Map<string, Recipient>();
  const stats: ChannelSummary = { alimtalk: 0, fallback: 0, email: 0 };

  async function recordChannel(
    id: string,
    channel: "email" | "alimtalk",
    note: string | null,
  ) {
    try {
      await deps.db.rpc("record_delivery_channel", {
        p_id: id,
        p_channel: channel,
        p_note: note,
      });
    } catch (error) {
      deps.logger?.warn("발송 채널 기록 실패", {
        notificationId: id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  function decide(row: RoutableNotification): ChannelDecision {
    const r = recipients.get(row.user_id);
    return selectChannel({
      role: row.role,
      switchOn,
      adapterReady: adapter !== null,
      preference: r?.notify_channel ?? null,
      phone: r?.phone ?? null,
      templateCode: templateCodeFor(row.type, adapter?.provider ?? null),
    });
  }

  return {
    async prepare(rows) {
      switchOn = false;
      recipients = new Map();
      if (!adapter) return;
      const ids = [
        ...new Set(
          rows.filter((r) => r.role === "graduate").map((r) => r.user_id),
        ),
      ];
      if (ids.length === 0) return;
      try {
        const ctx =
          (await deps.db.rpc<DispatchContext>("alimtalk_dispatch_context", {
            p_user_ids: ids,
          })) ?? {};
        switchOn = ctx.enabled === true;
        for (const r of ctx.recipients ?? [])
          recipients.set(r.user_id, {
            notify_channel: r.notify_channel,
            phone: r.phone,
          });
      } catch (error) {
        deps.logger?.warn(
          "알림톡 받는 사람 설정을 읽지 못해 이번 회차는 메일로 보냅니다",
          { error: error instanceof Error ? error.message : String(error) },
        );
      }
    },

    async deliver(row, email, emailSender) {
      const decision = decide(row);
      if (decision.channel === "email" || !adapter) {
        stats.email += 1;
        return emailSender.send(email);
      }
      const content = buildAlimtalkContent(
        row.type,
        row.payload,
        row.name,
        deps.appUrl,
      );
      let result: SendResult;
      if (!content) {
        result = { status: "skipped", reason: "no_template" };
      } else {
        try {
          result = await adapter.send({
            to: decision.phone,
            templateCode: decision.templateCode,
            variables: content.variables,
            text: content.text,
            linkUrl: content.linkUrl,
            idempotencyKey: `alimtalk:${row.id}:${row.retry_count}`,
          });
        } catch (error) {
          result = {
            status: "failed",
            reason: error instanceof Error ? error.message : "adapter_error",
            permanent: false,
          };
        }
      }
      if (result.status === "sent") {
        stats.alimtalk += 1;
        await recordChannel(row.id, "alimtalk", null);
        return result;
      }
      // 알림톡 실패 → 메일로 대체
      stats.fallback += 1;
      stats.email += 1;
      const note = `alimtalk_${result.status}:${result.reason}`.slice(0, 200);
      deps.logger?.warn("알림톡을 보내지 못해 메일로 대체합니다", {
        notificationId: row.id,
        reason: note,
      });
      const fallback = await emailSender.send(email);
      await recordChannel(row.id, "email", note);
      return fallback;
    },

    summary() {
      return { ...stats };
    },
  };
}
