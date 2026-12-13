-- pglite:skip
-- 확장 B~D 예약 작업 일정 (20261218009000에서 작업 목록에 등록). pg_cron은 UTC로 돈다 (한국 시각 − 9시간).
-- 시각은 각 확장 PR이 정한 임의 값이다. 동문 멘토링(mentoring_expire)은 20261218004100이 따로 등록한다.
-- cron.schedule은 같은 이름이 있으면 덮어쓰므로 다시 적용해도 된다.

create extension if not exists pg_cron;

-- X7 스터디: 매주 월 한국 10:00 = 01:00 UTC, 4주 출석 없는 그룹 휴면 처리 (임의 값)
select cron.schedule('study_groups_dormancy', '0 1 * * 1', $$select public.run_job('study_groups_dormancy')$$);

-- X11 기업 포털: 매일 한국 09:20 = 00:20 UTC, 결과 회신 14일 지연 → 관리자 알림 (임의 값)
select cron.schedule('partner_result_overdue_check', '20 0 * * *', $$select public.run_job('partner_result_overdue_check')$$);

-- X11 기업 포털: 매일 한국 03:50 = 18:50 UTC(전날), 90일 미로그인 계정 잠금 (임의 값)
select cron.schedule('partner_lock_inactive', '50 18 * * *', $$select public.run_job('partner_lock_inactive')$$);

-- X6 서류 첨삭: 매일 한국 09:20 = 00:20 UTC, 마감 2일 전 미배정 → 관리자 알림 (임의 값)
select cron.schedule('review_deadline_check', '25 0 * * *', $$select public.run_job('review_deadline_check')$$);

-- X10·X9 외부 연동 (기능 스위치가 꺼져 있으면 아무것도 하지 않음): collect_work24_postings, 0 21 * * * UTC (임의 값)
select cron.schedule(
  'collect_work24_postings',
  '0 21 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/collect_work24_postings',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  $$
);

-- X10·X9 외부 연동 (기능 스위치가 꺼져 있으면 아무것도 하지 않음): sync_academic_roster, 30 17 * * * UTC (임의 값)
select cron.schedule(
  'sync_academic_roster',
  '30 17 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/sync_academic_roster',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  $$
);
