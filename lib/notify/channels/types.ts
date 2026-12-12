/**
 * 알림 채널 어댑터 (확장 X2). 메일·알림톡이 같은 결과 모양(SendResult)을 돌려준다.
 *
 * - 채널 고르기는 select.ts(순수 함수), 실제 보내기는 router.ts가 맡는다.
 * - notifications.channel 칸은 'email' 그대로 두고(야간 금지·하루 한도가 그 행을 센다), 실제로 나간 채널은
 *   notifications.delivered_channel에 따로 남긴다 (20261218006000).
 */
import type { EmailMessage, EmailSender, SendResult } from "../resend";

export type ChannelName = "email" | "alimtalk";

/** 채널을 고르는 데 필요한 알림 행의 칸 (dispatch.ts의 ClaimedNotification 일부) */
export interface RoutableNotification {
  id: string;
  user_id: string;
  type: string;
  role: string | null;
  name: string | null;
  payload: Record<string, unknown> | null;
  retry_count: number;
}

/** 메일로 보낸 이유 (알림톡을 쓰지 않은 이유) */
export type EmailReason =
  | "not_graduate"
  | "switch_off"
  | "adapter_unavailable"
  | "prefers_email"
  | "no_phone"
  | "no_template";

export type ChannelDecision =
  | { channel: "alimtalk"; templateCode: string; phone: string }
  | { channel: "email"; reason: EmailReason };

export interface ChannelSummary {
  /** 알림톡으로 나간 건수 */
  alimtalk: number;
  /** 알림톡을 시도했다가 메일로 대체한 건수 */
  fallback: number;
  /** 메일로 보낸 건수 (대체 포함) */
  email: number;
}

export interface ChannelRouter {
  /** 한 회차에 한 번: 보낼 알림들의 받는 사람 채널 설정을 읽는다 */
  prepare(rows: readonly RoutableNotification[]): Promise<void>;
  /** 채널을 골라 보낸다. 알림톡이 실패하면 메일로 대체한다. 예외를 던지지 않는다 */
  deliver(
    row: RoutableNotification,
    email: EmailMessage,
    emailSender: EmailSender,
  ): Promise<SendResult>;
  summary(): ChannelSummary;
}
