-- 시연 기록 분리 (설계서 "분석 이벤트 정의": 발표 데모 중 생긴 이벤트는 속성 demo: true로 표시해 지표에서 뺀다).
-- 통계 함수는 이미 demo 이벤트를 뺀다. 지금까지는 시드가 만든 이벤트에만 표시가 붙고, 시연 중 생긴 이벤트에는 붙지 않았다.
-- 기능 스위치 demo_mode(이름 임의)가 켜져 있는 동안 생긴 이벤트에 표시를 붙인다. 이미 쌓인 이벤트는 바꾸지 않는다.

insert into public.feature_flags (name, enabled) values ('demo_mode', false)
on conflict (name) do nothing;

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
  values (
    p_name,
    public.graduate_hash(p_graduate_id),
    coalesce(p_props, '{}'::jsonb)
      || case when public.feature_enabled('demo_mode') then '{"demo": true}'::jsonb else '{}'::jsonb end
  );
$$;
