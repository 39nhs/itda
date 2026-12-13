-- 확장 B~D(X6·X7·X11·X12·X2·X9·X10)를 합치면서 한 곳에서 등록하는 것들.
-- 1) 예약 작업 목록: job_kind·invoke_job_function을 다시 만들어 새 작업 7개를 더한다
--    (확장 작업은 이 두 함수를 각자 다시 만들지 않기로 했고, 합칠 때 여기서 한 번에 등록한다).
-- 2) 기업 담당자(partner)에게 면접 질문 은행이 보이지 않게 막는다 (X11 권한 매트릭스: 정해진 것 밖은 불가).

create or replace function public.job_kind(p_job_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_job_name in ('expire_confirmations', 'recompute_risk', 'purge_expired_data', 'update_lifecycle', 'crisis_followup_check',
                        'extend_counselor_slots', 'students_lifecycle', 'policies_review_check',
                        'purge_expired_invites',
                        'study_groups_dormancy', 'partner_result_overdue_check', 'partner_lock_inactive', 'mentoring_expire', 'review_deadline_check')
      then 'sql'
    when p_job_name in ('send_due_notifications', 'refresh_recommendations', 'send_checkin_reminders', 'weekly_digest',
                        'send_invites', 'monthly_report', 'collect_work24_postings', 'sync_academic_roster')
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
    when 'study_groups_dormancy' then 'study_groups_dormancy'
    when 'partner_result_overdue_check' then 'partner_result_overdue_check'
    when 'partner_lock_inactive' then 'partner_lock_inactive'
    when 'mentoring_expire' then 'mentoring_expire'
    when 'review_deadline_check' then 'review_deadline_check'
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

create policy interview_questions_no_partner on public.interview_questions
  as restrictive for select to authenticated
  using (not (select public.is_partner()));
