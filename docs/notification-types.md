# 알림 type 목록

에픽마다 따로 만든 표를 모았다. 표 모양이 서로 다르다. 같은 (user_id, type, target_id)는 한 번만 예약된다.

## 선발·결과 (E12)

`enqueue_notification(user_id, type, target_id, payload, …)`에 넘기는 type 값과 그 뜻이다. 같은 (user_id, type, target_id)는 한 번만 예약된다.
type 이름은 영어 snake_case로 임의로 정했다. 설계서 "알림 정책" 표에 없는 알림은 "설계서 이벤트" 칸에 "(없음)"과 근거를 적는다.
새 알림을 만들면 이 표에 행을 더한다. 여러 사람이 행을 더하므로 칸 너비를 맞추지 않는다(prettier-ignore).

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| selection_result | 선발형·추천형 신청자 전원 (target: 신청 id) | publish_results 직후. payload: program_id, program_title, application_id, result(selected/waitlisted/rejected), waitlist_no, confirm_due_at | 선발 결과 | E12 |
| program_completed | 수료자 (target: 신청 id) | record_attendance(completed) 직후. payload: program_id, program_title, program_type | 수료 축하 | E12 |
| no_show_penalty | 불참자 (target: 제한 id) | record_attendance(no_show)로 제한이 생긴 직후. payload: program_id, program_title, penalty_id, until, restriction, appeal_path | 불참 제한 안내 | E12 |
| appeal_submitted | 담당 상담사, 그 프로그램 운영 상담사 (target: 이의 id) | submit_appeal 직후. payload: appeal_id, penalty_id, graduate_id | (없음) "증빙 업로드 후 상담사가 제한 해제"를 위해 답할 사람에게 알림 | E12 |
| appeal_answered | 이의 신청자 (target: 이의 id) | answer_appeal 직후. payload: appeal_id, penalty_id, decision(accepted/rejected), reason | (없음) 불참 이의 신청의 답변 | E12 |

## 신청 엔진 (E6~E11)

`notifications.type`에 쓰는 이름이다. 설계서 "알림 정책" 표의 행 하나에 type 하나 이상이 대응한다.
알림은 `enqueue_notification(user_id, type, target_id, payload, scheduled_at, channel)`으로 예약하고,
`(user_id, type, target_id)`가 같으면 한 번만 만들어진다. 발송·동의·야간·하루 한도 검사는 `send_due_notifications`(E17)가 한다.
다른 작업자도 이 표에 행을 더한다. type 이름은 영어 snake_case.

- target_id: 같은 대상에 같은 type이 여러 번 생길 수 있으면 `<대상 id>:<구분자>`로 쓴다. 구분자가 상태 이력(application_events) id인 것은 상태가 바뀔 때마다 한 번씩 보내기 위해서다.
- payload의 `program_title`, `program_id`, `application_id`는 메일 템플릿 변수와 앱 안 알림함 링크에 쓴다.

| type                       | 알림 정책 행                                  | 받는 사람                           | 시점(scheduled_at)                                                 | target_id                             | payload                                                                                              | 만드는 곳                                                                                                       |
| -------------------------- | --------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `apply_open_soon`          | 신청 오픈 예고                                | 관심 담은 졸업생                    | 오픈 24시간 전, 30분 전 (`notify.apply_open_reminder_minutes`)     | `<program_id>:<분>m`                  | program_id, program_title, apply_opens_at, minutes_before                                            | toggle_wishlist (빼면 skipped), upsert_program (오픈 시각 변경 시 다시 예약)                                    |
| `application_result`       | 신청 결과                                     | 신청자                              | 즉시                                                               | `<application_id>:<event_id>`         | application_id, program_id, program_title, status(confirmed·waitlisted·submitted), waitlist_no       | apply_to_program                                                                                                |
| `application_cancelled`    | 신청 취소 확인                                | 신청자                              | 즉시                                                               | `<application_id>:<event_id>`         | application_id, program_id, program_title, status(cancelled·forfeited), late_cancel, reapply_allowed | cancel_application, choose_between                                                                              |
| `late_cancel_penalty`      | 불참 제한 안내 (늦은 취소 2회 누적, 임의)     | 신청자                              | 즉시                                                               | `<penalty_id>`                        | penalty_id, until, late_cancel_count, application_id, program_id, program_title                      | cancel_application                                                                                              |
| `waitlist_moved`           | 대기 순번 변동                                | 대기자                              | 3번 이내로 올라왔을 때 즉시 (`application.waitlist_notify_within`) | `<application_id>:w<순번>`            | application_id, program_id, program_title, waitlist_no                                               | 취소·승격 뒤 순번 다시 매기기                                                                                   |
| `waitlist_promoted`        | 대기 승격                                     | 승격된 대기자                       | 즉시                                                               | `<application_id>:<event_id>`         | application_id, program_id, program_title, confirm_due_at                                            | promote_waitlist (취소·확정 마감·정원 증가 때 자동)                                                             |
| `schedule_conflict_choice` | 대기 승격 대상이 일정 중복 → 선택 요청 (임의) | 건너뛴 대기자                       | 즉시                                                               | `<application_id>`                    | application_id, program_id, program_title, conflict_application_id                                   | promote_waitlist                                                                                                |
| `confirm_due_soon`         | 확정 마감 임박                                | 미확정 선발·승격자                  | 마감 12시간 전, 2시간 전 (`notify.confirm_reminder_hours`)         | `<application_id>:<event_id>:<시간>h` | application_id, program_id, program_title, confirm_due_at, hours_before                              | promote_waitlist (확정·취소·포기 시 skipped). publish_results(E12)는 `schedule_confirm_reminders`를 부르면 된다 |
| `confirm_expired`          | 확정 마감 경과                                | 미확정 선발·승격자                  | 마감 직후 (expire_confirmations)                                   | `<application_id>:<event_id>`         | application_id, program_id, program_title, confirm_due_at                                            | expire_confirmations                                                                                            |
| `program_changed`          | 프로그램 변경                                 | 신청자·대기자·담은 사람             | 변경 즉시 (신청·마감·진행 일정, 장소)                              | `<program_id>:<변경 시각 ms>`         | program_id, program_title, changes({컬럼: {old, new}})                                               | upsert_program                                                                                                  |
| `program_cancelled`        | 프로그램 취소                                 | 신청자·대기자·담은 사람             | 즉시                                                               | `<program_id>`                        | program_id, program_title, reason, alternatives([{program_id, title, apply_closes_at}] 최대 3개)     | cancel_program                                                                                                  |
| `next_round_open`          | 다음 회차 안내                                | "다음 회차 알림 받기"를 누른 졸업생 | 같은 묶음의 다음 회차 등록 즉시                                    | `<새 program_id>`                     | program_id, program_title, wish_opens_at, apply_opens_at                                             | upsert_program·clone_program (등록)                                                                             |

## 상담·취업·운영자 (E10·E13·E16·E26)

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

## 체크인·위험도·추천·라이프사이클·위기 대응 (E4·E5·E15·E23·E24)

`supabase/migrations/20261215003000_graduate_backend.sql`. 직원에게 가는 알림은 담당 상담사가 받고, 담당이 없으면(학과 기본 상담사도 없으면) 활성 관리자 전원이 `payload.admin_queue = true`로 받는다.

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| crisis_signal | 담당 상담사 (없으면 관리자 큐) (target: crisis_signals.id) | submit_checkin에서 마음 상태 1 또는 settings `crisis.keywords` 키워드가 나온 즉시, 메일. payload: graduate_id, signal_id, sources(mood/keyword), due_at, after_hours. 메모 문장은 넣지 않음 | 마음 상태 1 응답·위기 표현 | E24 |
| risk_urgent | 담당 상담사 (없으면 관리자 큐) (target: `graduate_id:YYYY-MM-DD`, 같은 날 한 번) | recompute_risk에서 등급이 긴급으로 바뀐 즉시. payload: graduate_id, reasons(조건 코드 목록) | 긴급 등급 진입 | E5 |
| interview_result_check | 면접 중인 졸업생 (target: `interview:<status_history.id>`, 면접 중 진입 한 번당 한 번) | update_lifecycle에서 면접 중으로 바뀐 지 14일(settings `lifecycle.interview_followup_days`) 지났을 때. payload: entered_at. 같은 때 상담사 할 일(면접 결과)도 만든다 | 면접 결과 확인 | E23 |
