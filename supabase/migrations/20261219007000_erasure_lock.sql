-- 파기(탈퇴, 외부 요청 삭제, 보존 기간 파기)를 한 번에 하나씩 처리한다.
--
-- 두 사람이 동시에 탈퇴하면 서로의 멘토링 상대에게 취소 알림을 넣으면서, 상대 계정 행의 잠금(알림의 외래 키 확인)을
-- 서로 기다리는 교착이 생길 수 있다 (Gemini 검수 지적). 보존 기간 파기가 여러 명을 한꺼번에 지우는 동안 같은 사람이
-- 탈퇴해도 잠그는 순서가 달라 같은 일이 생길 수 있다. 파기는 드물고 짧으므로 트랜잭션 단위 권고 잠금 하나로 줄을 세운다.
-- 잠금은 세 함수의 맨 앞에서, 다른 행을 잠그기 전에 잡는다.

create function public.erasure_lock()
returns void
language sql
volatile
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('itda.erasure', 0))
$$;

revoke all on function public.erasure_lock() from public, anon, authenticated;

-- 20261216006000_security_basics.sql의 마지막 정의에 잠금 한 줄을 더한다
create or replace function public.delete_my_account()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_user public.users%rowtype;
  v_is_graduate boolean;
  v_purged boolean;
  v_ref record;
  v_prog public.programs;
  v_app public.applications;
  v_s record;
  v_apps int := 0;
  v_sessions int := 0;
  v_auth_error text;
begin
  -- 파기는 한 번에 하나씩 (20261219007000)
  perform public.erasure_lock();
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_user from public.users where id = v_uid for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_user.role <> 'graduate' then
    raise exception 'forbidden';
  end if;

  select true, g.student_no like 'purged:%' into v_is_graduate, v_purged
    from public.graduates g where g.user_id = v_uid for update;
  v_is_graduate := coalesce(v_is_graduate, false);

  if (v_is_graduate and v_purged) or (not v_is_graduate and not v_user.is_active) then
    return jsonb_build_object('deleted', true, 'already_deleted', true, 'cancelled_applications', 0, 'cancelled_sessions', 0);
  end if;

  if v_is_graduate then
    -- 1. 진행 중 신청 취소 (잠금 순서는 cancel_application과 같게: 졸업생 → 프로그램 → 신청)
    for v_ref in
      select a.id, a.program_id from public.applications a
       where a.graduate_id = v_uid and a.status in ('submitted', 'selected', 'confirmed', 'waitlisted')
       order by a.applied_at, a.id
    loop
      select * into v_prog from public.programs where id = v_ref.program_id for update;
      select * into v_app from public.applications where id = v_ref.id for update;
      if v_app.status in ('submitted', 'selected', 'confirmed', 'waitlisted') then
        perform public.cancel_application_core(v_app, v_prog, 'cancelled', v_uid, 'account_deleted');
        v_apps := v_apps + 1;
      end if;
    end loop;

    -- 2. 앞으로 있을 상담 예약 취소
    for v_s in
      select s.id, s.counselor_id, s.scheduled_at from public.counseling_sessions s
       where s.graduate_id = v_uid and s.status = 'booked' and s.scheduled_at > now()
       for update
    loop
      update public.counseling_sessions
         set status = 'cancelled', cancelled_at = now(), cancelled_by = v_uid
       where id = v_s.id;
      update public.counselor_slots set booked_session_id = null where booked_session_id = v_s.id;
      perform public.skip_counseling_reminders(v_s.id);
      if v_s.counselor_id is not null then
        perform public.enqueue_notification(v_s.counselor_id, 'counseling_cancelled_staff', v_s.id::text,
          jsonb_build_object('session_id', v_s.id, 'graduate_id', v_uid, 'scheduled_at', v_s.scheduled_at,
                             'late', false, 'reason', 'account_deleted'));
      end if;
      v_sessions := v_sessions + 1;
    end loop;

    -- 3. 앞으로의 의사 표시와 상담사 할 일 정리
    delete from public.wishlists w where w.graduate_id = v_uid;
    delete from public.next_round_alerts n where n.graduate_id = v_uid;
    update public.counselor_tasks t set done_at = now() where t.graduate_id = v_uid and t.done_at is null;
  end if;

  -- 4. 개인 식별 정보 파기
  v_auth_error := public.anonymize_graduates(array[v_uid]);

  -- 5. 감사 로그
  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (v_uid, 'account_deleted', v_uid::text,
          jsonb_build_object('cancelled_applications', v_apps, 'cancelled_sessions', v_sessions, 'auth_error', v_auth_error));

  return jsonb_build_object('deleted', true, 'already_deleted', false,
                            'cancelled_applications', v_apps, 'cancelled_sessions', v_sessions);
end;
$$;

-- 20261217005000_ext_exceptions.sql의 마지막 정의에 잠금 한 줄을 더한다
create or replace function public.admin_delete_graduate(p_graduate_id uuid, p_reason_code text, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_purged boolean;
  v_ref record;
  v_prog public.programs;
  v_app public.applications;
  v_s record;
  v_apps int := 0;
  v_sessions int := 0;
  v_auth_error text;
begin
  -- 파기는 한 번에 하나씩 (20261219007000)
  perform public.erasure_lock();
  if v_actor is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_reason_code is null or p_reason_code not in ('deceased', 'legal_request', 'representative_request', 'other') then
    raise exception 'invalid_input' using detail = 'reason_code';
  end if;
  if char_length(v_reason) < 2 then
    raise exception 'invalid_input' using detail = 'reason_required';
  end if;
  if char_length(v_reason) > 500 or public.staff_text_has_html(v_reason) then
    raise exception 'invalid_input' using detail = 'reason_too_long';
  end if;

  select g.student_no like 'purged:%' into v_purged from public.graduates g where g.user_id = p_graduate_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_purged then
    return jsonb_build_object('graduate_id', p_graduate_id, 'deleted', true, 'already_deleted', true,
                              'cancelled_applications', 0, 'cancelled_sessions', 0);
  end if;

  -- 1. 진행 중 신청 취소 (졸업생 → 프로그램 → 신청 순서로 잠근다)
  for v_ref in
    select a.id, a.program_id from public.applications a
     where a.graduate_id = p_graduate_id and a.status in ('submitted', 'selected', 'confirmed', 'waitlisted')
     order by a.applied_at, a.id
  loop
    select * into v_prog from public.programs where id = v_ref.program_id for update;
    select * into v_app from public.applications where id = v_ref.id for update;
    if v_app.status in ('submitted', 'selected', 'confirmed', 'waitlisted') then
      perform public.cancel_application_core(v_app, v_prog, 'cancelled', v_actor, 'external_deletion');
      v_apps := v_apps + 1;
    end if;
  end loop;

  -- 2. 앞으로 있을 상담 예약 취소, 슬롯 비우기
  for v_s in
    select s.id from public.counseling_sessions s
     where s.graduate_id = p_graduate_id and s.status = 'booked' and s.scheduled_at > now()
     for update
  loop
    update public.counseling_sessions set status = 'cancelled', cancelled_at = now(), cancelled_by = v_actor
     where id = v_s.id;
    update public.counselor_slots set booked_session_id = null where booked_session_id = v_s.id;
    perform public.skip_counseling_reminders(v_s.id);
    v_sessions := v_sessions + 1;
  end loop;

  -- 3. 앞으로의 의사 표시와 상담사 할 일 정리
  delete from public.wishlists w where w.graduate_id = p_graduate_id;
  delete from public.next_round_alerts n where n.graduate_id = p_graduate_id;
  update public.counselor_tasks t set done_at = now() where t.graduate_id = p_graduate_id and t.done_at is null;
  delete from public.risk_scores r where r.graduate_id = p_graduate_id;

  -- 4. 개인 식별 정보 파기 (알림도 지워진다)
  v_auth_error := public.anonymize_graduates(array[p_graduate_id]);

  -- 5. 감사 로그: 처리자(actor_id)와 사유
  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (v_actor, 'graduate_deleted_external', p_graduate_id::text,
          jsonb_build_object('reason_code', p_reason_code, 'reason', v_reason, 'cancelled_applications', v_apps,
                             'cancelled_sessions', v_sessions, 'auth_error', v_auth_error));

  return jsonb_build_object('graduate_id', p_graduate_id, 'deleted', true, 'already_deleted', false,
                            'cancelled_applications', v_apps, 'cancelled_sessions', v_sessions);
end;
$$;

-- 20261216006000_security_basics.sql의 마지막 정의에 잠금 한 줄을 더한다
create or replace function public.purge_expired_data(p_now timestamptz default now())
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
  v_roster int := 0;
  v_auth_error text;
begin
  -- 파기는 한 번에 하나씩 (20261219007000)
  perform public.erasure_lock();
  select coalesce(array_agg(t.user_id), '{}')
    into v_ids
    from (
      select g.user_id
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
    v_auth_error := public.anonymize_graduates(v_ids);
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
