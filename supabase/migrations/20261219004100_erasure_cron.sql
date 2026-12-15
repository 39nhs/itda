-- pglite:skip
-- finish_erasures (20261219004000): 매일 한국 03:30 = 18:30 UTC(전날). 시각은 임의 값.
-- 남은 로그인 계정 삭제와 보관 기간이 끝난 파일 삭제. 실패하면 다음 날 다시 한다.
select cron.schedule(
  'finish_erasures',
  '30 18 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/cron/finish_erasures',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  $$
);
