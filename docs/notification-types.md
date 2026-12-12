# 알림 type 목록

`notifications.type`에 들어가는 값. 영어 snake_case로 쓰고, 새 type을 만든 에픽이 이 표에 행을 더한다.
발송(동의·야간·하루 한도 검사, 메일 템플릿)은 `send_due_notifications`(E17)가 한다.
`target_id`가 같은 (user_id, type, target_id)는 한 번만 예약된다.

| type                              | 받는 사람   | 시점                                                                                                    | 설계서 이벤트                                                 | 만든 에픽 |
| --------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | --------- |
| counseling_booked                 | 졸업생      | 상담 예약 즉시 (승인 필요면 payload.approval_required = true)                                           | 상담 예약·변경·취소                                           | E13       |
| counseling_booked_staff           | 상담사      | 상담 예약 즉시                                                                                          | 상담 예약·변경·취소                                           | E13       |
| counseling_approval_requested     | 상담사      | 노쇼 규칙에 걸린 졸업생이 예약한 즉시                                                                   | 상담 예약·변경·취소 (노쇼 30일 2회 → 상담사 승인)             | E13       |
| counseling_approved               | 졸업생      | 상담사가 승인한 즉시                                                                                    | 상담 예약·변경·취소                                           | E13       |
| counseling_rejected               | 졸업생      | 상담사가 거절한 즉시                                                                                    | 상담 예약·변경·취소                                           | E13       |
| counseling_reminder_day_before    | 졸업생      | 상담 전날 18:00 KST (`counseling.reminders`)                                                            | 상담 예약·변경·취소 (전날 18시)                               | E13       |
| counseling_reminder_hour_before   | 졸업생      | 상담 시작 1시간 전 (`counseling.reminders`)                                                             | 상담 예약·변경·취소 (당일 1시간 전)                           | E13       |
| counseling_cancelled              | 졸업생      | 본인이 취소한 즉시 (payload.late = 늦은 취소)                                                           | 상담 예약·변경·취소                                           | E13       |
| counseling_cancelled_staff        | 상담사      | 졸업생이 취소한 즉시                                                                                    | 상담 예약·변경·취소                                           | E13       |
| counseling_cancelled_by_counselor | 졸업생      | 상담사가 슬롯을 닫거나 계정이 비활성화돼 예약이 취소된 즉시. payload.alternatives = 대체 슬롯(기본 3개) | 상담 예약 상세 "사과 메일과 대체 슬롯 3개"                    | E13       |
| counseling_contact_requested      | 담당 상담사 | 위험도 긴급 졸업생이 상담 예약을 시도한 즉시 (하루 1건, target_id = `<졸업생 id>:<KST 날짜>`)           | 상담 예약 상세 "오늘 연락드릴게요"                            | E13       |
| employment_reported               | 담당 상담사 | 졸업생이 취업 소식을 등록한 즉시                                                                        | 취업 등록 확인 요청                                           | E16       |
| employment_rejected               | 졸업생      | 상담사가 취업 소식을 반려한 즉시 (payload.reason)                                                       | 없음 (임의 값: 라이프사이클 "반려 → 이전 상태")               | E16       |
| resignation_reported              | 담당 상담사 | 졸업생이 퇴사를 입력한 즉시                                                                             | 예외 상황 "취업 후 퇴사하고 다시 구직 → 담당 상담사에게 알림" | E16       |
| registration_approved             | 졸업생      | 관리자가 가입(확인 대기)을 승인한 즉시                                                                  | 없음 (임의 값: 가입 승인 큐)                                  | E26       |
| registration_rejected             | 졸업생      | 관리자가 가입(확인 대기)을 거절한 즉시                                                                  | 없음 (임의 값: 가입 승인 큐)                                  | E26       |
| counselor_changed                 | 졸업생      | 담당 상담사가 바뀐 즉시 (재배정 한 번마다 target_id 새로 만듦)                                          | 담당 상담사 변경                                              | E26       |
