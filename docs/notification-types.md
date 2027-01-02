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

## 발송·예약 작업 (E17·E19)

메일 발송은 `send_due_notifications`(10분마다)가 한다. `claim_due_notifications`가 `scheduled_at <= now()`이고 pending인 알림을 골라 판정하고, 서버(`lib/notify`)가 Resend로 보낸 뒤 `record_notification_result`로 결과를 남긴다.

- 졸업생 메일만: 22~08시(한국 시간, `notify.quiet_hours`) 금지 → 08시로 미룸, 하루 `notify.daily_limit`(3)건 → 다음 날 08시로 미룸. 예외 type은 `notify.urgent_types` = `waitlist_promoted`, `confirm_due_soon`, 상담사·관리자에게 가는 `crisis_signal`, `crisis_followup_missing`. 이 type은 밀린 알림이 많아도 먼저 보낸다.
- 한 번에 약 40초(`SEND_BUDGET_MS`)까지만 보내고 남은 알림은 대기 상태로 둔다. 발송 한도(HTTP 429)에 걸려도 실패로 세지 않고 다음 회차로 넘긴다.
- 건너뜀(skipped, `notifications.status_reason`): 연락 중단(`notification_prefs` type `all` 꺼짐) `contact_stopped`, 종류별 끔 `pref_off`, 선택 동의 필요 type(`notify.consent_types`)인데 동의 없음 `no_consent`, 종결 `closed`, 비활성 `inactive`, payload `expires_at` 지남 `expired`, 메일 주소 없음 `no_email`, Resend 키 없음 `no_api_key`, 테스트 환경 팀 주소 없음 `no_test_recipient`.
- 실패: 일시 실패는 `notify.max_retries`(3)번까지 다음 회차에 다시 보내고 넘으면 failed. 받는 주소 오류는 반송(`bounced_at`)으로 바로 failed. 반송 `notify.bounce_limit`(3)번이면 `contact_check_needed()`에 나온다("연락처 확인 필요").
- 앱 안 알림함 전용 알림은 `channel = 'in_app'`으로 예약하면 메일 없이 바로 sent가 된다.
- 메일 템플릿은 `lib/notify/templates.ts`. 이 파일의 모든 type(위 에픽 섹션 포함)을 덮는다. 템플릿이 없는 type은 기본 템플릿("새 소식이 있어요" + 알림함 링크)으로 나가고 서버 로그에 경고가 남는다. 새 type을 더하면 템플릿도 더한다.
- payload에 `expires_at`(ISO 시각)을 넣으면 그 시각이 지나거나 미룬 시각이 그 뒤일 때 보내지 않는다.

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| invite | 명단의 미가입 졸업생 | send_invites(매일 09:00): invite_targets() 대상. notifications를 거치지 않고 바로 보냄. payload: invite_url | 가입 초대 | E17 (대상·기록은 E26) |
| checkin_reminder | 졸업생 (target: `checkin_reminder:<마지막 체크인 id 또는 signup>`) | send_checkin_reminders(매일 10:00): graduates.next_checkin_at이 지남(격주는 14일, 필요할 때만은 보내지 않음). 동의 필요. payload: cycle_days | 체크인 리마인드 | E17 |
| checkin_reminder_resend | 졸업생 (target: 첫 리마인드와 같음) | 첫 리마인드를 보낸 지 7일 지나도 새 체크인이 없으면 1회. 동의 필요. payload: cycle_days | 리마인드 재발송 | E17 |
| weekly_digest | 상담사 (target: `weekly_digest:<ISO 주>`) | weekly_digest(매주 월 09:00). payload: urgent_count, no_response_count, counseling_count, deadline_count, task_count | 주간 요약 (무응답 표시 포함) | E17 |
| monthly_report | 관리자 (target: `monthly_report:<YYYY-MM>`) | monthly_report(매월 1일 09:00). payload: monthly_report_data(지난달 학과별 현황, 프로그램별 경쟁률·수료율) | 월간 보고 | E17 |
| dept_report | 학과 교수 (target: `dept_report:<학과>:<YYYY-MM>`), 관리자 (target: `dept_report:<YYYY-MM>`) | monthly_report(매월 1일 09:00)의 generate_dept_reports. payload: 교수 dept, month / 관리자 month, dept_count | (없음) 설계서 "학과별 리포트와 취업통계 대응"의 매월 1일 학과 리포트 | X5 |
| crisis_followup_missing | 관리자 (target: `crisis_followup:<할 일 id>`) | crisis_followup_check(영업일 09:00): 기한이 지난 열린 위기 연락 할 일 중 신호 뒤 연락 기록이 없는 것. payload: task_id, graduate_id, counselor_name, signal_at, due_at | 위기 연락 미기록 | E17 |
| job_failed | 관리자 (target: `job_failed:<job_runs id>`) | purge_expired_data·crisis_followup_check가 실패한 즉시 (`jobs.alert_on_failure`). payload: job_name, run_id, error | (없음) 계획서 예약 작업 표 "실패하면 관리자에게 즉시 알림" | E19 |

템플릿만 만들어 두고 아직 예약하는 곳이 없는 type (만드는 에픽이 이 이름을 쓰면 바로 맞는 메일이 나간다):

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| welcome | 졸업생 | 가입 직후. payload: counselor_name | 가입 환영 | (미정) 템플릿만 E17 |
| recommendation_digest | 졸업생 | 주 1회 묶음. 동의 필요. payload: programs([{title}] 3개까지) | 추천 프로그램 도착 | (미정) 템플릿만 E17 |
| program_starting | 확정자 | 시작 1일 전. payload: program_id, program_title, starts_at, location, materials, contact | 프로그램 시작 전 | (미정) 템플릿만 E17 |
| no_response_flag | 담당 상담사 | 60일 무응답(지금은 주간 요약에 숫자로 포함). payload: count | 무응답 표시 | (미정) 템플릿만 E17 |
| risk_urgent | 담당 상담사 | 긴급 등급 진입 즉시. payload: graduate_id, reasons | 긴급 등급 진입 | E5 (feat/graduate-backend 이름에 맞춤) |
| crisis_signal | 담당 상담사 | 마음 상태 1·위기 표현 즉시. payload: graduate_id. 메모 문장은 메일에 넣지 않음 | 마음 상태 1 응답·위기 표현 | E24 (feat/graduate-backend 이름에 맞춤) |
| interview_result_check | 면접 중인 졸업생 | 면접 중 14일 뒤. 동의 필요(임의) | 면접 결과 확인 | E23 (feat/graduate-backend 이름에 맞춤) |

## 상담사 핵심 화면 (3차: 대시보드·졸업생 상세·상담 기록·일괄 연락)

`supabase/migrations/20261216004000_staff_core_screens.sql`. 일괄 연락 화면(`/staff/outreach`)이 `send_bulk_message`로 예약한다. 메일 템플릿은 `lib/notify/templates.ts`의 `bulk_message`(payload의 제목·본문을 그대로 씀).

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| bulk_message | 상담사의 담당 졸업생 중 필터(상태·위험도·무응답 기간)에 맞는 사람 (target: 발송 묶음 id = bulk_messages.id). 종결, 연락 중단(`all` 꺼짐)·일괄 연락 수신 끔(`bulk_message` 꺼짐), 선택 동의 "상담사 연락" 끔, 메일 주소 없음은 예약하지 않음 | send_bulk_message 직후 (야간 금지·하루 한도는 발송기가 적용). payload: batch_id, template(템플릿 키), subject, body, counselor_id, counselor_name | (없음) 상담사·관리자 함수 표 send_bulk_message "일괄 연락" | 3차 staff-core |

## 프로그램 평가·사후관리 (X4)

`supabase/migrations/20261217002000_surveys_followups.sql`. 둘 다 동의가 필요 없는 알림(임의)이고 야간 금지·하루 한도는 발송기가 적용한다. payload `expires_at`(= 응답 마감)이 지나면 보내지 않는다.
## 실서비스 전 보안·유지보수 (X1)

`supabase/migrations/20261217007000_preprod_security.sql`. 받는 사람은 상담사·관리자라 야간 금지·하루 한도를 적용하지 않는다.
## 예외 처리 확장 (X15)

`supabase/migrations/20261217005000_ext_exceptions.sql`. 아직 전용 메일 템플릿이 없어 `lib/notify/templates.ts`의 기본 템플릿으로 나간다(템플릿 추가는 알림 담당과 맞춘다).

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| program_survey | 수료자 (target: 신청 id) | applications.status가 수료로 바뀐 직후(트리거), 프로그램이 끝나기 전이면 종료 시각. 불참으로 정정되면 skipped(`not_completed`). payload: application_id, program_id, program_title, closes_at, expires_at | 프로그램 만족도 설문 | X4 |
| followup_due | 취업이 확인된 졸업생 (target: followups.id) | 취업 확인(verified_at) 직후 입사 1·3·6개월 10:00 KST로 예약. 퇴사 입력·사후관리 끄기·응답하면 skipped. 끄기는 notification_prefs type `followup_due`. payload: followup_id, milestone, closes_at, expires_at | 사후관리 적응 체크 | X4 |

## 재학생 연계·외부 지원사업 (확장 X3·X8)

`supabase/migrations/20261217006000_ext_students_policies.sql`. 메일 템플릿은 `lib/notify/templates-ext-students.ts`(TEMPLATES에 펼쳐 넣음). 모두 선택 동의가 필요 없는 안내로 두었다(임의 값: 설계서 알림 정책 표의 "가입 환영"과 같게 봄).

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| pre_graduate_career_check | 예비 졸업생 (target: `career_check:<졸업생 id>`, 한 번만) | students_lifecycle(매일 03:40, 임의)에서 학위수여일 `students.career_check_months`(1)개월 전이 됐을 때. 기능 스위치 students가 켜져 있을 때만. payload: grad_date | (없음) 재학생 연계 "졸업 1개월 전 진로 상태 확인 체크인" | X3 |
| graduate_welcome | 학위수여일에 전환된 졸업생 (target: `welcome:<졸업생 id>`, 한 번만) | students_lifecycle에서 예비 졸업생 → 활동 중으로 바꾼 뒤. payload: programs([{program_id, title}] 추천 순 `students.welcome_recommendations`(3)개까지) | (없음) 재학생 연계 "졸업 후 첫 달 환영 메일과 추천 프로그램 3개" | X3 |
| pre_graduate_assigned | 배정된 담당 상담사 (없으면 관리자 큐) (target: `pre_graduate:<졸업생 id>`) | submit_career_check에서 "아직 정하는 중"을 처음 고른 즉시. payload: graduate_id, grad_date, dept. 같은 때 상담사 할 일(다음 연락, `students.assign_contact_days` 7일 뒤)도 만든다 | (없음) 재학생 연계 "미확정자는 담당 상담사 배정" | X3 |
| policy_review_due | 관리자 전원 (target: `policy_review:<제도 id>:<마지막 확인 날짜>`) | policies_review_check(매일 09:10, 임의)에서 켜진 제도의 마지막 확인 뒤 `policies.review_days`(90)일이 지났을 때. payload: policy_id, policy_name, agency, last_checked_at, review_days | (없음) 외부 지원사업 "90일이 지나면 관리자에게 갱신 알림" | X8 |
| ops_error_alert | 운영 담당 (settings `ops.error_alert.recipient_user_ids`, 비면 관리자 전원) (target: `error:<fingerprint>:<error_events id>`) | record_error_event에서 같은 fingerprint가 10분 창 안에 5번을 넘은 순간(창마다 한 번). payload: fingerprint, source, message(개인정보 지움), count, window_minutes, first_at, last_at | (없음) 시스템 유지보수 기능 "오류 알림" | X1 |
| access_review_due | 관리자 (target: `access_review:<YYYY>-Q<n>`) | access_review_notify(분기 첫날 09:00 KST, pg_cron). payload: quarter, deactivated_with_access, inactive_staff, inactive_days | (없음) 보안 기능 "정기 점검" (분기 1회 권한 점검) | X1 |
| result_corrected | 결과가 바뀐 신청자 (target: 신청 id:정정 id) | correct_result 직후. payload: application_id, program_id, program_title, from_status, result, reason, waitlist_no, confirm_due_at | (없음) 예외 상황 "결과 발표 후 오류 발견: 해당자에게 정정 알림" | X15 |
| company_cancelled | 기업 사정 취소된 신청자 (target: 신청 id:이력 id) | cancel_by_company 직후. payload: application_id, program_id, program_title, org_name, reason | (없음) 예외 상황 "기업이 면접 후 채용 취소" | X15 |
| result_appeal_submitted | 담당 상담사, 그 프로그램 운영 상담사 (target: 이의 신청 id) | submit_result_appeal 직후. payload: appeal_id, application_id, program_id, program_title, graduate_id, due_at | (없음) 예외 상황 "선발 결과 이의 신청" | X15 |
| result_appeal_answered | 이의 신청한 졸업생 (target: 이의 신청 id) | answer_appeal(선발 결과 이의) 직후. payload: appeal_id, application_id, program_title, decision, reason | (없음) 예외 상황 "선발 결과 이의 신청, 7일 안에 답변" | X15 |

## 스터디·동기부여 (X7)

메일 템플릿은 `lib/notify/templates-community.ts`. 받는 사람·시점·payload는 그 파일과 해당 PR 설명에 있다.

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| study_join_requested | 졸업생 | 해당 기능 참고 | (없음) 스터디 그룹 "비공개 그룹은 개설자 승인" | 스터디·동기부여 (X7) |
| study_join_approved | 졸업생 | 해당 기능 참고 | (없음) 스터디 그룹 "비공개 그룹은 개설자 승인" | 스터디·동기부여 (X7) |
| study_group_dormant | 졸업생 | 해당 기능 참고 | (없음) 스터디 그룹 "4주 동안 출석 기록이 없으면 휴면 처리, 멤버에게 해산 여부 묻기" | 스터디·동기부여 (X7) |
| cheer_message | 졸업생 | 해당 기능 참고 | (없음) 동기부여 장치 "수료·면접 진행 때 상담사가 짧은 메시지를 보낼 수 있음" | 스터디·동기부여 (X7) |

## 기업 파트너 포털 (X11)

메일 템플릿은 `lib/notify/templates-partners.ts`. 받는 사람·시점·payload는 그 파일과 해당 PR 설명에 있다.

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| partner_posting_submitted | 상담사·관리자·기업 | 해당 기능 참고 | 기업 포털 1단계: 공고 등록 → 관리자 검토 | 기업 파트너 포털 (X11) |
| partner_posting_reviewed | 상담사·관리자·기업 | 해당 기능 참고 | 기업 포털 1단계: 관리자 검토 결과(게시·수정 요청) | 기업 파트너 포털 (X11) |
| partner_interview_choose | 졸업생 | 해당 기능 참고 | 기업 포털 4단계: 통과자에게 면접 시간 선택 요청 | 기업 파트너 포털 (X11) |
| partner_interview_confirmed | 졸업생 | 해당 기능 참고 | 기업 포털 4단계: 면접 확정 메일(졸업생) | 기업 파트너 포털 (X11) |
| partner_interview_booked | 상담사·관리자·기업 | 해당 기능 참고 | 기업 포털 4단계: 면접 확정 메일(기업 담당자) | 기업 파트너 포털 (X11) |
| partner_result | 졸업생 | 해당 기능 참고 | 기업 포털 5단계: 결과 회신 → 졸업생에게 결과 알림 | 기업 파트너 포털 (X11) |
| partner_result_overdue | 상담사·관리자·기업 | 해당 기능 참고 | 기업 포털 5단계: 14일 안에 결과 미입력 → 관리자 알림 | 기업 파트너 포털 (X11) |
| partner_account_locked | 상담사·관리자·기업 | 해당 기능 참고 | 기업 포털: 90일 미로그인 계정 잠금 → 관리자 알림 | 기업 파트너 포털 (X11) |

## 동문 멘토링 (X12)

메일 템플릿은 `lib/notify/templates-mentoring.ts`. 받는 사람·시점·payload는 그 파일과 해당 PR 설명에 있다.

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| mentor_invited | 졸업생 | 해당 기능 참고 | 동문 멘토링 "진로취업지원팀이 초대한 동문" | 동문 멘토링 (X12) |
| mentor_registration_pending | 상담사·관리자·기업 | 해당 기능 참고 | 동문 멘토링 "재직 확인은 상담사가 승인" | 동문 멘토링 (X12) |
| mentor_reviewed | 졸업생 | 해당 기능 참고 | 동문 멘토링 "재직 확인은 상담사가 승인" | 동문 멘토링 (X12) |
| mentor_request_received | 졸업생 | 해당 기능 참고 | 동문 멘토링 "멘토가 7일 안에 수락·거절" | 동문 멘토링 (X12) |
| mentor_request_answered | 졸업생 | 해당 기능 참고 | 알림 정책 "멘토링 수락·일정" | 동문 멘토링 (X12) |
| mentor_request_expired | 졸업생 | 해당 기능 참고 | 동문 멘토링 "멘토가 7일 안에 수락·거절" (기한 지남) | 동문 멘토링 (X12) |
| mentor_request_cancelled | 졸업생 | 해당 기능 참고 | 동문 멘토링 (신청 취소) | 동문 멘토링 (X12) |
| mentor_slots_proposed | 졸업생 | 해당 기능 참고 | 알림 정책 "멘토링 수락·일정" (멘토가 시간 3개 제시) | 동문 멘토링 (X12) |
| mentor_session_scheduled | 졸업생 | 해당 기능 참고 | 알림 정책 "멘토링 수락·일정" (일정 확정, 화상 링크) | 동문 멘토링 (X12) |
| mentor_review_due | 졸업생 | 해당 기능 참고 | 동문 멘토링 "대화 후 양쪽 모두 3문항 별점 + 한 줄" | 동문 멘토링 (X12) |
| mentor_match_stopped | 졸업생 | 해당 기능 참고 | 동문 멘토링 "신고 접수 즉시 해당 매칭 중단" | 동문 멘토링 (X12) |
| mentor_report_received | 상담사·관리자·기업 | 해당 기능 참고 | 동문 멘토링 "신고 → 관리자 검토" | 동문 멘토링 (X12) |

## 서류 첨삭·모의면접 (X6)

메일 템플릿은 `lib/notify/templates-documents.ts`. 받는 사람·시점·payload는 그 파일과 해당 PR 설명에 있다.

<!-- prettier-ignore -->
| type | 받는 사람 | 시점 | 설계서 이벤트 | 만든 에픽 |
| --- | --- | --- | --- | --- |
| review_replied | 졸업생 | 해당 기능 참고 | 첨삭 회신 (설계서 "첨삭 회신: 상담사가 문단별 코멘트와 총평 작성, 알림 발송") | 서류 첨삭·모의면접 (X6) |
| review_requested | 상담사·관리자·기업 | 해당 기능 참고 | (없음, 임의) 첨삭 신청 — 담당 졸업생이 신청하면 담당 상담사에게 | 서류 첨삭·모의면접 (X6) |
| review_assigned | 상담사·관리자·기업 | 해당 기능 참고 | (없음, 임의) 관리자가 첨삭을 상담사에게 맡김 | 서류 첨삭·모의면접 (X6) |
| review_unassigned | 상담사·관리자·기업 | 해당 기능 참고 | 첨삭 미배정 (설계서 "마감 2일 전까지 미배정이면 관리자에게 알린다") | 서류 첨삭·모의면접 (X6) |
