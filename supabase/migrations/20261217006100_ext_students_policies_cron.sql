-- pglite:skip
-- X3 재학생 연계 · X8 외부 지원사업 연계 예약 작업 일정. PGlite에는 pg_cron이 없어 테스트에서 건너뛴다.
-- 작업 본문은 20261217006000_ext_students_policies.sql. pg_cron은 UTC로 돈다 (한국 시각 − 9시간).
-- cron.schedule은 같은 이름이 있으면 일정을 덮어쓰므로 다시 적용해도 된다.

create extension if not exists pg_cron;

-- 매일 한국 03:40 = 18:40 UTC (전날): 진로 확인 요청, 학위수여일 계정 전환, 환영 메일 (03:40은 임의 값, update_lifecycle 10분 뒤)
select cron.schedule('students_lifecycle', '40 18 * * *', $$select public.run_job('students_lifecycle')$$);

-- 매일 한국 09:10 = 00:10 UTC: 외부 지원사업 마지막 확인 90일 경과 → 관리자 갱신 알림 (09:10은 임의 값)
select cron.schedule('policies_review_check', '10 0 * * *', $$select public.run_job('policies_review_check')$$);
