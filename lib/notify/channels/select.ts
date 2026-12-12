/**
 * 알림 채널 고르기 (순수 함수, 확장 X2).
 *
 * 알림톡으로 보내는 조건 (하나라도 아니면 메일):
 *   1. 받는 사람이 졸업생 (상담사·관리자 알림은 메일)
 *   2. 기능 스위치 kakao_alimtalk 켜짐
 *   3. 알림톡 어댑터가 설정됨 (환경변수)
 *   4. 졸업생이 설정 화면에서 알림 채널을 "알림톡"으로 고름 (contact_prefs.notify_channel)
 *   5. 휴대전화가 국내 휴대전화 모양
 *   6. 이 알림 종류의 템플릿 코드가 있음 (심사 통과)
 * 야간 금지·하루 한도는 채널과 상관없이 claim_due_notifications가 먼저 판정한다 (기존 규칙 그대로).
 */
import { normalizePhone } from "./alimtalk";
import type { ChannelDecision } from "./types";

export interface ChannelSelectInput {
  role: string | null;
  switchOn: boolean;
  adapterReady: boolean;
  /** contact_prefs.notify_channel */
  preference: string | null | undefined;
  phone: string | null | undefined;
  templateCode: string | null;
}

export function selectChannel(input: ChannelSelectInput): ChannelDecision {
  if (input.role !== "graduate")
    return { channel: "email", reason: "not_graduate" };
  if (!input.switchOn) return { channel: "email", reason: "switch_off" };
  if (!input.adapterReady)
    return { channel: "email", reason: "adapter_unavailable" };
  if (input.preference !== "alimtalk")
    return { channel: "email", reason: "prefers_email" };
  const phone = normalizePhone(input.phone);
  if (!phone) return { channel: "email", reason: "no_phone" };
  if (!input.templateCode) return { channel: "email", reason: "no_template" };
  return { channel: "alimtalk", templateCode: input.templateCode, phone };
}
