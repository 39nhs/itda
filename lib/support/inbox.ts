/**
 * 알림함에 보일 알림 고르기. DB 함수 notification_in_inbox(20261219001000)와 같은 기준이다.
 *
 * 건너뜀(skipped) 가운데 본인이 끈 종류·연락 중단·취소·기한 지남은 숨기고,
 * 메일을 보낼 수단이 없어 건너뛴 알림(메일 키 없음 등)은 알림함에 남긴다.
 */
export const DELIVERY_SKIP_REASONS = [
  "no_api_key",
  "no_test_recipient",
  "no_email",
  "channel_unavailable",
  "no_template",
] as const;

/** PostgREST `.or()`에 넣는 조건 */
export const INBOX_VISIBLE_FILTER = `status.neq.skipped,status_reason.in.(${DELIVERY_SKIP_REASONS.join(",")})`;
