/**
 * 졸업생 설정 화면의 "알림 받는 방법" (확장 X2). 순수 함수 (서버·클라이언트 공용).
 *
 * 저장 위치: graduates.contact_prefs.notify_channel ('email' | 'alimtalk'). 체크인·가입의 "연락 선호 채널"(메일·전화,
 * contact_prefs.channel)은 상담사가 연락할 방법이라 따로 둔다 (임의 판단, docs/integrations/alimtalk.md).
 */
import { t, type MessageKey } from "@/lib/i18n";

export const NOTIFY_CHANNELS = ["email", "alimtalk"] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];

export function isNotifyChannel(v: unknown): v is NotifyChannel {
  return (
    typeof v === "string" && (NOTIFY_CHANNELS as readonly string[]).includes(v)
  );
}

export type MyNotifyChannel = {
  channel: NotifyChannel;
  /** 기능 스위치 kakao_alimtalk */
  alimtalkAvailable: boolean;
  hasPhone: boolean;
};

/** RPC my_notify_channel 결과를 안전하게 읽는다 */
export function parseMyNotifyChannel(raw: unknown): MyNotifyChannel {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  return {
    channel: r.channel === "alimtalk" ? "alimtalk" : "email",
    alimtalkAvailable: r.alimtalk_available === true,
    hasPhone: r.has_phone === true,
  };
}

/** 알림톡 선택지 상태: 준비 중(스위치 꺼짐) / 번호 필요 / 고를 수 있음 */
export function alimtalkOptionState(
  s: MyNotifyChannel,
): "coming_soon" | "phone_needed" | "selectable" {
  if (!s.alimtalkAvailable) return "coming_soon";
  if (!s.hasPhone) return "phone_needed";
  return "selectable";
}

const ERROR_KEYS: Record<string, MessageKey> = {
  feature_disabled: "graduate.integrations.channel.errors.feature_disabled",
  phone_required: "graduate.integrations.channel.errors.phone_required",
};

/** set_notify_channel 오류 코드 → 문구 */
export function notifyChannelErrorMessage(code: string | null | undefined) {
  const key =
    (code && ERROR_KEYS[code.trim()]) ||
    "graduate.integrations.channel.errors.generic";
  return t(key);
}
