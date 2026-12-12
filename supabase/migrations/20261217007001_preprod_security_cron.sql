-- pglite:skip
-- X1 정기 권한 점검 일정. PGlite에는 pg_cron이 없어 테스트에서 건너뛴다. 본문 함수는 20261217007000_preprod_security.sql.
-- pg_cron은 UTC로 돈다. 분기 첫날(1·4·7·10월 1일) 한국 09:00 = 00:00 UTC (09:00은 임의 값).
-- cron.schedule은 같은 이름이 있으면 일정을 덮어쓰므로 다시 적용해도 된다.
-- 오류 알림(ops_error_alert)은 따로 일정이 없다: record_error_event가 예약한 알림을 send_due_notifications(10분마다)가 보낸다.

create extension if not exists pg_cron;

select cron.schedule('access_review', '0 0 1 1,4,7,10 *', $$select public.access_review_notify()$$);
