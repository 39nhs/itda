-- 규칙 설정값 기본 행 (설계서 "관리자 기능 > 규칙 설정값")
-- 숫자 출처: 위험도 규칙 표, 선발 점수 표, 신청 규칙 표, 신청 절차, 알림 정책, 온보딩, 상담 예약 상세.
-- 설계서에 숫자가 없는 값은 줄 끝에 "-- 임의 값"으로 표시한다. 코드는 이 값을 settings에서 읽고 숫자를 박지 않는다.

insert into public.settings (key, value, description) values
  -- 위험도 배점 (위험도 규칙 표)
  ('risk.weights', '{
     "unemployed_6m": 2,
     "unemployed_12m": 3,
     "no_response_60d": 2,
     "mood_low": 3,
     "resting": 2,
     "no_counseling": 1
   }'::jsonb,
   '위험도 배점. 졸업 후 6개월 이상 미취업 +2(12개월 이상이면 +3, 둘 중 하나만), 60일 무응답 +2, 마음 상태 2 이하 +3, 쉬는 중 +2, 상담 이력 없음 +1'),
  -- 위험도 조건의 기준 숫자
  ('risk.conditions', '{
     "unemployed_months": 6,
     "unemployed_long_months": 12,
     "no_response_days": 60,
     "mood_low_max": 2
   }'::jsonb,
   '위험도 조건 기준: 미취업 6·12개월, 무응답 60일, 마음 상태 2 이하'),
  -- 위험도 기준점: 0~2 관심(watch), 3~5 주의(caution), 6 이상 긴급(urgent)
  ('risk.thresholds', '{"caution": 3, "urgent": 6}'::jsonb,
   '위험도 등급 기준점. 이 점수 이상이면 해당 등급'),

  -- 선발 점수 배점 (선발 점수 표)
  ('selection.weights', '{
     "job_match_max": 40,
     "eligibility_max": 20,
     "eligibility_mvp_points": 20,
     "unemployed_period_max": 20,
     "unemployed_period_step_months": 6,
     "unemployed_period_step_points": 5,
     "recent_engagement_max": 20,
     "recent_engagement_months": 3,
     "recent_selective_penalty": -10,
     "recent_selective_months": 6
   }'::jsonb,
   '선발 점수 배점. 직무 일치 최대 40, 자격·서류 최대 20(MVP는 자격 충족 시 20, 설계서의 임의 값), 미취업 기간 6개월마다 +5 최대 20, 최근 3개월 참여 최대 20, 최근 6개월 선발형 참여 -10'),

  -- 신청 규칙
  ('application.selective_limit', '3'::jsonb, '선발형 동시 신청 최대 수 (선착순은 제한 없음)'),
  ('application.confirm_hours', '48'::jsonb, '선발·승격 후 참여 확정 시간(시간). 프로그램 행의 confirm_hours 기본값'),
  ('application.cancel_deadline_days', '3'::jsonb, '프로그램 시작 며칠 전까지 자유 취소'),
  ('application.wishlist_limit', '10'::jsonb, '관심 담기 최대 수'),
  ('application.late_cancel_limit', '2'::jsonb, '늦은 취소 몇 회 누적 시 신청 제한'),

  -- 리마인드 주기 (알림 정책, 라이프사이클)
  ('reminder.checkin_days', '30'::jsonb, '마지막 체크인 후 체크인 리마인드까지 일수'),
  ('reminder.long_cycle_days', '90'::jsonb, '군 복무·해외 체류 리마인드 주기(일)'),
  ('reminder.resting_days', '60'::jsonb, '휴식 상태의 체크인 주기(일)'),
  ('reminder.resend_after_days', '7'::jsonb, '첫 리마인드 후 무응답이면 재발송까지 일수 (1회만)'),
  ('reminder.no_response_days', '60'::jsonb, '무응답 표시·연락 끊김 전환 기준(일)'),

  -- 초대 (온보딩)
  ('invite.expires_days', '14'::jsonb, '초대 링크 유효 기간(일)'),
  ('invite.resend_days', '[7, 21]'::jsonb, '초대 메일 재발송 시점(첫 발송 후 일수)'),

  -- 알림 정책
  ('notify.daily_limit', '3'::jsonb, '졸업생에게 보내는 알림 하루 최대 건수 (대기 승격·확정 마감 임박 제외)'),
  ('notify.quiet_hours', '{"start": "22:00", "end": "08:00", "tz": "Asia/Seoul"}'::jsonb, '야간 발송 금지 시간 (한국 시간)'),
  ('notify.bounce_limit', '3'::jsonb, '반송 몇 회 누적 시 "연락처 확인 필요" 표시'),

  -- 상담 예약 상세
  ('counseling.book_until_hours', '2'::jsonb, '상담 시작 몇 시간 전까지 예약 가능'),
  ('counseling.free_cancel_hours', '3'::jsonb, '상담 시작 몇 시간 전까지 자유 취소'),
  ('counseling.no_show_window_days', '30'::jsonb, '상담 노쇼를 세는 기간(일)'),
  ('counseling.no_show_limit', '2'::jsonb, '기간 안 노쇼 몇 회면 다음 예약에 상담사 승인 필요 (TODO(결정 필요) 예외 상황 표는 "제한 없음")'),
  ('counseling.open_weeks', '2'::jsonb, '상담 슬롯을 몇 주 앞까지 공개'),

  -- AI (비용·호출 제한)
  ('ai.daily_call_limit', '30'::jsonb, '사용자당 AI 하루 호출 한도'), -- 임의 값: 설계서에 숫자 없음
  -- 위기 대응 키워드 (settings에 두는 것은 설계서의 임의 결정)
  ('crisis.keywords', '[]'::jsonb, '위기 표현 키워드 목록. TODO(결정 필요) 학생상담센터와 함께 정해 채운다'); -- 임의 값: 목록은 비워 둠

-- 기능 스위치 기본값 (시스템 유지보수 기능). 이름은 임의로 정했다.
insert into public.feature_flags (name, enabled) values
  ('ai_summary', true),
  ('ai_recommendation_reason', true),
  ('kakao_alimtalk', false),
  ('job.expire_confirmations', true),
  ('job.send_due_notifications', true),
  ('job.recompute_risk', true),
  ('job.refresh_recommendations', true),
  ('job.send_checkin_reminders', true),
  ('job.weekly_digest', true),
  ('job.purge_expired_data', true),
  ('job.send_invites', true),
  ('job.update_lifecycle', true),
  ('job.crisis_followup_check', true),
  ('job.monthly_report', true);
