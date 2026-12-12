# 알림 type 목록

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
