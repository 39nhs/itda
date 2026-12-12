-- MVP 연결 마무리 (feat/mvp-integration)
--
-- 알림 발송기(claim_due_notifications, 20261215005000)가 졸업생 개인 연락 금지 시간을 읽게 한다.
--   - graduates.contact_prefs.quiet_hours = {"start": "HH:MM", "end": "HH:MM", "tz": "Asia/Seoul"} (온보딩 4단계, lib/onboarding/signup-steps.ts)
--     가 올바른 모양이면 그 시간을, 없거나(null = 개인 설정 끔, 키 없음) 모양이 틀리면 전체 설정 notify.quiet_hours를 쓴다.
--   - 개인 설정을 꺼도 전체 야간 발송 금지는 그대로다(설계서 알림 정책: 22~08시 금지). (임의 해석)
--   - 하루 한도로 미룰 때 "다음 날 연락 금지 시간이 끝나는 시각"도 같은 창(개인 또는 전체)으로 정한다.
--   - 대기 승격·확정 마감 임박(notify.urgent_types)과 상담사·관리자 알림은 지금처럼 예외.
-- 함수 이름 notify_quiet_window, is_valid_quiet_hours는 임의로 정했다.

-- 연락 금지 시간 값이 쓸 수 있는 모양인지: start·end가 "HH:MM"(00:00~23:59)이고 서로 다르다. tz는 있으면 실제 시간대 이름.
create function public.is_valid_quiet_hours(p jsonb)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return false;
  end if;
  if coalesce(p ->> 'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or coalesce(p ->> 'end', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or p ->> 'start' = p ->> 'end' then
    return false;
  end if;
  if p ? 'tz' then
    begin
      perform pg_catalog.timezone(p ->> 'tz', pg_catalog.now());
    exception when others then
      return false;
    end;
  end if;
  return true;
end;
$$;

-- 연락 금지 시간 창 계산. p_quiet: {"start", "end", "tz"} (틀린 값이면 22:00~08:00 Asia/Seoul)
--   is_quiet     : p_now가 금지 시간 안인가 (start > end면 밤을 넘는 창, 예 22:00~08:00)
--   quiet_until  : 금지 시간이 끝나는 시각 (is_quiet일 때 미룰 시각)
--   next_day_end : 다음 날(현지 날짜) 금지 시간이 끝나는 시각 (하루 한도로 미룰 때)
create function public.notify_quiet_window(p_quiet jsonb, p_now timestamptz)
returns table (is_quiet boolean, quiet_until timestamptz, next_day_end timestamptz)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_ok boolean := public.is_valid_quiet_hours(p_quiet);
  v_tz text := case when v_ok then coalesce(p_quiet ->> 'tz', 'Asia/Seoul') else 'Asia/Seoul' end;
  v_start time := case when v_ok then (p_quiet ->> 'start')::time else '22:00'::time end;
  v_end time := case when v_ok then (p_quiet ->> 'end')::time else '08:00'::time end;
  v_local timestamp := p_now at time zone v_tz;
  v_t time := v_local::time;
begin
  if v_start > v_end then
    is_quiet := v_t >= v_start or v_t < v_end;
    quiet_until := (case when v_t >= v_start then v_local::date + 1 else v_local::date end + v_end) at time zone v_tz;
  else
    is_quiet := v_t >= v_start and v_t < v_end;
    quiet_until := (v_local::date + v_end) at time zone v_tz;
  end if;
  next_day_end := (v_local::date + 1 + v_end) at time zone v_tz;
  return next;
end;
$$;

revoke all on function public.is_valid_quiet_hours(jsonb), public.notify_quiet_window(jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.is_valid_quiet_hours(jsonb), public.notify_quiet_window(jsonb, timestamptz)
  to service_role;

-- 발송할 때가 된 알림 판정 (20261215005000과 같고, 야간 판정만 졸업생별 창으로 바뀌었다)
create or replace function public.claim_due_notifications(p_limit int default null, p_now timestamptz default now())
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
  v_urgent text[] := array(
    select pg_catalog.jsonb_array_elements_text(coalesce(public.get_setting('notify.urgent_types'), '[]'::jsonb))
  );
  v_consent text[] := array(
    select pg_catalog.jsonb_array_elements_text(coalesce(public.get_setting('notify.consent_types'), '[]'::jsonb))
  );
  v_local timestamp := p_now at time zone v_tz;
  v_day_start timestamptz := (v_local::date)::timestamp at time zone v_tz;
  v_day_end timestamptz := (v_local::date + 1)::timestamp at time zone v_tz;
  v_w record;
  v_batch jsonb := '{}'::jsonb;
  v_used int;
  r record;
begin
  for r in
    select
      n.id, n.user_id, n.type, n.target_id, n.channel, n.payload, n.retry_count,
      u.email, u.name, u.role, u.is_active,
      g.status as grad_status,
      g.consent_optional,
      g.contact_prefs -> 'quiet_hours' as personal_quiet,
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
      -- 개인 연락 금지 시간(graduates.contact_prefs.quiet_hours)이 있으면 그것을, 없으면 전체 설정(notify.quiet_hours)
      select * into v_w from public.notify_quiet_window(
        case when public.is_valid_quiet_hours(r.personal_quiet) then r.personal_quiet else v_quiet end,
        p_now);
      if v_w.is_quiet then
        decision := 'deferred'; reason := 'quiet_hours'; next_at := v_w.quiet_until;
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
          decision := 'deferred'; reason := 'daily_limit'; next_at := v_w.next_day_end;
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
