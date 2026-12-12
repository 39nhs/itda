-- E17 알림 발송 · E19 예약 작업 실행 (계획서 "데이터·예약 작업 파이프라인")
--
-- 이 파일에 있는 것
--   1. 작업 실행 틀: job_kind, job_enabled, begin_job_run, finish_job_run, run_job (job_runs 기록, 같은 작업 동시 실행 막기, 기능 스위치)
--   2. 알림 발송: claim_due_notifications(보낼 것·미룰 것·건너뛸 것 고르기), record_notification_result(결과 기록),
--      contact_check_needed(반송 누적 → "연락처 확인 필요")
--   3. 예약 작업 본문: purge_expired_data, crisis_followup_check, enqueue_checkin_reminders(+ checkin_reminder_targets),
--      enqueue_weekly_digest(+ weekly_digest_targets), enqueue_monthly_report(+ monthly_report_data),
--      prepare_recommendation_reasons·save_recommendation_reason(추천 이유 AI 문장, recommendation_reason_cache)
--   pg_cron 일정은 20261215005100_cron_schedule.sql (PGlite에서 건너뜀).
--
-- 다른 에픽의 작업 함수(expire_confirmations, recompute_risk, refresh_recommendations, update_lifecycle)는
-- 이 파일에서 만들지 않는다. invoke_job_function이 실행 시점에 pg_proc에서 찾아 있을 때만 부른다.
--
-- 오류는 메시지에 코드만 넣는다: invalid_input, unknown_job, job_disabled, job_running, not_found, forbidden

-- ───────────────────────────── 설정값 ─────────────────────────────
-- 숫자와 목록은 settings에서 읽는다. 이미 있는 키는 건드리지 않는다.

insert into public.settings (key, value, description) values
  ('notify.urgent_types', '["waitlist_promoted", "confirm_due_soon"]'::jsonb,
   '야간 금지·하루 한도의 예외인 알림 type (설계서 알림 정책: 대기 승격, 확정 마감 임박)'),
  ('notify.consent_types',
   '["checkin_reminder", "checkin_reminder_resend", "recommendation_digest", "program_completed", "interview_result_check"]'::jsonb,
   '선택 동의(알림 수신)가 있어야 보내는 알림 type (설계서 알림 정책 표의 "동의 필요: 예")'),
  ('notify.max_retries', '3'::jsonb, '발송 실패 시 다시 보내는 횟수. 넘으면 실패로 기록'),
  ('notify.batch_size', '200'::jsonb, 'send_due_notifications 한 번에 고르는 최대 건수'), -- 임의 값
  ('jobs.stale_minutes', '60'::jsonb, '이 시간(분)이 지나도 끝나지 않은 작업 기록은 중단된 것으로 보고 새 실행을 허용'), -- 임의 값
  ('jobs.alert_on_failure', '["purge_expired_data", "crisis_followup_check"]'::jsonb,
   '실패하면 관리자에게 즉시 알리는 작업 (계획서 예약 작업 표 "실패하면")'),
  ('retention.years', '3'::jsonb, '개인 식별 정보 보존 기간(년). 취업 확인·마지막 접속 기준 (설계서 개인정보와 보안 > 파기)'),
  ('ai.reason_batch_limit', '50'::jsonb, 'refresh_recommendations 한 번에 AI로 새로 쓰는 추천 이유 최대 건수'), -- 임의 값
  ('reminder.biweekly_days', '14'::jsonb, '연락 빈도를 격주로 고른 졸업생의 체크인 리마인드 주기(일)') -- 임의 값
on conflict (key) do nothing;

-- 기능 스위치: 예약 작업 표에 없던 작업 (나머지 job.* 11개는 20261214000500_settings_defaults.sql)
insert into public.feature_flags (name, enabled) values ('job.extend_counselor_slots', true)
on conflict (name) do nothing;

-- ───────────────────────────── 테이블 컬럼 추가 ─────────────────────────────

alter table public.notifications
  add column status_reason text, -- 추가(임의): 건너뜀·미룸·실패 이유 코드 (quiet_hours, daily_limit, contact_stopped, no_api_key ...)
  add column bounced_at timestamptz, -- 추가(임의): 반송 시각. 반송 누적 수는 contact_check_needed가 센다
  add column provider_id text; -- 추가(임의): 메일 발송 서비스(Resend)의 메시지 id

create index notifications_user_sent_idx on public.notifications (user_id, sent_at) where status = 'sent';
create index notifications_bounced_idx on public.notifications (user_id) where bounced_at is not null;

alter table public.job_runs
  add column triggered_by uuid, -- 추가(임의): 관리자가 다시 실행한 경우 그 관리자 id (예약 실행이면 null)
  add column detail jsonb; -- 추가(임의): 처리 내역 (보냄·미룸·건너뜀 수 등)

create index job_runs_running_idx on public.job_runs (job_name) where finished_at is null;

-- 추천 이유 AI 문장 캐시: (졸업생, 프로그램, 체크인 버전, 프롬프트 버전)당 한 번만 AI를 부른다 (계획서 E14 "추천 이유 캐시").
-- cache_key는 lib/ai의 recommendationReasonCacheKey 형식. 서버(service_role)만 쓴다.
create table public.recommendation_reason_cache (
  cache_key text primary key,
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  item_id uuid not null,
  reason text not null,
  model text,
  created_at timestamptz not null default now()
);
create index recommendation_reason_cache_graduate_idx on public.recommendation_reason_cache (graduate_id);
alter table public.recommendation_reason_cache enable row level security;
revoke all on table public.recommendation_reason_cache from anon, authenticated;
grant select, insert, update, delete on table public.recommendation_reason_cache to service_role;

-- ───────────────────────────── 1. 작업 실행 틀 ─────────────────────────────

-- 계획서 예약 작업 표의 11개 + extend_counselor_slots(E13 상담 슬롯 2주 창 밀기, 표에 없어 임의로 더함). sql = DB 안에서 끝남(run_job), server = 서버 경로(app/api/cron/[job])가 처리
create function public.job_kind(p_job_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_job_name in ('expire_confirmations', 'recompute_risk', 'purge_expired_data', 'update_lifecycle', 'crisis_followup_check',
                        'extend_counselor_slots')
      then 'sql'
    when p_job_name in ('send_due_notifications', 'refresh_recommendations', 'send_checkin_reminders', 'weekly_digest',
                        'send_invites', 'monthly_report')
      then 'server'
  end
$$;

-- 기능 스위치 'job.<작업 이름>'. 행이 없으면 켜진 것으로 본다.
create function public.job_enabled(p_job_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select f.enabled from public.feature_flags f where f.name = 'job.' || p_job_name), true)
$$;

-- 관리자 전원에게 알림 예약. 같은 (관리자, type, target)은 한 번만 (enqueue_notification).
create function public.notify_admins(p_type text, p_target_id text, p_payload jsonb default '{}'::jsonb)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_admin uuid;
  v_n int := 0;
begin
  for v_admin in select u.id from public.users u where u.role = 'admin' and u.is_active loop
    perform public.enqueue_notification(v_admin, p_type, p_target_id, coalesce(p_payload, '{}'::jsonb));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- 작업 시작 기록. 같은 작업이 이미 돌고 있으면 job_running.
--   - 트랜잭션 advisory lock으로 같은 작업의 시작 판정을 한 줄로 세운다. run_job처럼 한 트랜잭션 안에서 끝나는
--     작업은 이 잠금을 작업이 끝날 때까지 쥔다.
--   - 서버 경로 작업은 요청이 여러 번(RPC 여러 개)이라 잠금을 이어서 쥘 수 없으므로, 끝나지 않은 job_runs 행이
--     있으면 거절한다. jobs.stale_minutes보다 오래된 미완료 행은 중단된 것으로 닫는다.
--   - p_force(관리자 다시 실행)는 기능 스위치를 무시한다. 동시 실행 막기는 무시하지 않는다.
create function public.begin_job_run(p_job_name text, p_force boolean default false, p_triggered_by uuid default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_stale int := coalesce((public.get_setting('jobs.stale_minutes'))::int, 60);
  v_id uuid;
begin
  if public.job_kind(p_job_name) is null then
    raise exception 'unknown_job' using detail = coalesce(p_job_name, '');
  end if;
  if not coalesce(p_force, false) and not public.job_enabled(p_job_name) then
    raise exception 'job_disabled' using detail = p_job_name;
  end if;
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('itda.job:' || p_job_name, 0)) then
    raise exception 'job_running' using detail = p_job_name;
  end if;

  update public.job_runs r
     set finished_at = pg_catalog.clock_timestamp(),
         error = coalesce(r.error, 'stale: 끝나지 않고 멈춘 실행')
   where r.job_name = p_job_name
     and r.finished_at is null
     and r.started_at < pg_catalog.clock_timestamp() - pg_catalog.make_interval(mins => v_stale);

  if exists (select 1 from public.job_runs r where r.job_name = p_job_name and r.finished_at is null) then
    raise exception 'job_running' using detail = p_job_name;
  end if;

  insert into public.job_runs (job_name, started_at, triggered_by)
  values (p_job_name, pg_catalog.clock_timestamp(), p_triggered_by)
  returning id into v_id;
  return v_id;
end;
$$;

-- 작업 끝 기록. 이미 끝난 실행이면 아무것도 하지 않는다(멱등).
-- 오류가 있고 jobs.alert_on_failure에 든 작업이면 관리자에게 job_failed 알림을 예약한다.
create function public.finish_job_run(
  p_run_id uuid,
  p_processed int default 0,
  p_error text default null,
  p_detail jsonb default null
) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_run public.job_runs%rowtype;
begin
  update public.job_runs r
     set finished_at = pg_catalog.clock_timestamp(),
         processed_count = greatest(coalesce(p_processed, 0), 0),
         error = nullif(left(p_error, 2000), ''),
         detail = coalesce(p_detail, r.detail)
   where r.id = p_run_id
     and r.finished_at is null
  returning * into v_run;

  if not found then
    return;
  end if;

  if v_run.error is not null and v_run.job_name in (
    select pg_catalog.jsonb_array_elements_text(coalesce(public.get_setting('jobs.alert_on_failure'), '[]'::jsonb))
  ) then
    perform public.notify_admins(
      'job_failed',
      'job_failed:' || v_run.id,
      jsonb_build_object('job_name', v_run.job_name, 'run_id', v_run.id, 'error', left(v_run.error, 300))
    );
  end if;
end;
$$;

-- 다른 에픽이 만드는 작업 함수를 찾아 부른다 (작업 이름 → 함수 이름은 아래 case).
--   recompute_risk → recompute_risk_all(now), refresh_recommendations → refresh_recommendations_all(now),
--   update_lifecycle → update_lifecycle(now), expire_confirmations → expire_confirmations(),
--   extend_counselor_slots → extend_counselor_slots()
-- 인자가 모두 기본값이면 인자 없이, 기본값 없는 timestamptz 인자 하나면 now()를 넣어 부른다. 없으면 {"installed": false}.
-- 결과가 숫자면 처리 건수로, 객체면 processed/count/created 키를 처리 건수로 본다.
-- pg_cron(JWT 없음)에서 불렸을 때는 이 트랜잭션 안에서만 service_role 클레임을 넣는다. 작업 함수 중
-- extend_counselor_slots처럼 auth.role() = 'service_role'을 확인하는 것이 있기 때문이다.
-- (이 함수와 run_job은 service_role과 소유자만 실행할 수 있다)
create function public.invoke_job_function(p_fn text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_fn text;
  v_proc record;
  v_call text;
  v_result jsonb;
  v_count bigint;
begin
  v_fn := case p_fn
    when 'recompute_risk' then 'recompute_risk_all'
    when 'refresh_recommendations' then 'refresh_recommendations_all'
    when 'update_lifecycle' then 'update_lifecycle'
    when 'expire_confirmations' then 'expire_confirmations'
    when 'extend_counselor_slots' then 'extend_counselor_slots'
  end;
  if v_fn is null then
    raise exception 'invalid_input' using detail = coalesce(p_fn, '');
  end if;

  select p.prorettype, p.proretset, p.pronargs, p.pronargdefaults
    into v_proc
    from pg_catalog.pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = v_fn
     and (
       p.pronargs = p.pronargdefaults
       or (p.pronargs = 1 and p.proargtypes[0] = 'pg_catalog.timestamptz'::pg_catalog.regtype)
     )
   order by p.pronargs
   limit 1;

  if not found then
    return jsonb_build_object('installed', false, 'function', v_fn, 'processed', 0);
  end if;

  if coalesce(auth.role(), 'anon') <> 'service_role' then
    perform pg_catalog.set_config('request.jwt.claims', '{"role": "service_role"}', true);
  end if;

  v_call := format('public.%I(%s)', v_fn, case when v_proc.pronargs = v_proc.pronargdefaults then '' else 'now()' end);

  if v_proc.proretset then
    execute format('select count(*) from %s', v_call) into v_count;
    return jsonb_build_object('installed', true, 'function', v_fn, 'processed', v_count);
  elsif v_proc.prorettype = 'pg_catalog.void'::pg_catalog.regtype then
    execute format('select %s', v_call);
    return jsonb_build_object('installed', true, 'function', v_fn, 'processed', null);
  end if;

  execute format('select pg_catalog.to_jsonb(%s)', v_call) into v_result;
  return jsonb_build_object(
    'installed', true,
    'function', v_fn,
    'processed', case jsonb_typeof(v_result)
                   when 'number' then v_result
                   when 'object' then coalesce(v_result -> 'processed', v_result -> 'count', v_result -> 'created',
                                               v_result -> 'processed_count')
                 end,
    'result', v_result
  );
end;
$$;

-- DB 안에서 끝나는 작업 실행 (pg_cron이 부르고, 관리자 다시 실행도 같은 함수).
-- 시작·끝·처리 건수·오류를 job_runs에 남긴다. 작업 본문 오류는 잡아서 기록하고 본문의 변경만 되돌린다.
-- 꺼져 있거나 이미 돌고 있으면 예외 대신 {"skipped": "job_disabled" | "job_running"}을 돌려준다.
create function public.run_job(p_job_name text, p_force boolean default false, p_triggered_by uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_run uuid;
  v_processed int := 0;
  v_res jsonb;
  v_err text;
begin
  if public.job_kind(p_job_name) is distinct from 'sql' then
    raise exception 'unknown_job' using detail = coalesce(p_job_name, '');
  end if;

  begin
    v_run := public.begin_job_run(p_job_name, p_force, p_triggered_by);
  exception when others then
    if sqlerrm in ('job_disabled', 'job_running') then
      return jsonb_build_object('job_name', p_job_name, 'skipped', sqlerrm);
    end if;
    raise;
  end;

  begin
    case p_job_name
      when 'purge_expired_data' then
        v_processed := public.purge_expired_data();
      when 'crisis_followup_check' then
        v_processed := public.crisis_followup_check();
      else
        v_res := public.invoke_job_function(p_job_name);
        if not (v_res ->> 'installed')::boolean then
          v_err := 'not_installed: public.' || (v_res ->> 'function') || '()';
        end if;
        v_processed := coalesce(round((v_res ->> 'processed')::numeric)::int, 0);
    end case;
  exception when others then
    v_err := sqlerrm;
  end;

  perform public.finish_job_run(v_run, v_processed, v_err, v_res);
  return jsonb_build_object('job_name', p_job_name, 'run_id', v_run, 'processed', v_processed, 'error', v_err);
end;
$$;

-- ───────────────────────────── 2. 알림 발송 ─────────────────────────────

-- 발송할 때가 된(scheduled_at <= p_now) pending 알림을 골라 판정한다 (send_due_notifications의 1단계).
--   skipped  : 비활성 계정, 연락 중단(notification_prefs 'all' 꺼짐 — E23은 이때 종결로 바꾼다), 종결 상태, 종류별 수신 끔,
--              선택 동의가 필요한 type인데 동의 없음, payload.expires_at 지남, 알림톡(확장), 메일 주소 없음
--   deferred : 졸업생 메일이 야간(notify.quiet_hours, 한국 시간) → 끝나는 시각으로,
--              오늘(한국 날짜) 보낸 메일이 notify.daily_limit 이상 → 다음 날 야간이 끝나는 시각으로 미룸
--              (notify.urgent_types는 둘 다 예외. 상담사·관리자에게 가는 알림은 둘 다 적용하지 않음)
--   in_app   : 앱 안 알림함 전용. 바로 sent로 표시
--   send     : 서버가 메일을 보내고 record_notification_result로 결과를 남긴다 (상태는 pending 그대로)
-- skipped/deferred/in_app은 이 함수가 바로 기록하고, 모두 돌려줘 서버가 건수를 센다.
create function public.claim_due_notifications(p_limit int default null, p_now timestamptz default now())
returns table (
  id uuid,
  user_id uuid,
  type text,
  target_id text,
  channel text,
  email text,
  name text,
  role text,
  payload jsonb,
  retry_count int,
  decision text,
  reason text,
  next_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit int := coalesce(p_limit, (public.get_setting('notify.batch_size'))::int, 200);
  v_daily int := coalesce((public.get_setting('notify.daily_limit'))::int, 3);
  v_quiet jsonb := coalesce(public.get_setting('notify.quiet_hours'), '{}'::jsonb);
  v_tz text := coalesce(v_quiet ->> 'tz', 'Asia/Seoul');
  v_qstart time := coalesce((v_quiet ->> 'start')::time, '22:00'::time);
  v_qend time := coalesce((v_quiet ->> 'end')::time, '08:00'::time);
  v_urgent text[] := array(
    select pg_catalog.jsonb_array_elements_text(coalesce(public.get_setting('notify.urgent_types'), '[]'::jsonb))
  );
  v_consent text[] := array(
    select pg_catalog.jsonb_array_elements_text(coalesce(public.get_setting('notify.consent_types'), '[]'::jsonb))
  );
  v_local timestamp := p_now at time zone v_tz;
  v_t time := v_local::time;
  v_day_start timestamptz := (v_local::date)::timestamp at time zone v_tz;
  v_day_end timestamptz := (v_local::date + 1)::timestamp at time zone v_tz;
  v_is_quiet boolean;
  v_quiet_until timestamptz;
  v_next_day timestamptz := (v_local::date + 1 + v_qend) at time zone v_tz;
  v_batch jsonb := '{}'::jsonb;
  v_used int;
  r record;
begin
  if v_qstart > v_qend then
    v_is_quiet := v_t >= v_qstart or v_t < v_qend;
    v_quiet_until := (case when v_t >= v_qstart then v_local::date + 1 else v_local::date end + v_qend) at time zone v_tz;
  else
    v_is_quiet := v_t >= v_qstart and v_t < v_qend;
    v_quiet_until := (v_local::date + v_qend) at time zone v_tz;
  end if;

  for r in
    select
      n.id, n.user_id, n.type, n.target_id, n.channel, n.payload, n.retry_count,
      u.email, u.name, u.role, u.is_active,
      g.status as grad_status,
      g.consent_optional,
      (select p.enabled from public.notification_prefs p where p.user_id = n.user_id and p.type = 'all') as pref_all,
      (select p.enabled from public.notification_prefs p where p.user_id = n.user_id and p.type = n.type) as pref_type,
      n.type = any (v_urgent) as urgent
    from public.notifications n
    join public.users u on u.id = n.user_id
    left join public.graduates g on g.user_id = n.user_id
    where n.status = 'pending'
      and n.scheduled_at <= p_now
    order by (n.type = any (v_urgent)) desc, n.scheduled_at, n.created_at
    limit v_limit
    for update of n skip locked
  loop
    id := r.id;
    user_id := r.user_id;
    type := r.type;
    target_id := r.target_id;
    channel := r.channel;
    email := r.email;
    name := r.name;
    role := r.role;
    payload := r.payload;
    retry_count := r.retry_count;
    decision := 'send';
    reason := null;
    next_at := null;

    if not r.is_active then
      decision := 'skipped'; reason := 'inactive';
    elsif r.pref_all is false then
      decision := 'skipped'; reason := 'contact_stopped';
    elsif r.grad_status = 'closed' then
      decision := 'skipped'; reason := 'closed';
    elsif r.pref_type is false then
      decision := 'skipped'; reason := 'pref_off';
    elsif r.role = 'graduate' and r.type = any (v_consent)
          and coalesce((r.consent_optional ->> 'notifications')::boolean, false) is not true then
      decision := 'skipped'; reason := 'no_consent';
    elsif r.payload ? 'expires_at' and (r.payload ->> 'expires_at')::timestamptz <= p_now then
      decision := 'skipped'; reason := 'expired';
    elsif r.channel = 'in_app' then
      decision := 'in_app';
    elsif r.channel <> 'email' then
      decision := 'skipped'; reason := 'channel_unavailable';
    elsif coalesce(btrim(r.email), '') = '' then
      decision := 'skipped'; reason := 'no_email';
    elsif r.role = 'graduate' and not r.urgent then
      if v_is_quiet then
        decision := 'deferred'; reason := 'quiet_hours'; next_at := v_quiet_until;
      else
        select count(*)::int into v_used
          from public.notifications x
         where x.user_id = r.user_id
           and x.status = 'sent'
           and x.channel = 'email'
           and x.sent_at >= v_day_start
           and x.sent_at < v_day_end
           and not (x.type = any (v_urgent));
        v_used := v_used + coalesce((v_batch ->> r.user_id::text)::int, 0);
        if v_used >= v_daily then
          decision := 'deferred'; reason := 'daily_limit'; next_at := v_next_day;
        else
          v_batch := v_batch || jsonb_build_object(r.user_id::text, coalesce((v_batch ->> r.user_id::text)::int, 0) + 1);
        end if;
      end if;
      -- 미룬 시각이 유효 기간을 넘으면 보내지 않는다 (예: 오픈 30분 전 예고)
      if decision = 'deferred' and r.payload ? 'expires_at' and (r.payload ->> 'expires_at')::timestamptz <= next_at then
        decision := 'skipped'; reason := 'expired'; next_at := null;
      end if;
    end if;

    if decision = 'skipped' then
      update public.notifications n set status = 'skipped', status_reason = reason where n.id = r.id;
    elsif decision = 'deferred' then
      update public.notifications n set scheduled_at = next_at, status_reason = reason where n.id = r.id;
    elsif decision = 'in_app' then
      update public.notifications n set status = 'sent', sent_at = p_now, status_reason = null where n.id = r.id;
    end if;

    return next;
  end loop;
end;
$$;

-- 메일 발송 결과 기록 (send_due_notifications의 2단계).
--   sent    : 보냄
--   failed  : 일시 실패. retry_count + 1, notify.max_retries를 넘으면 failed, 아니면 pending으로 두어 다음 회차에 재시도
--   bounced : 받는 주소 문제(반송). 다시 보내지 않고 failed + bounced_at. 이미 sent인 건(나중에 반송 통지)도 받는다
--   skipped : 보내지 않음 (메일 키 없음, 테스트 수신 주소 없음 등). p_reason에 이유
-- pending이 아닌 건(이미 결과가 있음)은 바꾸지 않고 현재 상태를 돌려준다(멱등).
create function public.record_notification_result(
  p_id uuid,
  p_result text,
  p_reason text default null,
  p_provider_id text default null
) returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_max int := coalesce((public.get_setting('notify.max_retries'))::int, 3);
  v_n public.notifications%rowtype;
begin
  if p_result is null or p_result not in ('sent', 'failed', 'bounced', 'skipped') then
    raise exception 'invalid_input' using detail = coalesce(p_result, '');
  end if;

  select * into v_n from public.notifications n where n.id = p_id for update;
  if not found then
    raise exception 'not_found';
  end if;

  if p_result = 'bounced' and v_n.status in ('pending', 'sent') and v_n.bounced_at is null then
    update public.notifications n
       set status = 'failed', bounced_at = now(), status_reason = coalesce(p_reason, 'bounced')
     where n.id = p_id;
    return 'failed';
  end if;

  if v_n.status <> 'pending' then
    return v_n.status;
  end if;

  if p_result = 'sent' then
    update public.notifications n
       set status = 'sent', sent_at = now(), provider_id = p_provider_id, status_reason = null
     where n.id = p_id;
    return 'sent';
  elsif p_result = 'skipped' then
    update public.notifications n set status = 'skipped', status_reason = p_reason where n.id = p_id;
    return 'skipped';
  end if;

  -- failed: 일시 실패
  update public.notifications n
     set retry_count = n.retry_count + 1,
         status = case when n.retry_count + 1 > v_max then 'failed' else 'pending' end,
         status_reason = p_reason
   where n.id = p_id
  returning n.status into v_n.status;
  return v_n.status;
end;
$$;

-- "연락처 확인 필요" 표시용: 반송이 notify.bounce_limit번 이상 쌓인 사용자.
-- 상담사는 담당 졸업생만, 관리자는 전부, 서버(service_role)는 전부 본다.
create function public.contact_check_needed()
returns table (user_id uuid, bounce_count int, last_bounced_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select n.user_id, count(*)::int, max(n.bounced_at)
    from public.notifications n
   where n.bounced_at is not null
     and (auth.role() = 'service_role' or public.is_admin() or public.is_assigned_counselor(n.user_id))
   group by n.user_id
  having count(*) >= coalesce((public.get_setting('notify.bounce_limit'))::int, 3)
$$;

-- ───────────────────────────── 3. 예약 작업 본문 ─────────────────────────────

-- 개인정보 파기 (설계서 "개인정보와 보안 > 파기", 운영 정책 "데이터 보존").
--   대상: (1) 탈퇴(비활성: users.is_active = false)한 졸업생 — 즉시
--        (2) 마지막 활동(가입, 마지막 접속, 마지막 체크인, 취업 확인 중 가장 늦은 시각)이 retention.years년 지난 졸업생
--        (3) 가입하지 않은 명단 행 중 마지막 초대(없으면 업로드)가 retention.years년 지난 것
--   하는 일: 이름·이메일·학번·연락처·생년월일과 자유 입력(체크인 메모, 상담 메모, 이의 신청 사유, 증빙 파일 주소)을 지운다.
--   남기는 것: 학과·학위·졸업일, 체크인 선택 답, 신청·참여·취업 회사, 이벤트 — 통계용 집계에 쓴다.
--   같은 졸업생을 두 번 처리하지 않는다(학번이 'purged:'로 바뀐 행은 건너뜀). 처리한 졸업생 수를 돌려준다.
create function public.purge_expired_data(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_years int := coalesce((public.get_setting('retention.years'))::int, 3);
  v_cutoff timestamptz := p_now - pg_catalog.make_interval(years => v_years);
  v_ids uuid[];
  v_student_nos text[];
  v_roster int := 0;
  v_auth_error text;
begin
  select coalesce(array_agg(t.user_id), '{}'), coalesce(array_agg(t.student_no), '{}')
    into v_ids, v_student_nos
    from (
      select g.user_id, g.student_no
        from public.graduates g
        join public.users u on u.id = g.user_id
        left join auth.users au on au.id = g.user_id
       where g.student_no not like 'purged:%'
         and (
           u.is_active = false
           or greatest(
                u.created_at,
                au.last_sign_in_at,
                (select max(c.created_at) from public.checkins c where c.graduate_id = g.user_id),
                (select max(e.verified_at) from public.employments e where e.graduate_id = g.user_id)
              ) < v_cutoff
         )
    ) t;

  if cardinality(v_ids) > 0 then
    update public.graduates g
       set student_no = 'purged:' || replace(g.user_id::text, '-', ''),
           phone = null,
           consent_optional = '{}'::jsonb,
           contact_prefs = '{}'::jsonb,
           status = 'closed'
     where g.user_id = any (v_ids);

    update public.users u set email = null, name = null, is_active = false where u.id = any (v_ids);
    delete from public.graduate_roster r where r.student_no = any (v_student_nos);
    update public.checkins c set memo = null where c.graduate_id = any (v_ids) and c.memo is not null;
    delete from public.checkin_drafts d where d.graduate_id = any (v_ids);
    update public.counseling_sessions s
       set note = null, ai_summary = null, question = null, next_action = null
     where s.graduate_id = any (v_ids);
    update public.employments e set proof_file_url = null, end_reason = null where e.graduate_id = any (v_ids);
    update public.appeals a set reason = '(파기됨)', file_url = null, answer_reason = null where a.graduate_id = any (v_ids);
    update public.recommendations r set reason = null where r.graduate_id = any (v_ids);
    delete from public.recommendation_reason_cache c where c.graduate_id = any (v_ids);
    delete from public.notifications n where n.user_id = any (v_ids);
    delete from public.notification_prefs p where p.user_id = any (v_ids);
    update public.ai_calls a set user_id = null where a.user_id = any (v_ids);

    -- 로그인 계정의 식별 정보. auth 스키마 권한이 없는 환경이면 public 쪽 파기는 그대로 두고 감사 로그에 남긴다.
    begin
      update auth.users au set email = null, raw_user_meta_data = '{}'::jsonb where au.id = any (v_ids);
      if pg_catalog.to_regclass('auth.identities') is not null then
        execute 'update auth.identities set identity_data = ''{}''::jsonb where user_id = any ($1)' using v_ids;
      end if;
    exception when others then
      v_auth_error := sqlerrm;
    end;
  end if;

  delete from public.graduate_roster r
   where r.registered_at is null
     and coalesce(r.last_invited_at, r.imported_at) < v_cutoff;
  get diagnostics v_roster = row_count;

  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (
    null,
    'purge_expired_data',
    null,
    jsonb_build_object('graduates', cardinality(v_ids), 'roster_rows', v_roster, 'cutoff', v_cutoff, 'auth_error', v_auth_error)
  );

  return cardinality(v_ids);
end;
$$;

-- 위기 신호 뒤 연락 결과가 기록되지 않은 건 → 관리자 알림 (설계서 위기 대응 프로토콜, E24).
-- 위기 신호는 counselor_tasks.kind = 'crisis_contact'(submit_checkin의 raise_crisis_signal이 만듦, 기한 = 같은 영업일
-- 또는 다음 영업일 오전)로 본다. 기한(due_at)이 지났는데 끝나지 않았고, 신호 뒤에 contacts 기록도 없는 것.
-- 같은 건은 한 번만 알린다(target_id = 'crisis_followup:<task id>'). 새로 알린 건수를 돌려준다.
create function public.crisis_followup_check(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n int := 0;
  r record;
begin
  for r in
    select t.id, t.graduate_id, t.created_at, t.due_at, cu.name as counselor_name
      from public.counselor_tasks t
      left join public.users cu on cu.id = t.counselor_id
     where t.kind = 'crisis_contact'
       and t.done_at is null
       and coalesce(t.due_at, t.created_at) < p_now
       and not exists (
         select 1 from public.contacts c where c.graduate_id = t.graduate_id and c.created_at >= t.created_at
       )
       and not exists (
         select 1 from public.notifications n
          where n.type = 'crisis_followup_missing' and n.target_id = 'crisis_followup:' || t.id
       )
     order by t.created_at
  loop
    perform public.notify_admins(
      'crisis_followup_missing',
      'crisis_followup:' || r.id,
      jsonb_build_object('task_id', r.id, 'graduate_id', r.graduate_id, 'counselor_name', r.counselor_name,
                         'signal_at', r.created_at, 'due_at', r.due_at)
    );
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- 체크인 리마인드 대상 (설계서 알림 정책 "체크인 리마인드", "리마인드 재발송").
--   대상 상태: 활동 중·휴식·면접 중·연락 끊김 (초대됨·취업 확인 대기·취업·종결은 보내지 않음)
--   첫 리마인드 시각:
--     - graduates.next_checkin_at이 있으면(E4·E23이 마지막 체크인과 상태로 계산: 30일, 휴식 60일, 군 복무·해외 90일) 그 값
--     - 그 컬럼이 아직 없는 DB에서는 같은 규칙(settings reminder.*)으로 여기서 계산
--   연락 빈도(온보딩 4단계, graduates.contact_prefs.frequency, 임의 판단):
--     - as_needed(필요할 때만): 정기 리마인드를 보내지 않는다
--     - biweekly(격주): 마지막 체크인 reminder.biweekly_days(14)일 뒤와 위 시각 중 이른 쪽
--   재발송: 첫 리마인드를 보낸(sent) 뒤 reminder.resend_after_days(7)일이 지나도 새 체크인이 없으면 1회만.
--   회차 키 = 마지막 체크인 id(없으면 'signup'). 새 체크인을 하면 다음 회차가 시작되고 같은 회차에는 두 번 보내지 않는다.
--   연말연시 중단은 확장이라 넣지 않았다. 동의(선택 동의, 수신 설정)는 claim_due_notifications가 판정한다.
create function public.checkin_reminder_targets(p_now timestamptz default now())
returns table (graduate_id uuid, type text, target_id text, base_at timestamptz, cycle_days int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_has_next boolean := exists (
    select 1 from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'graduates' and c.column_name = 'next_checkin_at'
  );
  v_due text;
begin
  -- 정기 리마인드 시각(normal_due). cycle_days는 표시용(메일 "n일이 지났어요")
  v_due := case when v_has_next
    then 'g.next_checkin_at'
    else 'coalesce(lc.created_at, g.consent_at, g.created_at) + pg_catalog.make_interval(days => x.cycle_days)'
  end;

  return query execute format($q$
    with cfg as (
      select
        coalesce((public.get_setting('reminder.checkin_days'))::int, 30) as d_default,
        coalesce((public.get_setting('reminder.long_cycle_days'))::int, 90) as d_long,
        coalesce((public.get_setting('reminder.resting_days'))::int, 60) as d_rest,
        coalesce((public.get_setting('reminder.biweekly_days'))::int, 14) as d_biweekly,
        coalesce((public.get_setting('reminder.resend_after_days'))::int, 7) as d_resend
    ),
    base as (
      select
        g.user_id,
        coalesce(lc.created_at, g.consent_at, g.created_at) as base_at,
        'checkin_reminder:' || coalesce(lc.id::text, 'signup') as target_id,
        x.cycle_days,
        coalesce(g.contact_prefs ->> 'frequency', 'monthly') as frequency,
        %s as normal_due,
        cfg.d_biweekly,
        cfg.d_resend
      from public.graduates g
      join public.users u on u.id = g.user_id and u.is_active
      cross join cfg
      left join lateral (
        select c.id, c.status, c.created_at
          from public.checkins c
         where c.graduate_id = g.user_id
         order by c.created_at desc
         limit 1
      ) lc on true
      cross join lateral (
        select case
          when g.status = 'resting' or lc.status = 'resting' then cfg.d_rest
          when lc.status in ('military', 'abroad') then cfg.d_long
          else cfg.d_default
        end as cycle_days
      ) x
      where g.status in ('active', 'resting', 'interviewing', 'lost_contact')
        and g.approval_status <> 'rejected'
    ),
    cyc as (
      select b.*,
        case
          when b.frequency = 'as_needed' or b.normal_due is null then null
          when b.frequency = 'biweekly'
            then least(b.normal_due, b.base_at + pg_catalog.make_interval(days => b.d_biweekly))
          else b.normal_due
        end as due_at,
        case when b.frequency = 'biweekly' then least(b.cycle_days, b.d_biweekly) else b.cycle_days end as shown_days
      from base b
    )
    select c.user_id, 'checkin_reminder'::text, c.target_id, c.base_at, c.shown_days
      from cyc c
     where c.due_at <= $1
       and not exists (
         select 1 from public.notifications n
          where n.user_id = c.user_id and n.type = 'checkin_reminder' and n.target_id = c.target_id
       )
    union all
    select c.user_id, 'checkin_reminder_resend'::text, c.target_id, c.base_at, c.shown_days
      from cyc c
      join public.notifications n
        on n.user_id = c.user_id and n.type = 'checkin_reminder' and n.target_id = c.target_id
     where c.due_at is not null
       and n.status = 'sent'
       and n.sent_at + pg_catalog.make_interval(days => c.d_resend) <= $1
       and not exists (
         select 1 from public.notifications r
          where r.user_id = c.user_id and r.type = 'checkin_reminder_resend' and r.target_id = c.target_id
       )
  $q$, v_due) using p_now;
end;
$$;

-- 리마인드 알림 예약. 예약한 건수를 돌려준다. 같은 회차는 한 번만(enqueue_notification 유니크).
create function public.enqueue_checkin_reminders(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n int := 0;
  r record;
begin
  for r in select * from public.checkin_reminder_targets(p_now) loop
    perform public.enqueue_notification(
      r.graduate_id, r.type, r.target_id, jsonb_build_object('cycle_days', r.cycle_days), p_now
    );
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- 상담사 주간 요약 숫자 (설계서 알림 정책 "주간 요약": 긴급 n명, 무응답 n명, 이번 주 상담·마감 일정).
--   urgent_count      : 담당 졸업생 중 지금 긴급 등급인 사람 (위험도는 현재 값만 있어 "신규"를 따로 세지 않음)
--   no_response_count : 담당 졸업생 중 마지막 체크인(없으면 가입)이 reminder.no_response_days(60)일 지난 사람
--   counseling_count  : 앞으로 7일 안의 예약된 상담
--   deadline_count    : 내가 운영하는 프로그램 중 앞으로 7일 안에 신청 마감
--   task_count        : 7일 안에 기한이 오는(또는 지난) 끝나지 않은 할 일
create function public.weekly_digest_targets(p_now timestamptz default now())
returns table (
  counselor_id uuid,
  urgent_count int,
  no_response_count int,
  counseling_count int,
  deadline_count int,
  task_count int
)
language sql
stable
security definer
set search_path = ''
as $$
  with cfg as (
    select coalesce((public.get_setting('reminder.no_response_days'))::int, 60) as nr_days
  )
  select
    u.id,
    (select count(*) from public.graduates g
       join public.risk_scores r on r.graduate_id = g.user_id
      where g.counselor_id = u.id and r.level = 'urgent' and g.status not in ('employed', 'closed'))::int,
    (select count(*) from public.graduates g
      where g.counselor_id = u.id
        and g.status not in ('employed', 'closed', 'pending_employment')
        and coalesce(
              (select max(c.created_at) from public.checkins c where c.graduate_id = g.user_id),
              g.created_at
            ) < p_now - pg_catalog.make_interval(days => cfg.nr_days))::int,
    (select count(*) from public.counseling_sessions s
      where s.counselor_id = u.id and s.status = 'booked'
        and s.scheduled_at >= p_now and s.scheduled_at < p_now + interval '7 days')::int,
    (select count(*) from public.programs p
       join public.program_operators po on po.program_id = p.id and po.counselor_id = u.id
      where p.status = 'active' and p.apply_closes_at >= p_now and p.apply_closes_at < p_now + interval '7 days')::int,
    (select count(*) from public.counselor_tasks t
      where t.counselor_id = u.id and t.done_at is null and t.due_at < p_now + interval '7 days')::int
  from public.users u
  cross join cfg
  where u.role = 'counselor' and u.is_active
$$;

-- 주간 요약 알림 예약 (상담사마다 주 1회, target_id = 'weekly_digest:<ISO 주>'). 예약한 건수를 돌려준다.
create function public.enqueue_weekly_digest(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_week text := to_char(p_now at time zone 'Asia/Seoul', 'IYYY-"W"IW');
  v_n int := 0;
  r record;
begin
  for r in select * from public.weekly_digest_targets(p_now) loop
    perform public.enqueue_notification(
      r.counselor_id,
      'weekly_digest',
      'weekly_digest:' || v_week,
      jsonb_build_object(
        'week', v_week,
        'urgent_count', r.urgent_count,
        'no_response_count', r.no_response_count,
        'counseling_count', r.counseling_count,
        'deadline_count', r.deadline_count,
        'task_count', r.task_count
      ),
      p_now
    );
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- 관리자 월간 보고 숫자 (설계서 알림 정책 "월간 보고": 학과별 현황, 프로그램별 경쟁률·수료율).
-- 기간은 p_now가 속한 달(한국 날짜)의 지난달. 학과 리포트(확장 A)는 넣지 않았다.
create function public.monthly_report_data(p_now timestamptz default now())
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with period as (
    select
      (date_trunc('month', p_now at time zone 'Asia/Seoul') - interval '1 month') at time zone 'Asia/Seoul' as starts_at,
      date_trunc('month', p_now at time zone 'Asia/Seoul') at time zone 'Asia/Seoul' as ends_at,
      to_char(date_trunc('month', p_now at time zone 'Asia/Seoul') - interval '1 month', 'YYYY-MM') as month
  ),
  depts as (
    select
      coalesce(x.dept, '(학과 없음)') as dept,
      count(*)::int as graduates,
      count(*) filter (where x.status in ('employed', 'closed'))::int as employed_or_closed,
      count(*) filter (where x.status in ('invited', 'active', 'resting', 'interviewing', 'lost_contact', 'pending_employment'))::int as in_progress,
      count(*) filter (where x.checked_in)::int as checked_in
    from (
      select
        g.dept,
        g.status,
        exists (
          select 1 from public.checkins c
           where c.graduate_id = g.user_id and c.created_at >= period.starts_at and c.created_at < period.ends_at
        ) as checked_in
      from public.graduates g
      cross join period
      where g.student_no not like 'purged:%'
    ) x
    group by 1
  ),
  progs as (
    select
      p.title,
      p.capacity,
      count(a.id) filter (where a.status not in ('cancelled', 'op_cancelled'))::int as applied,
      count(a.id) filter (where a.status = 'completed')::int as completed,
      count(a.id) filter (where a.status in ('confirmed', 'completed', 'no_show'))::int as confirmed
    from public.programs p
    cross join period
    left join public.applications a on a.program_id = p.id
    where (p.apply_closes_at >= period.starts_at and p.apply_closes_at < period.ends_at)
       or (p.ends_at >= period.starts_at and p.ends_at < period.ends_at)
    group by p.id, p.title, p.capacity
  )
  select jsonb_build_object(
    'month', (select month from period),
    'departments', coalesce((select jsonb_agg(to_jsonb(d) order by d.dept) from depts d), '[]'::jsonb),
    'programs', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'title', pr.title,
          'capacity', pr.capacity,
          'applied', pr.applied,
          'ratio', round(pr.applied::numeric / pr.capacity, 2),
          'completed', pr.completed,
          'completion_rate', case when pr.confirmed > 0 then round(pr.completed::numeric / pr.confirmed, 2) end
        ) order by pr.title
      ) from progs pr
    ), '[]'::jsonb)
  )
$$;

-- 월간 보고 알림 예약 (관리자마다 월 1회, target_id = 'monthly_report:<YYYY-MM>'). 예약한 건수를 돌려준다.
create function public.enqueue_monthly_report(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_data jsonb := public.monthly_report_data(p_now);
begin
  return public.notify_admins('monthly_report', 'monthly_report:' || (v_data ->> 'month'), v_data);
end;
$$;

-- 추천 이유 AI 문장 채우기 준비 (refresh_recommendations 서버 경로의 2단계).
--   1) 졸업생마다 홈 추천(home_rank, E15) 또는 점수 상위 p_per_graduate개(관심 없음 제외, 신청 마감 전 운영 중 프로그램)의
--      캐시 키를 만든다.
--      키 = p_key_prefix || 졸업생 id || ':' || 프로그램 id || ':' || 마지막 체크인 id(없으면 'none')
--      (lib/ai recommendationReasonCacheKey와 같은 형식. 서버가 접두어 'reco-reason:p<프롬프트 버전>:'를 넘긴다)
--   2) 캐시에 문장이 있으면 recommendations.reason에 다시 넣는다 (refresh_recommendations가 템플릿으로 덮어썼을 때)
--   3) 캐시에 없는 것을 점수 순으로 최대 p_limit(ai.reason_batch_limit)개 돌려준다(오늘 AI 호출 수와 하루 한도 포함). 기능 스위치
--      ai_recommendation_reason이 꺼져 있으면 돌려주지 않는다(템플릿 문장 유지).
create function public.prepare_recommendation_reasons(
  p_key_prefix text,
  p_limit int default null,
  p_per_graduate int default 3,
  p_now timestamptz default now()
) returns table (
  recommendation_id uuid,
  graduate_id uuid,
  item_id uuid,
  cache_key text,
  current_reason text,
  desired_jobs text[],
  stage text,
  needs text[],
  desired_region text,
  desired_employment_type text,
  program_title text,
  program_type text,
  job_tags text[],
  program_region text,
  program_employment_type text,
  ai_calls_today int,
  ai_daily_limit int
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit int := coalesce(p_limit, (public.get_setting('ai.reason_batch_limit'))::int, 50);
  v_day_start timestamptz := ((p_now at time zone 'Asia/Seoul')::date)::timestamp at time zone 'Asia/Seoul';
  v_daily_limit int := coalesce((public.get_setting('ai.daily_call_limit'))::int, 30);
  -- E15 마이그레이션이 더한 컬럼 (있을 때만 쓴다)
  v_has_rank boolean := exists (
    select 1 from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'recommendations' and c.column_name = 'home_rank'
  );
  v_has_source boolean := exists (
    select 1 from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'recommendations' and c.column_name = 'reason_source'
  );
begin
  if p_key_prefix is null or p_key_prefix !~ '^reco-reason:' then
    raise exception 'invalid_input' using detail = 'p_key_prefix';
  end if;

  create temporary table if not exists pg_temp.reason_candidates (
    recommendation_id uuid,
    graduate_id uuid,
    item_id uuid,
    cache_key text,
    current_reason text,
    score int,
    checkin_id uuid
  ) on commit drop;
  truncate pg_temp.reason_candidates;

  -- E15(refresh_recommendations_all)가 홈 노출 순서(home_rank)를 매기면 그 항목만, 없으면 점수 상위 p_per_graduate개
  execute format($q$
    insert into pg_temp.reason_candidates
    select x.id, x.graduate_id, x.item_id,
           $1 || x.graduate_id || ':' || x.item_id || ':' || coalesce(x.checkin_id::text, 'none'),
           x.reason, x.score, x.checkin_id
      from (
        select rec.id, rec.graduate_id, rec.item_id, rec.reason, rec.score, lc.id as checkin_id,
               row_number() over (partition by rec.graduate_id order by %s rec.score desc nulls last, rec.created_at, rec.id) as rn
          from public.recommendations rec
          join public.programs p on p.id = rec.item_id
          left join lateral (
            select c.id from public.checkins c where c.graduate_id = rec.graduate_id order by c.created_at desc limit 1
          ) lc on true
         where rec.item_type = 'program'
           and rec.dismissed_at is null
           and p.status = 'active'
           and p.apply_closes_at > $2
           %s
      ) x
     where x.rn <= $3
  $q$,
    case when v_has_rank then 'rec.home_rank nulls last,' else '' end,
    case when v_has_rank then 'and rec.home_rank is not null' else '' end
  ) using p_key_prefix, p_now, coalesce(p_per_graduate, 3);

  update public.recommendations rec
     set reason = c.reason
    from pg_temp.reason_candidates k
    join public.recommendation_reason_cache c on c.cache_key = k.cache_key
   where rec.id = k.recommendation_id
     and rec.reason is distinct from c.reason;
  if v_has_source then
    execute $q$
      update public.recommendations rec
         set reason_source = 'ai'
        from pg_temp.reason_candidates k
        join public.recommendation_reason_cache c on c.cache_key = k.cache_key
       where rec.id = k.recommendation_id and rec.reason = c.reason and rec.reason_source <> 'ai'
    $q$;
  end if;

  if not coalesce((select f.enabled from public.feature_flags f where f.name = 'ai_recommendation_reason'), false) then
    return;
  end if;

  return query
  select k.recommendation_id, k.graduate_id, k.item_id, k.cache_key, k.current_reason,
         lc.desired_jobs, lc.stage, lc.needs, lc.desired_region, lc.desired_employment_type,
         p.title, p.type, p.job_tags, p.region, p.employment_type,
         (select count(*)::int from public.ai_calls a where a.user_id = k.graduate_id and a.created_at >= v_day_start),
         v_daily_limit
    from pg_temp.reason_candidates k
    join public.programs p on p.id = k.item_id
    left join public.checkins lc on lc.id = k.checkin_id
   where not exists (select 1 from public.recommendation_reason_cache c where c.cache_key = k.cache_key)
   order by k.score desc nulls last, k.recommendation_id
   limit v_limit;
end;
$$;

-- 추천 이유 저장. p_cache_key가 있으면(AI 문장) 캐시에도 남긴다. 템플릿 문장은 캐시하지 않는다.
create function public.save_recommendation_reason(
  p_recommendation_id uuid,
  p_reason text,
  p_cache_key text default null,
  p_model text default null
) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rec public.recommendations%rowtype;
begin
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'invalid_input' using detail = 'p_reason';
  end if;
  update public.recommendations r set reason = p_reason where r.id = p_recommendation_id returning * into v_rec;
  if not found then
    raise exception 'not_found';
  end if;
  -- E15의 reason_source(template/ai)가 있으면 맞춘다. 'ai'면 refresh_recommendations_all이 점수 요소가 같을 때 문장을 남긴다
  if exists (
    select 1 from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'recommendations' and c.column_name = 'reason_source'
  ) then
    execute 'update public.recommendations set reason_source = $1 where id = $2'
      using case when p_cache_key is null then 'template' else 'ai' end, p_recommendation_id;
  end if;
  if p_cache_key is not null then
    insert into public.recommendation_reason_cache (cache_key, graduate_id, item_id, reason, model)
    values (p_cache_key, v_rec.graduate_id, v_rec.item_id, p_reason, p_model)
    on conflict (cache_key) do update set reason = excluded.reason, model = excluded.model, created_at = now();
  end if;
end;
$$;

-- ───────────────────────────── 실행 권한 ─────────────────────────────
-- 모두 서버(service_role)와 pg_cron(소유자)만 부른다. contact_check_needed만 상담사·관리자 화면이 부른다.

revoke all on function
  public.job_kind(text),
  public.job_enabled(text),
  public.notify_admins(text, text, jsonb),
  public.begin_job_run(text, boolean, uuid),
  public.finish_job_run(uuid, int, text, jsonb),
  public.invoke_job_function(text),
  public.run_job(text, boolean, uuid),
  public.claim_due_notifications(int, timestamptz),
  public.record_notification_result(uuid, text, text, text),
  public.contact_check_needed(),
  public.purge_expired_data(timestamptz),
  public.crisis_followup_check(timestamptz),
  public.checkin_reminder_targets(timestamptz),
  public.enqueue_checkin_reminders(timestamptz),
  public.weekly_digest_targets(timestamptz),
  public.enqueue_weekly_digest(timestamptz),
  public.monthly_report_data(timestamptz),
  public.enqueue_monthly_report(timestamptz),
  public.prepare_recommendation_reasons(text, int, int, timestamptz),
  public.save_recommendation_reason(uuid, text, text, text)
from public, anon, authenticated;

grant execute on function
  public.job_kind(text),
  public.job_enabled(text),
  public.begin_job_run(text, boolean, uuid),
  public.finish_job_run(uuid, int, text, jsonb),
  public.invoke_job_function(text),
  public.run_job(text, boolean, uuid),
  public.claim_due_notifications(int, timestamptz),
  public.record_notification_result(uuid, text, text, text),
  public.contact_check_needed(),
  public.purge_expired_data(timestamptz),
  public.crisis_followup_check(timestamptz),
  public.checkin_reminder_targets(timestamptz),
  public.enqueue_checkin_reminders(timestamptz),
  public.weekly_digest_targets(timestamptz),
  public.enqueue_weekly_digest(timestamptz),
  public.monthly_report_data(timestamptz),
  public.enqueue_monthly_report(timestamptz),
  public.prepare_recommendation_reasons(text, int, int, timestamptz),
  public.save_recommendation_reason(uuid, text, text, text)
to service_role;

grant execute on function public.contact_check_needed() to authenticated;
