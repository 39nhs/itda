-- 여러 에픽의 RPC가 함께 쓰는 도우미: 알림 예약, 분석 이벤트 기록.
-- 다른 RPC(security definer) 안에서 부르는 용도라 클라이언트에는 열지 않는다.

-- 알림 예약. (user_id, type, target_id)가 이미 있으면 새로 만들지 않고 기존 id를 돌려준다(중복 발송 방지).
-- 실제 발송, 동의·야간·하루 한도 검사는 send_due_notifications(E17)가 한다.
create or replace function public.enqueue_notification(
  p_user_id uuid,
  p_type text,
  p_target_id text default null,
  p_payload jsonb default '{}'::jsonb,
  p_scheduled_at timestamptz default now(),
  p_channel text default 'email'
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into public.notifications (user_id, type, target_id, payload, scheduled_at, channel)
  values (p_user_id, p_type, p_target_id, coalesce(p_payload, '{}'::jsonb), coalesce(p_scheduled_at, now()), coalesce(p_channel, 'email'))
  on conflict (user_id, type, target_id) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id
    from public.notifications
    where user_id = p_user_id and type = p_type and target_id is not distinct from p_target_id;
  end if;
  return v_id;
end;
$$;

revoke all on function public.enqueue_notification(uuid, text, text, jsonb, timestamptz, text) from public, anon, authenticated;
grant execute on function public.enqueue_notification(uuid, text, text, jsonb, timestamptz, text) to service_role;

-- 졸업생 id는 해시로만 남긴다 (설계서 "분석 이벤트 정의").
create or replace function public.graduate_hash(p_graduate_id uuid) returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when p_graduate_id is null then null
              else encode(sha256(convert_to(p_graduate_id::text, 'UTF8')), 'hex') end
$$;

-- 서버 쪽 이벤트 기록 (RPC 안에서 호출)
create or replace function public.log_event(
  p_name text,
  p_graduate_id uuid default null,
  p_props jsonb default '{}'::jsonb
) returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.events (name, graduate_hash, props)
  values (p_name, public.graduate_hash(p_graduate_id), coalesce(p_props, '{}'::jsonb));
$$;

revoke all on function public.log_event(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.log_event(text, uuid, jsonb) to service_role;

-- 화면에서 보내는 이벤트 (노출·클릭·온보딩 단계). 로그인한 본인 것만, 정해진 이름만.
create or replace function public.track_event(p_name text, p_props jsonb default '{}'::jsonb) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if p_name not in (
    'onboarding_step_viewed', 'onboarding_step_completed', 'checkin_started',
    'recommendation_viewed', 'recommendation_clicked'
  ) then
    raise exception 'invalid_input' using detail = 'event name not allowed: ' || p_name;
  end if;
  perform public.log_event(p_name, auth.uid(), p_props);
end;
$$;

revoke all on function public.track_event(text, jsonb) from public, anon;
grant execute on function public.track_event(text, jsonb) to authenticated, service_role;
