-- pglite:skip
-- 예약 작업 일정 (계획서 "데이터·예약 작업 파이프라인" 표 11개 + extend_counselor_slots). PGlite에는 pg_cron·pg_net이 없어 테스트에서 건너뛴다.
-- 이 파일에는 pg_cron·pg_net에 기대는 것만 둔다. 작업 본문과 기록 함수는 20261215005000_notify_jobs.sql.
--
-- 시각: pg_cron은 UTC로 돈다. 한국 시각(KST, UTC+9) − 9시간으로 적었다. 예: 한국 03:00 = 전날 18:00 UTC.
-- 실행 방식
--   - DB 안에서 끝나는 작업: select public.run_job('<이름>') — job_runs 기록, 동시 실행 막기, 기능 스위치를 run_job이 맡는다.
--   - 메일·AI가 필요한 작업: pg_net으로 서버 경로 POST <app_url>/api/cron/<이름>, Authorization: Bearer <CRON_SECRET>.
--
-- 환경마다 한 번 Supabase Vault에 두 값을 넣는다 (저장소에는 올리지 않는다):
--   select vault.create_secret('https://<배포 주소>', 'app_url');
--   select vault.create_secret('<CRON_SECRET과 같은 값>', 'cron_secret');
-- cron.schedule은 같은 이름이 있으면 일정을 덮어쓰므로 이 파일은 다시 적용해도 된다.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- 10분마다: 확정 마감 지난 선발 포기 처리 → 대기 승격 (expire_confirmations가 promote_waitlist를 부른다)
select cron.schedule('expire_confirmations', '*/10 * * * *', $$select public.run_job('expire_confirmations')$$);

-- 10분마다 (5분 어긋나게): 승격 알림이 다음 발송 회차를 기다리지 않게 expire_confirmations 5분 뒤에 돈다
select cron.schedule(
  'send_due_notifications',
  '5-59/10 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/send_due_notifications',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  $$
);

-- 매일 한국 02:00 = 17:00 UTC (전날): 상담 슬롯 반복 일정의 2주 창 밀기 (E13 extend_counselor_slots).
-- 계획서 예약 작업 표에 없는 작업이라 이름(함수 이름 그대로)과 시각(02:00)은 임의 값이다.
select cron.schedule('extend_counselor_slots', '0 17 * * *', $$select public.run_job('extend_counselor_slots')$$);

-- 매일 한국 03:00 = 18:00 UTC (전날): 위험도 재계산 (recompute_risk_all)
select cron.schedule('recompute_risk', '0 18 * * *', $$select public.run_job('recompute_risk')$$);

-- 매일 한국 03:30 = 18:30 UTC (전날): 라이프사이클 상태 전이 update_lifecycle(now) (03:30은 임의 값)
select cron.schedule('update_lifecycle', '30 18 * * *', $$select public.run_job('update_lifecycle')$$);

-- 매일 한국 04:00 = 19:00 UTC (전날): 추천 점수(SQL refresh_recommendations_all) + 추천 이유 AI 문장(서버)
select cron.schedule(
  'refresh_recommendations',
  '0 19 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/refresh_recommendations',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  $$
);

-- 매일 한국 09:00 = 00:00 UTC: 초대 메일 첫 발송·7·21일 재발송 (invite_targets → 발송 → record_invites_sent, 09:00은 임의 값)
select cron.schedule(
  'send_invites',
  '0 0 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/send_invites',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  $$
);

-- 영업일(월~금) 한국 09:00 = 월~금 00:00 UTC: 위기 연락 미기록 확인 (09:00은 임의 값).
-- 공휴일·학교 휴무일은 빼지 않는다 (계획서 "결정이 필요한 사항": 공휴일 목록 관리 위치 미정).
select cron.schedule('crisis_followup_check', '0 0 * * 1-5', $$select public.run_job('crisis_followup_check')$$);

-- 매주 월 한국 09:00 = 월 00:00 UTC: 상담사 주간 요약
select cron.schedule(
  'weekly_digest',
  '0 0 * * 1',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/weekly_digest',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  $$
);

-- 매일 한국 10:00 = 01:00 UTC: 체크인 리마인드
select cron.schedule(
  'send_checkin_reminders',
  '0 1 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/send_checkin_reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  $$
);

-- 매월 1일 한국 09:00 = 1일 00:00 UTC: 관리자 월간 보고 (시각은 임의 값)
select cron.schedule(
  'monthly_report',
  '0 0 1 * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/monthly_report',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  $$
);

-- 매월 1일 한국 09:30 = 1일 00:30 UTC: 보존 기간 지난 개인정보 파기.
-- 설계서는 "매월 1일"만 정했다. 시각(09:30)은 임의 값이며, 실패하면 관리자에게 바로 알리도록 업무 시간에 둔다.
select cron.schedule('purge_expired_data', '30 0 1 * *', $$select public.run_job('purge_expired_data')$$);
