-- pglite:skip
-- 초대 메일 이어 보내기. 한 번에 보낼 수 있는 시간(약 40초)이 지나면 남은 사람 수를 job_runs.detail.remaining에 적고 끝나므로,
-- 남은 사람이 있을 때만 10분마다 다시 부른다. 한국 09:05~17:55 (UTC 0~8시, 시각은 임의 값).
-- 매일 09:00의 첫 발송(send_invites)은 그대로 둔다.

select cron.schedule(
  'send_invites_continue',
  '5-55/10 0-8 * * *',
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
  where coalesce((
    select (r.detail ->> 'remaining')::int
    from public.job_runs r
    where r.job_name = 'send_invites' and r.finished_at is not null
    order by r.started_at desc
    limit 1
  ), 0) > 0
  $$
);
