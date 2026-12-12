-- pglite:skip
-- X14 데이터 정리 작업 일정. PGlite에는 pg_cron이 없어 테스트에서 건너뛴다. 작업 본문은 20261217004000_ext_ops_advanced.sql.
-- 매월 1일 한국 09:45 = 00:45 UTC: 만료된 초대 링크 정리 (purge_expired_data 15분 뒤, 시각은 임의 값)
select cron.schedule('purge_expired_invites', '45 0 1 * *', $$select public.run_job('purge_expired_invites')$$);
