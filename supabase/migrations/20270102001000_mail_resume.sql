-- 메일 발송이 끊겨도 이어지게 (lib/jobs/run.ts, lib/notify/dispatch.ts와 한 묶음)
--
-- 1. 위기 신호 메일을 다른 알림보다 먼저 보낸다. send_due_notifications는 한 번에 200건까지 오래된 순서로 고르므로,
--    오픈 안내가 수백 건 밀려 있으면 담당 상담사에게 가는 위기 신호가 다음 회차로 넘어갈 수 있었다.
--    (notify.urgent_types의 나머지 효과인 야간 금지·하루 한도 예외는 졸업생 메일에만 있어 상담사 알림에는 영향이 없다)
-- 2. 서버가 도중에 죽어 끝나지 않은 실행은 10분 뒤 다음 회차가 이어받는다. 60분이면 그동안 모든 메일이 멈춘다.
--    서버 경로 작업은 1분 안에 끝나고(maxDuration 60), DB 작업은 잠금으로 겹침을 막으므로 10분이면 충분하다. (10분은 임의 값)
-- 초대 메일을 나눠 이어 보내는 일정은 20270102001100_mail_resume_cron.sql.

update public.settings
   set value = value || '["crisis_signal", "crisis_followup_missing"]'::jsonb
 where key = 'notify.urgent_types'
   and not value ? 'crisis_signal';

update public.settings
   set value = '10'::jsonb
 where key = 'jobs.stale_minutes'
   and value = '60'::jsonb;
