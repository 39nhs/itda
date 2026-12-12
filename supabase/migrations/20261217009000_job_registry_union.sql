-- 확장 작업들이 job_kind·invoke_job_function을 각자 다시 만들면서 생긴 덮어쓰기를 합친다.
-- 20261217004000(X14, purge_expired_invites)과 20261217006000(X3·X8, students_lifecycle·policies_review_check)
-- 중 나중 파일만 남아 X14 작업이 빠지던 문제. 작업 목록 전체를 다시 정의한다.
-- 이후 새 예약 작업을 더할 때도 이 두 함수를 통째로 다시 만들고 목록에 한 줄씩 더한다.

create or replace function public.job_kind(p_job_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_job_name in ('expire_confirmations', 'recompute_risk', 'purge_expired_data', 'update_lifecycle', 'crisis_followup_check',
                        'extend_counselor_slots', 'students_lifecycle', 'policies_review_check',
                        'purge_expired_invites')
      then 'sql'
    when p_job_name in ('send_due_notifications', 'refresh_recommendations', 'send_checkin_reminders', 'weekly_digest',
                        'send_invites', 'monthly_report')
      then 'server'
  end
$$;

-- 20261215005000_notify_jobs.sql과 같고 이름 대응 두 줄을 더한다.
create or replace function public.invoke_job_function(p_fn text)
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
    when 'students_lifecycle' then 'students_lifecycle'
    when 'policies_review_check' then 'policies_review_check'
    when 'purge_expired_invites' then 'purge_expired_invites'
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


revoke all on function public.job_kind(text) from public, anon, authenticated;
revoke all on function public.invoke_job_function(text) from public, anon, authenticated;
