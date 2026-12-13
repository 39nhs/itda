-- pglite:skip
-- X12 동문 멘토링: 응답 기한(7일) 지난 신청 만료, 끝난 대화 마침 처리. PGlite에는 pg_cron이 없어 테스트에서 건너뛴다.
-- 작업 본문은 20261218004000_ext_mentoring.sql의 public.mentoring_expire(now).
--
-- job_kind·invoke_job_function(예약 작업 목록)은 여러 확장이 함께 고치는 함수라 이 PR에서 다시 만들지 않는다.
-- 합칠 때 목록에 'mentoring_expire'(sql)를 더하면 아래 일정을 run_job으로 바꾼다 (job_runs 기록·기능 스위치 job.mentoring_expire):
--   select cron.schedule('mentoring_expire', '25 * * * *', $$select public.run_job('mentoring_expire')$$);
-- 그 전까지는 함수를 바로 부른다. cron.schedule은 같은 이름이 있으면 일정을 덮어쓰므로 다시 적용해도 된다.

create extension if not exists pg_cron;

-- 매시 25분 (UTC·한국 같음, 임의 값)
select cron.schedule('mentoring_expire', '25 * * * *', $$select public.mentoring_expire(now())$$);
