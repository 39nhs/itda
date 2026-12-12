-- E6·E7·E8·E9·E11 프로그램 관리와 수강신청식 신청 엔진
--
-- 설계서 "프로그램 신청 (수강신청 방식)"(신청 절차·신청 규칙·경쟁률 표시·동시 접속 처리),
-- "예외 상황과 엣지 케이스 > 신청 / 프로그램 운영·시스템", "운영 정책", "알림 정책", "분석 이벤트 정의".
--
-- 클라이언트 RPC (안에서 역할을 다시 확인한다)
--   관리: upsert_program(data) / pause_program(id, paused) / cancel_program(id, reason) / clone_program(id, dates)
--         promote_waitlist(program_id)
--   졸업생: toggle_wishlist(program_id) / apply_to_program(program_id) / cancel_application(application_id)
--           confirm_selection(application_id) / choose_between(keep_id, drop_id) / request_next_round_alert(program_id)
-- 예약 작업: expire_confirmations() (service_role만)
--
-- 오류는 raise exception의 메시지에 오류 코드만 넣는다. 자세한 값(자격 미달 항목, 제한 종료일 등)은 DETAIL에 둔다.
-- 숫자(동시 신청 한도, 확정 시간, 취소 마감일, 대기 알림 순번, 알림 시점, 등록 마감, 오픈 간격)는 settings나 프로그램 행에서 읽는다.
--
-- 잠금 순서 (교착 방지): graduates 행 → programs 행(여럿이면 id 순) → applications 행.
-- 예약 작업·운영 함수는 graduates 행을 잠그지 않고 programs 행부터 잠근다.
-- 마감 판정은 트랜잭션 시작 시각(now())이 아니라 잠금을 얻은 뒤의 clock_timestamp()로 하고, 저장 직전에 한 번 더 본다.

-- ═════════════ 스키마 보강 ═════════════

-- 같은 프로그램의 회차 묶음. null이면 그 프로그램 id가 곧 묶음 id다. clone_program이 채운다.
alter table public.programs add column series_id uuid; -- 임의
create index programs_series_idx on public.programs (coalesce(series_id, id), apply_opens_at);

-- "다음 회차 알림 받기" (대기 마감 등). 같은 묶음의 다음 회차가 등록되면 next_round_open 알림을 보낸다.
create table public.next_round_alerts ( -- 임의
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  series_id uuid not null, -- coalesce(programs.series_id, programs.id)
  program_id uuid references public.programs (id) on delete set null, -- 버튼을 누른 회차
  created_at timestamptz not null default now(),
  notified_at timestamptz,
  notified_program_id uuid references public.programs (id) on delete set null,
  primary key (graduate_id, series_id)
);
create index next_round_alerts_pending_idx on public.next_round_alerts (series_id) where notified_at is null;

alter table public.next_round_alerts enable row level security;
revoke all on table public.next_round_alerts from anon, authenticated;
grant select on public.next_round_alerts to authenticated;
create policy next_round_alerts_select_self on public.next_round_alerts
  for select to authenticated
  using (graduate_id = (select auth.uid()));

-- 이 대역 함수가 읽는 규칙 숫자 (설계서 숫자, 키 이름은 임의)
insert into public.settings (key, value, description) values
  ('application.waitlist_notify_within', '3'::jsonb, '대기 순번이 이 번호 이내로 올라오면 대기 순번 변동 알림'),
  ('notify.confirm_reminder_hours', '[12, 2]'::jsonb, '확정 마감 임박 알림: 마감 몇 시간 전'),
  ('notify.apply_open_reminder_minutes', '[1440, 30]'::jsonb, '신청 오픈 예고 알림: 오픈 몇 분 전 (24시간, 30분)'),
  ('program.register_lead_days', '7'::jsonb, '프로그램은 신청 오픈 며칠 전까지 등록해야 하는지'),
  ('program.selective_open_gap_minutes', '30'::jsonb, '선발형 프로그램끼리 신청 오픈 시각 최소 간격(분)')
on conflict (key) do nothing;

-- ═════════════ 내부 도우미 (클라이언트에 열지 않음) ═════════════

-- 신청 한 건을 화면에 돌려줄 모양
create function public.application_json(p public.applications)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'application_id', p.id,
    'program_id', p.program_id,
    'status', p.status,
    'waitlist_no', p.waitlist_no,
    'applied_at', p.applied_at,
    'decided_at', p.decided_at,
    'confirm_due_at', p.confirm_due_at,
    'confirmed_at', p.confirmed_at,
    'late_cancel', p.late_cancel
  )
$$;

-- 자격 판정. lib/scoring/common.ts checkEligibility와 같은 규칙, 같은 실패 코드(grad_year, grad_within, dept, degree).
-- degrees에는 학위 코드(bachelor/master/doctor)와 한국어 라벨(학사/석사/박사)을 모두 받는다.
create function public.program_eligibility_failures(
  p_dept text, p_degree text, p_grad_date date, p_elig jsonb, p_at timestamptz
) returns text[]
language plpgsql
stable
set search_path = ''
as $$
declare
  v_e jsonb := coalesce(p_elig, '{}'::jsonb);
  v_fail text[] := '{}';
  v_today date := (p_at at time zone 'Asia/Seoul')::date;
  v_months int;
  v_label text;
begin
  if jsonb_typeof(v_e) <> 'object' then
    return v_fail;
  end if;
  if jsonb_typeof(v_e -> 'grad_years') = 'array' and jsonb_array_length(v_e -> 'grad_years') > 0 then
    if p_grad_date is null or not exists (
      select 1 from jsonb_array_elements_text(v_e -> 'grad_years') y
      where y = extract(year from p_grad_date)::int::text
    ) then
      v_fail := array_append(v_fail, 'grad_year');
    end if;
  end if;
  if jsonb_typeof(v_e -> 'grad_within_months') = 'number' then
    if p_grad_date is null then
      v_fail := array_append(v_fail, 'grad_within');
    else
      -- 한국 시간 달력 기준 지난 달 수 (common.ts monthsBetween)
      v_months := (extract(year from v_today)::int - extract(year from p_grad_date)::int) * 12
                + (extract(month from v_today)::int - extract(month from p_grad_date)::int);
      if v_months > 0 and extract(day from v_today) < extract(day from p_grad_date) then
        v_months := v_months - 1;
      elsif v_months < 0 and extract(day from v_today) > extract(day from p_grad_date) then
        v_months := v_months + 1;
      end if;
      if v_months > (v_e ->> 'grad_within_months')::numeric then
        v_fail := array_append(v_fail, 'grad_within');
      end if;
    end if;
  end if;
  if jsonb_typeof(v_e -> 'depts') = 'array' and jsonb_array_length(v_e -> 'depts') > 0 then
    if p_dept is null or not ((v_e -> 'depts') ? p_dept) then
      v_fail := array_append(v_fail, 'dept');
    end if;
  end if;
  if jsonb_typeof(v_e -> 'degrees') = 'array' and jsonb_array_length(v_e -> 'degrees') > 0 then
    v_label := case p_degree when 'bachelor' then '학사' when 'master' then '석사' when 'doctor' then '박사' end;
    if p_degree is null or not ((v_e -> 'degrees') ? p_degree or (v_label is not null and (v_e -> 'degrees') ? v_label)) then
      v_fail := array_append(v_fail, 'degree');
    end if;
  end if;
  return v_fail;
end;
$$;

-- 진행 기간이 겹치는지 (lib/scoring/common.ts periodsOverlap: 닫힌 구간, starts_at이 없으면 겹치지 않음)
create function public.periods_overlap(a_start timestamptz, a_end timestamptz, b_start timestamptz, b_end timestamptz)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select a_start is not null and b_start is not null
     and tstzrange(a_start, coalesce(a_end, a_start), '[]') && tstzrange(b_start, coalesce(b_end, b_start), '[]')
$$;

-- 이 졸업생의 다른 신청 중 이 프로그램과 일정이 겹치고 상태가 p_statuses인 것 하나 (없으면 null)
create function public.find_schedule_conflict(p_graduate_id uuid, p_program_id uuid, p_statuses text[])
returns uuid
language sql
stable
set search_path = ''
as $$
  select a.id
  from public.applications a
  join public.programs other on other.id = a.program_id
  join public.programs me on me.id = p_program_id
  where a.graduate_id = p_graduate_id
    and a.program_id <> p_program_id
    and a.status = any (p_statuses)
    and public.periods_overlap(me.starts_at, me.ends_at, other.starts_at, other.ends_at)
  order by a.applied_at
  limit 1
$$;

-- 상태 이력 한 줄. 알림 target_id를 전이마다 다르게 만들려고 이력 id를 돌려준다.
create function public.record_application_event(
  p_application_id uuid, p_from text, p_to text, p_actor uuid, p_reason text default null
) returns uuid
language sql
set search_path = ''
as $$
  insert into public.application_events (application_id, from_status, to_status, actor_id, reason)
  values (p_application_id, p_from, p_to, p_actor, p_reason)
  returning id
$$;

-- 예약 알림을 만들거나(이미 있으면) 다시 예약한다. 이미 보낸 알림은 건드리지 않는다.
-- (enqueue_notification은 같은 (user, type, target)이 있으면 그대로 두므로, 시각이 바뀐 오픈 예고나 다시 담은 경우를 위해)
create function public.schedule_notification(
  p_user_id uuid, p_type text, p_target_id text, p_payload jsonb, p_scheduled_at timestamptz
) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  v_id := public.enqueue_notification(p_user_id, p_type, p_target_id, p_payload, p_scheduled_at);
  update public.notifications
     set status = 'pending', scheduled_at = p_scheduled_at, payload = coalesce(p_payload, '{}'::jsonb)
   where id = v_id and status in ('pending', 'skipped') and sent_at is null;
  return v_id;
end;
$$;

-- 확정 마감 임박 알림(마감 N시간 전) 예약. publish_results(E12)도 선발자에게 이 함수를 쓸 수 있다.
-- p_key: 같은 신청이 다시 선발될 때 겹치지 않게 붙이는 구분자(보통 상태 이력 id)
create function public.schedule_confirm_reminders(p_app public.applications, p_title text, p_key text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_hours int;
  v_at timestamptz;
begin
  if p_app.confirm_due_at is null then
    return;
  end if;
  for v_hours in
    select h::int from jsonb_array_elements_text(coalesce(public.get_setting('notify.confirm_reminder_hours'), '[]'::jsonb)) h
  loop
    v_at := p_app.confirm_due_at - make_interval(hours => v_hours);
    if v_at > clock_timestamp() then
      perform public.schedule_notification(
        p_app.graduate_id, 'confirm_due_soon', p_app.id::text || ':' || p_key || ':' || v_hours || 'h',
        jsonb_build_object('application_id', p_app.id, 'program_id', p_app.program_id, 'program_title', p_title,
                           'confirm_due_at', p_app.confirm_due_at, 'hours_before', v_hours),
        v_at);
    end if;
  end loop;
end;
$$;

-- 확정·취소·포기된 신청의 남은 마감 임박 알림을 거둔다
create function public.skip_confirm_reminders(p_application_id uuid)
returns void
language sql
set search_path = ''
as $$
  update public.notifications
     set status = 'skipped'
   where status = 'pending' and type = 'confirm_due_soon' and payload ->> 'application_id' = p_application_id::text
$$;

-- 오픈 예고(오픈 24시간·30분 전) 예약. 이미 지난 시점은 건너뛴다.
create function public.schedule_open_reminders(p_user_id uuid, p_program public.programs)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_min int;
  v_at timestamptz;
begin
  for v_min in
    select m::int from jsonb_array_elements_text(coalesce(public.get_setting('notify.apply_open_reminder_minutes'), '[]'::jsonb)) m
  loop
    v_at := p_program.apply_opens_at - make_interval(mins => v_min);
    if v_at > clock_timestamp() then
      perform public.schedule_notification(
        p_user_id, 'apply_open_soon', p_program.id::text || ':' || v_min || 'm',
        jsonb_build_object('program_id', p_program.id, 'program_title', p_program.title,
                           'apply_opens_at', p_program.apply_opens_at, 'minutes_before', v_min),
        v_at);
    end if;
  end loop;
end;
$$;

create function public.skip_open_reminders(p_user_id uuid, p_program_id uuid)
returns void
language sql
set search_path = ''
as $$
  update public.notifications
     set status = 'skipped'
   where status = 'pending' and type = 'apply_open_soon' and payload ->> 'program_id' = p_program_id::text
     and (p_user_id is null or user_id = p_user_id)
$$;

-- 대기 순번을 1번부터 빈틈없이 다시 매기고, 설정 순번(3번) 이내로 올라온 사람에게 알린다.
create function public.renumber_waitlist(p_program_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_within int := (public.get_setting('application.waitlist_notify_within'))::int;
  v_title text;
  r record;
begin
  select title into v_title from public.programs where id = p_program_id;
  for r in
    select a.id, a.graduate_id, a.waitlist_no as old_no,
           (row_number() over (order by a.waitlist_no nulls last, a.applied_at, a.id))::int as new_no
    from public.applications a
    where a.program_id = p_program_id and a.status = 'waitlisted'
  loop
    if r.old_no is distinct from r.new_no then
      update public.applications set waitlist_no = r.new_no where id = r.id;
      if v_within is not null and r.old_no is not null and r.new_no < r.old_no and r.new_no <= v_within then
        perform public.enqueue_notification(
          r.graduate_id, 'waitlist_moved', r.id::text || ':w' || r.new_no,
          jsonb_build_object('application_id', r.id, 'program_id', p_program_id, 'program_title', v_title,
                             'waitlist_no', r.new_no));
      end if;
    end if;
  end loop;
end;
$$;

-- 빈자리만큼 대기자를 승격한다(선발 상태 + 확정 마감). 호출자가 프로그램 행을 잠갔다고 보지만 여기서도 잠근다.
-- - 자리 = selected·confirmed·completed·no_show 수. 정원이 줄어 자리가 정원 이상이면 승격하지 않는다.
-- - 승격 대상이 다른 프로그램을 확정해 일정이 겹치면 건너뛰고(대기 유지) 본인에게 선택 요청 알림.
-- - 운영 취소됐거나 이미 시작한 프로그램은 승격하지 않는다(임의).
create function public.promote_waitlist_core(p_program_id uuid, p_actor uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_prog public.programs;
  v_now timestamptz := clock_timestamp();
  v_seats int;
  v_cand public.applications;
  v_conflict uuid;
  v_event uuid;
  v_old_no int;
  v_promoted uuid[] := '{}';
  v_skipped uuid[] := '{}';
begin
  select * into v_prog from public.programs where id = p_program_id for update;
  if not found then
    raise exception 'not_found';
  end if;

  if v_prog.status <> 'cancelled' and (v_prog.starts_at is null or v_now < v_prog.starts_at) then
    loop
      select count(*) into v_seats
      from public.applications
      where program_id = p_program_id and status in ('selected', 'confirmed', 'completed', 'no_show');
      exit when v_seats >= v_prog.capacity;

      select * into v_cand
      from public.applications
      where program_id = p_program_id and status = 'waitlisted' and not (id = any (v_skipped))
      order by waitlist_no nulls last, applied_at, id
      limit 1
      for update;
      exit when not found;

      v_conflict := public.find_schedule_conflict(v_cand.graduate_id, p_program_id, array['confirmed']);
      if v_conflict is not null then
        v_skipped := array_append(v_skipped, v_cand.id);
        if not exists (
          select 1 from public.notifications
          where user_id = v_cand.graduate_id and type = 'schedule_conflict_choice' and target_id = v_cand.id::text
        ) then
          perform public.record_application_event(v_cand.id, 'waitlisted', 'waitlisted', p_actor, 'skipped_schedule_conflict');
          perform public.enqueue_notification(
            v_cand.graduate_id, 'schedule_conflict_choice', v_cand.id::text,
            jsonb_build_object('application_id', v_cand.id, 'program_id', p_program_id, 'program_title', v_prog.title,
                               'conflict_application_id', v_conflict));
        end if;
        continue;
      end if;

      v_old_no := v_cand.waitlist_no;
      update public.applications
         set status = 'selected', decided_at = v_now,
             confirm_due_at = v_now + make_interval(hours => v_prog.confirm_hours),
             waitlist_no = null
       where id = v_cand.id
      returning * into v_cand;
      v_event := public.record_application_event(v_cand.id, 'waitlisted', 'selected', p_actor, 'waitlist_promoted');
      perform public.enqueue_notification(
        v_cand.graduate_id, 'waitlist_promoted', v_cand.id::text || ':' || v_event,
        jsonb_build_object('application_id', v_cand.id, 'program_id', p_program_id, 'program_title', v_prog.title,
                           'confirm_due_at', v_cand.confirm_due_at));
      perform public.schedule_confirm_reminders(v_cand, v_prog.title, v_event::text);
      perform public.log_event('waitlist_promoted', v_cand.graduate_id,
        jsonb_build_object('program_id', p_program_id, 'waitlist_no', v_old_no));
      v_promoted := array_append(v_promoted, v_cand.id);
    end loop;
  end if;

  perform public.renumber_waitlist(p_program_id);
  return jsonb_build_object('program_id', p_program_id, 'promoted', to_jsonb(v_promoted), 'skipped', to_jsonb(v_skipped));
end;
$$;

-- 취소 결과 모양: 신청 + 제한 여부 + 재신청 가능 여부
create function public.cancel_result_json(p_app public.applications)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select public.application_json(p_app) || jsonb_build_object(
    'penalized', exists (select 1 from public.penalties x where x.application_id = p_app.id and x.reason = 'late_cancel'),
    'reapply_allowed', coalesce((
      select p_app.status = 'cancelled' and not p_app.late_cancel and p.status = 'active'
         and clock_timestamp() >= p.apply_opens_at and clock_timestamp() < p.apply_closes_at
      from public.programs p where p.id = p_app.program_id
    ), false)
  )
$$;

-- 신청 취소·포기 공통 처리 (cancel_application, choose_between). 호출자가 graduates·programs·applications 행을 잠갔다.
-- - 자리를 가진 신청(selected·confirmed)을 취소 마감(cancel_deadline, 없으면 시작 N일 전) 뒤에 취소하면 늦은 취소.
-- - 늦은 취소가 설정 횟수(2회)만큼 쌓일 때마다 신청 제한(penalties) 1건. until은 그다음 선발형 회차의 마감 시각.
-- - 자리가 비면 바로 대기자를 승격하고, 대기자가 빠지면 순번을 다시 매긴다.
create function public.cancel_application_core(
  p_app public.applications, p_prog public.programs, p_to text, p_actor uuid, p_reason text
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_held boolean := p_app.status in ('selected', 'confirmed');
  v_days int := (public.get_setting('application.cancel_deadline_days'))::int;
  v_deadline timestamptz;
  v_late boolean;
  v_limit int;
  v_late_count int;
  v_pen_count int;
  v_until timestamptz;
  v_pen uuid;
  v_event uuid;
  v_app public.applications;
  v_result jsonb;
begin
  v_deadline := coalesce(p_prog.cancel_deadline,
                         case when v_days is not null then p_prog.starts_at - make_interval(days => v_days) end);
  v_late := p_to = 'cancelled' and v_held and v_deadline is not null and v_now > v_deadline;

  update public.applications
     set status = p_to, late_cancel = late_cancel or v_late, waitlist_no = null
   where id = p_app.id
  returning * into v_app;
  v_event := public.record_application_event(p_app.id, p_app.status, p_to, p_actor,
                                             coalesce(p_reason, case when v_late then 'late_cancel' end));
  perform public.skip_confirm_reminders(p_app.id);

  if v_late then
    v_limit := (public.get_setting('application.late_cancel_limit'))::int;
    select count(*) into v_late_count from public.applications where graduate_id = p_app.graduate_id and late_cancel;
    select count(*) into v_pen_count from public.penalties where graduate_id = p_app.graduate_id and reason = 'late_cancel';
    if v_limit is not null and v_limit > 0 and v_late_count >= (v_pen_count + 1) * v_limit then
      select min(apply_closes_at) into v_until
      from public.programs
      where selection_type = 'selective' and status = 'active' and apply_opens_at > v_now;
      insert into public.penalties (graduate_id, reason, until, application_id)
      values (p_app.graduate_id, 'late_cancel', v_until, p_app.id)
      returning id into v_pen;
      perform public.enqueue_notification(
        p_app.graduate_id, 'late_cancel_penalty', v_pen::text,
        jsonb_build_object('penalty_id', v_pen, 'until', v_until, 'late_cancel_count', v_late_count,
                           'application_id', p_app.id, 'program_id', p_prog.id, 'program_title', p_prog.title));
    end if;
  end if;

  v_result := public.cancel_result_json(v_app);
  perform public.enqueue_notification(
    p_app.graduate_id, 'application_cancelled', p_app.id::text || ':' || v_event,
    jsonb_build_object('application_id', p_app.id, 'program_id', p_prog.id, 'program_title', p_prog.title,
                       'status', p_to, 'late_cancel', v_late, 'reapply_allowed', v_result -> 'reapply_allowed'));
  perform public.log_event('application_cancelled', p_app.graduate_id,
    jsonb_build_object('program_id', p_prog.id, 'from_status', p_app.status, 'late_cancel', v_late,
                       'timing', case when v_now < p_prog.apply_closes_at then 'before_close' else 'after_close' end));

  if v_held then
    perform public.promote_waitlist_core(p_prog.id, p_actor);
  elsif p_app.status = 'waitlisted' then
    perform public.renumber_waitlist(p_prog.id);
  end if;
  return v_result;
end;
$$;

-- 선발·승격된 자리 확정 공통 처리 (confirm_selection, choose_between). 호출자가 행을 잠갔다.
create function public.confirm_application_core(p_app public.applications, p_prog public.programs, p_actor uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_conflict uuid;
  v_app public.applications;
begin
  if p_app.status = 'confirmed' then
    return public.application_json(p_app);
  end if;
  if p_app.status = 'forfeited' then
    raise exception 'confirm_expired';
  end if;
  if p_app.status <> 'selected' or p_prog.status = 'cancelled' then
    raise exception 'invalid_state' using detail = p_app.status;
  end if;
  if p_app.confirm_due_at is not null and v_now > p_app.confirm_due_at then
    raise exception 'confirm_expired' using detail = p_app.confirm_due_at::text;
  end if;
  v_conflict := public.find_schedule_conflict(p_app.graduate_id, p_prog.id, array['confirmed']);
  if v_conflict is not null then
    raise exception 'schedule_conflict' using detail = v_conflict::text;
  end if;

  update public.applications set status = 'confirmed', confirmed_at = v_now where id = p_app.id
  returning * into v_app;
  perform public.record_application_event(p_app.id, 'selected', 'confirmed', p_actor);
  perform public.skip_confirm_reminders(p_app.id);
  perform public.log_event('application_confirmed', p_app.graduate_id,
    jsonb_build_object('program_id', p_prog.id,
                       'hours_to_confirm', round(extract(epoch from v_now - coalesce(p_app.decided_at, p_app.applied_at)) / 3600, 2)));
  return public.application_json(v_app);
end;
$$;

-- 프로그램 행 검증 (upsert_program, clone_program)
create function public.validate_program(p public.programs)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p.type is null or p.type not in ('internship', 'field_practice', 'job_referral', 'training', 'camp')
     or p.title is null or btrim(p.title) = ''
     or p.selection_type is null or p.selection_type not in ('first_come', 'selective', 'referral')
     or p.capacity is null or p.capacity <= 0
     or (p.waitlist_limit is not null and p.waitlist_limit < 0)
     or p.apply_opens_at is null or p.apply_closes_at is null or p.apply_opens_at >= p.apply_closes_at
     or (p.wish_opens_at is not null and p.wish_opens_at > p.apply_opens_at)
     or (p.starts_at is not null and p.ends_at is not null and p.starts_at > p.ends_at)
     or p.confirm_hours is null or p.confirm_hours <= 0
     or p.eligibility is null or jsonb_typeof(p.eligibility) <> 'object'
  then
    raise exception 'invalid_input';
  end if;
end;
$$;

-- 운영 정책: 같은 날 선발형 오픈은 최소 N분 간격
create function public.check_selective_open_gap(p public.programs)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  v_gap int := (public.get_setting('program.selective_open_gap_minutes'))::int;
  v_other uuid;
begin
  if p.selection_type <> 'selective' or v_gap is null or v_gap <= 0 then
    return;
  end if;
  select o.id into v_other
  from public.programs o
  where o.id <> p.id and o.status <> 'cancelled' and o.selection_type = 'selective'
    and abs(extract(epoch from o.apply_opens_at - p.apply_opens_at)) < v_gap * 60
  limit 1;
  if v_other is not null then
    raise exception 'open_time_conflict' using detail = v_other::text;
  end if;
end;
$$;

-- ═════════════ 프로그램 관리 (E6) ═════════════

-- 등록(관리자) 또는 수정(관리자·운영 상담사). p_data는 programs 컬럼 이름의 json. id가 있으면 수정.
-- 반환: programs 행 json
create function public.upsert_program(p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_id uuid;
  v_old public.programs;
  v_new public.programs;
  v_lead int;
  v_changes jsonb;
  v_notify jsonb;
  r record;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_input';
  end if;
  begin
    v_id := nullif(p_data ->> 'id', '')::uuid;
  exception when invalid_text_representation then
    raise exception 'invalid_input';
  end;

  if v_id is null then
    -- ───── 등록 ─────
    if not public.is_admin() then
      raise exception 'forbidden';
    end if;
    begin
      v_new := jsonb_populate_record(null::public.programs, p_data);
    exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow
                   or numeric_value_out_of_range or invalid_parameter_value then
      raise exception 'invalid_input';
    end;
    v_new.id := gen_random_uuid();
    v_new.status := 'active';
    v_new.created_by := v_uid;
    v_new.created_at := v_now;
    v_new.updated_at := v_now;
    v_new.job_tags := coalesce(v_new.job_tags, '{}');
    v_new.eligibility := coalesce(v_new.eligibility, '{}'::jsonb);
    v_new.confirm_hours := coalesce(v_new.confirm_hours, (public.get_setting('application.confirm_hours'))::int);
    perform public.validate_program(v_new);

    v_lead := (public.get_setting('program.register_lead_days'))::int;
    if v_lead is not null and v_new.apply_opens_at < v_now + make_interval(days => v_lead) then
      raise exception 'register_too_late' using detail = v_lead::text;
    end if;
    perform public.check_selective_open_gap(v_new);

    insert into public.programs (
      id, type, title, org_name, job_tags, selection_type, capacity, waitlist_limit, wish_opens_at,
      apply_opens_at, apply_closes_at, confirm_hours, cancel_deadline, starts_at, ends_at, eligibility,
      description, location, region, employment_type, status, created_by, series_id
    ) values (
      v_new.id, v_new.type, v_new.title, v_new.org_name, v_new.job_tags, v_new.selection_type, v_new.capacity,
      v_new.waitlist_limit, v_new.wish_opens_at, v_new.apply_opens_at, v_new.apply_closes_at, v_new.confirm_hours,
      v_new.cancel_deadline, v_new.starts_at, v_new.ends_at, v_new.eligibility, v_new.description, v_new.location,
      v_new.region, v_new.employment_type, v_new.status, v_new.created_by, v_new.series_id
    )
    returning * into v_new;
    perform public.log_audit('program_create', v_new.id::text,
                             jsonb_build_object('title', v_new.title, 'series_id', v_new.series_id));

    -- 다음 회차 안내: 같은 묶음에서 "다음 회차 알림 받기"를 누른 졸업생
    for r in
      select graduate_id from public.next_round_alerts
      where series_id = coalesce(v_new.series_id, v_new.id) and notified_at is null
      for update
    loop
      perform public.enqueue_notification(
        r.graduate_id, 'next_round_open', v_new.id::text,
        jsonb_build_object('program_id', v_new.id, 'program_title', v_new.title,
                           'wish_opens_at', v_new.wish_opens_at, 'apply_opens_at', v_new.apply_opens_at));
    end loop;
    update public.next_round_alerts
       set notified_at = v_now, notified_program_id = v_new.id
     where series_id = coalesce(v_new.series_id, v_new.id) and notified_at is null;

    return to_jsonb(v_new);
  end if;

  -- ───── 수정 ─────
  select * into v_old from public.programs where id = v_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not (public.is_admin() or public.is_program_operator(v_id)) then
    raise exception 'forbidden';
  end if;
  if v_old.status = 'cancelled' then
    raise exception 'invalid_state' using detail = 'cancelled';
  end if;
  begin
    v_new := jsonb_populate_record(v_old, p_data - 'id' - 'status' - 'series_id' - 'created_by' - 'created_at' - 'updated_at');
  exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow
                 or numeric_value_out_of_range or invalid_parameter_value then
    raise exception 'invalid_input';
  end;
  perform public.validate_program(v_new);

  -- 오픈 후에는 마감 연장만 (오픈 시각·선발 방식은 그대로)
  if v_now >= v_old.apply_opens_at then
    if v_new.apply_opens_at <> v_old.apply_opens_at or v_new.apply_closes_at < v_old.apply_closes_at
       or v_new.selection_type <> v_old.selection_type then
      raise exception 'invalid_change' using detail = 'after_open';
    end if;
  elsif v_new.apply_opens_at <> v_old.apply_opens_at and v_new.apply_opens_at <= v_now then
    raise exception 'invalid_change' using detail = 'open_in_past';
  end if;
  if v_new.apply_opens_at <> v_old.apply_opens_at or v_new.selection_type <> v_old.selection_type then
    perform public.check_selective_open_gap(v_new);
  end if;

  select coalesce(jsonb_object_agg(n.key, jsonb_build_object('old', o.value, 'new', n.value)), '{}'::jsonb)
    into v_changes
  from jsonb_each(to_jsonb(v_new)) n
  join jsonb_each(to_jsonb(v_old)) o using (key)
  where n.value is distinct from o.value and n.key <> 'updated_at';

  if v_changes = '{}'::jsonb then
    return to_jsonb(v_old); -- 바뀐 것이 없으면 아무것도 하지 않는다 (멱등)
  end if;

  update public.programs set
    type = v_new.type, title = v_new.title, org_name = v_new.org_name, job_tags = v_new.job_tags,
    selection_type = v_new.selection_type, capacity = v_new.capacity, waitlist_limit = v_new.waitlist_limit,
    wish_opens_at = v_new.wish_opens_at, apply_opens_at = v_new.apply_opens_at, apply_closes_at = v_new.apply_closes_at,
    confirm_hours = v_new.confirm_hours, cancel_deadline = v_new.cancel_deadline,
    starts_at = v_new.starts_at, ends_at = v_new.ends_at, eligibility = v_new.eligibility,
    description = v_new.description, location = v_new.location, region = v_new.region,
    employment_type = v_new.employment_type
  where id = v_id
  returning * into v_new;
  perform public.log_audit('program_update', v_id::text, jsonb_build_object('changes', v_changes));

  -- 프로그램 변경 알림: 일정·장소가 바뀌면 신청자·대기자·담은 사람에게
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_notify
  from jsonb_each(v_changes)
  where key in ('apply_opens_at', 'apply_closes_at', 'starts_at', 'ends_at', 'location');
  if v_notify <> '{}'::jsonb then
    for r in
      select graduate_id from public.applications
      where program_id = v_id and status in ('submitted', 'selected', 'confirmed', 'waitlisted')
      union
      select graduate_id from public.wishlists where program_id = v_id
    loop
      perform public.enqueue_notification(
        r.graduate_id, 'program_changed', v_id::text || ':' || floor(extract(epoch from v_now) * 1000)::bigint,
        jsonb_build_object('program_id', v_id, 'program_title', v_new.title, 'changes', v_notify));
    end loop;
  end if;

  -- 오픈 시각이 바뀌면 담은 사람의 오픈 예고를 다시 예약
  if v_new.apply_opens_at <> v_old.apply_opens_at then
    for r in select graduate_id from public.wishlists where program_id = v_id loop
      perform public.schedule_open_reminders(r.graduate_id, v_new);
    end loop;
  end if;

  -- 정원이 늘면 늘어난 만큼 대기자 승격 (줄면 확정자는 유지되고 자리가 정원 밑으로 내려올 때까지 승격이 멈춘다)
  if v_new.capacity > v_old.capacity then
    perform public.promote_waitlist_core(v_id, v_uid);
  end if;

  return to_jsonb(v_new);
end;
$$;

-- 신청 일시 중지(p_paused = true)·재개(false). 관리자·운영 상담사. 중지 중 저장된 신청은 유효하다.
-- 반환: {program_id, status}
create function public.pause_program(p_program_id uuid, p_paused boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prog public.programs;
  v_to text := case when coalesce(p_paused, true) then 'paused' else 'active' end;
begin
  select * into v_prog from public.programs where id = p_program_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not (public.is_admin() or public.is_program_operator(p_program_id)) then
    raise exception 'forbidden';
  end if;
  if v_prog.status = 'cancelled' then
    raise exception 'invalid_state' using detail = 'cancelled';
  end if;
  if v_prog.status <> v_to then
    update public.programs set status = v_to where id = p_program_id;
    perform public.log_audit(case when v_to = 'paused' then 'program_pause' else 'program_resume' end, p_program_id::text);
  end if;
  return jsonb_build_object('program_id', p_program_id, 'status', v_to);
end;
$$;

-- 폐강·운영 취소 (관리자). 진행 중인 신청(접수·선발·확정·대기)을 모두 op_cancelled로 바꾸고
-- (동시 신청 한도에서 빠짐) 신청자·대기자·담은 사람에게 대체 프로그램(최대 3개)과 함께 알린다.
-- 반환: {program_id, status: 'cancelled', affected: 운영 취소된 신청 수}
create function public.cancel_program(p_program_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_prog public.programs;
  v_app public.applications;
  v_count int := 0;
  v_alts jsonb;
  r record;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_prog from public.programs where id = p_program_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_prog.status = 'cancelled' then
    return jsonb_build_object('program_id', p_program_id, 'status', 'cancelled', 'affected', 0);
  end if;

  update public.programs set status = 'cancelled' where id = p_program_id;

  for v_app in
    select * from public.applications
    where program_id = p_program_id and status in ('submitted', 'selected', 'confirmed', 'waitlisted')
    order by applied_at
    for update
  loop
    update public.applications set status = 'op_cancelled', waitlist_no = null where id = v_app.id;
    perform public.record_application_event(v_app.id, v_app.status, 'op_cancelled', v_uid, coalesce(p_reason, 'program_cancelled'));
    perform public.skip_confirm_reminders(v_app.id);
    v_count := v_count + 1;
  end loop;

  -- 대체 프로그램: 아직 신청을 받는 운영 중 프로그램, 같은 유형 먼저
  select coalesce(jsonb_agg(jsonb_build_object('program_id', x.id, 'title', x.title, 'apply_closes_at', x.apply_closes_at)), '[]'::jsonb)
    into v_alts
  from (
    select o.id, o.title, o.apply_closes_at
    from public.programs o
    where o.id <> p_program_id and o.status = 'active' and o.apply_closes_at > clock_timestamp()
    order by (o.type = v_prog.type) desc, o.apply_opens_at
    limit 3
  ) x;

  perform public.skip_open_reminders(null, p_program_id);
  for r in
    select graduate_id from public.applications where program_id = p_program_id and status = 'op_cancelled'
    union
    select graduate_id from public.wishlists where program_id = p_program_id
  loop
    perform public.enqueue_notification(
      r.graduate_id, 'program_cancelled', p_program_id::text,
      jsonb_build_object('program_id', p_program_id, 'program_title', v_prog.title, 'reason', p_reason,
                         'alternatives', v_alts));
  end loop;

  perform public.log_audit('program_cancel', p_program_id::text,
                           jsonb_build_object('reason', p_reason, 'affected', v_count));
  return jsonb_build_object('program_id', p_program_id, 'status', 'cancelled', 'affected', v_count);
end;
$$;

-- 지난 회차를 복제해 날짜만 바꿔 등록 (관리자). p_dates: {wish_opens_at?, apply_opens_at, apply_closes_at,
-- cancel_deadline?, starts_at?, ends_at?} 그리고 필요하면 다른 컬럼(title, capacity 등)도 덮어쓴다.
-- 날짜 컬럼은 p_dates에 없으면 비운다. 같은 회차 묶음(series_id)으로 이어진다. 반환: 새 programs 행 json
create function public.clone_program(p_program_id uuid, p_dates jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_src public.programs;
  v_data jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_dates is null or jsonb_typeof(p_dates) <> 'object' then
    raise exception 'invalid_input';
  end if;
  select * into v_src from public.programs where id = p_program_id;
  if not found then
    raise exception 'not_found';
  end if;
  v_data := (to_jsonb(v_src)
              - 'id' - 'status' - 'created_by' - 'created_at' - 'updated_at'
              - 'wish_opens_at' - 'apply_opens_at' - 'apply_closes_at' - 'cancel_deadline' - 'starts_at' - 'ends_at')
            || (p_dates - 'id' - 'series_id')
            || jsonb_build_object('series_id', coalesce(v_src.series_id, v_src.id));
  return public.upsert_program(v_data);
end;
$$;

-- 대기 승격 (관리자·운영 상담사가 수동으로, 또는 service_role). 취소·확정 마감·정원 증가 때는 자동으로 불린다.
-- 반환: {program_id, promoted: [application_id], skipped: [일정 중복으로 건너뛴 application_id]}
create function public.promote_waitlist(p_program_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.is_admin() or public.is_program_operator(p_program_id)
          or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'forbidden';
  end if;
  if not exists (select 1 from public.programs where id = p_program_id) then
    raise exception 'not_found';
  end if;
  return public.promote_waitlist_core(p_program_id, auth.uid());
end;
$$;

-- ═════════════ 졸업생: 담기·신청·취소·확정 (E7·E8·E11) ═════════════

-- 관심 담기/빼기. 담기는 마감 전까지(관심 담기 기간이 있으면 그때부터), 설정 한도(10개)까지, 자격 충족자만.
-- 한도는 아직 마감되지 않은 운영 중 프로그램만 센다(임의). 담으면 오픈 24시간·30분 전 예고를 예약한다.
-- 반환: {program_id, wished: bool, wish_count}
create function public.toggle_wishlist(p_program_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_grad public.graduates;
  v_prog public.programs;
  v_fail text[];
  v_limit int := (public.get_setting('application.wishlist_limit'))::int;
  v_count int;
  v_wished boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  select * into v_grad from public.graduates where user_id = v_uid for update;
  if not found then
    raise exception 'not_registered';
  end if;
  select * into v_prog from public.programs where id = p_program_id;
  if not found then
    raise exception 'not_found';
  end if;

  if exists (select 1 from public.wishlists where graduate_id = v_uid and program_id = p_program_id) then
    delete from public.wishlists where graduate_id = v_uid and program_id = p_program_id;
    perform public.skip_open_reminders(v_uid, p_program_id);
    v_wished := false;
  else
    if v_prog.status = 'cancelled' or v_now >= v_prog.apply_closes_at then
      raise exception 'closed';
    end if;
    if v_prog.wish_opens_at is not null and v_now < v_prog.wish_opens_at then
      raise exception 'not_open' using detail = v_prog.wish_opens_at::text;
    end if;
    v_fail := public.program_eligibility_failures(v_grad.dept, v_grad.degree, v_grad.grad_date, v_prog.eligibility, v_now);
    if cardinality(v_fail) > 0 then
      raise exception 'not_eligible' using detail = array_to_string(v_fail, ',');
    end if;
    if v_limit is not null then
      select count(*) into v_count
      from public.wishlists w join public.programs p on p.id = w.program_id
      where w.graduate_id = v_uid and p.status <> 'cancelled' and p.apply_closes_at > v_now;
      if v_count >= v_limit then
        raise exception 'wishlist_full' using detail = v_limit::text;
      end if;
    end if;
    insert into public.wishlists (graduate_id, program_id) values (v_uid, p_program_id);
    perform public.schedule_open_reminders(v_uid, v_prog);
    perform public.log_event('wishlist_added', v_uid, jsonb_build_object('program_id', p_program_id));
    v_wished := true;
  end if;

  select count(*) into v_count from public.wishlists where program_id = p_program_id;
  return jsonb_build_object('program_id', p_program_id, 'wished', v_wished, 'wish_count', v_count);
end;
$$;

-- 신청. 프로그램 행을 잠그고(SELECT … FOR UPDATE) 판정한다.
-- 순서: 기존 신청이 있으면 그대로 반환(멱등) → 운영 상태 → 서버 시각 오픈·마감 → 가입 승인 → 자격
--       → (선발형·추천형) 신청 제한·동시 신청 한도 → (선착순) 빈자리면 확정(일정 중복 검사), 아니면 대기(대기 한도)
-- 스스로 취소한 신청(늦은 취소 제외)은 신청 기간 안이면 같은 행으로 다시 신청할 수 있다(맨 뒤로).
-- 반환: application_json (status: confirmed | waitlisted | submitted)
-- 오류: not_authenticated, forbidden, not_registered, not_found, paused, not_open, closed, approval_pending,
--       not_eligible, penalized, limit_exceeded, schedule_conflict, waitlist_full
create function public.apply_to_program(p_program_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz;
  v_grad public.graduates;
  v_prog public.programs;
  v_app public.applications;
  v_reapply boolean := false;
  v_selective boolean;
  v_fail text[];
  v_until timestamptz;
  v_limit int;
  v_count int;
  v_seats int;
  v_wait int;
  v_status text;
  v_wait_no int;
  v_event uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  -- 같은 사람의 요청(연타·여러 기기)은 졸업생 행 잠금으로 한 줄로 세운다
  select * into v_grad from public.graduates where user_id = v_uid for update;
  if not found then
    raise exception 'not_registered';
  end if;
  -- 정원 판정은 프로그램 행 잠금 안에서
  select * into v_prog from public.programs where id = p_program_id for update;
  if not found then
    raise exception 'not_found';
  end if;

  select * into v_app from public.applications
  where program_id = p_program_id and graduate_id = v_uid
  for update;
  if found then
    if v_app.status <> 'cancelled' or v_app.late_cancel then
      return public.application_json(v_app);
    end if;
    v_reapply := true;
  end if;

  v_now := clock_timestamp();
  if v_prog.status = 'cancelled' then
    raise exception 'closed' using detail = 'program_cancelled';
  end if;
  if v_prog.status = 'paused' then
    raise exception 'paused';
  end if;
  if v_now < v_prog.apply_opens_at then
    raise exception 'not_open' using detail = v_prog.apply_opens_at::text;
  end if;
  if v_now >= v_prog.apply_closes_at then
    raise exception 'closed';
  end if;

  v_selective := v_prog.selection_type in ('selective', 'referral');
  if v_grad.approval_status = 'rejected' then
    raise exception 'forbidden' using detail = 'registration_rejected';
  end if;
  if v_selective and v_grad.approval_status <> 'approved' then
    raise exception 'approval_pending';
  end if;

  v_fail := public.program_eligibility_failures(v_grad.dept, v_grad.degree, v_grad.grad_date, v_prog.eligibility, v_now);
  if cardinality(v_fail) > 0 then
    raise exception 'not_eligible' using detail = array_to_string(v_fail, ',');
  end if;

  if v_selective then
    select max(coalesce(until, 'infinity'::timestamptz)) into v_until
    from public.penalties
    where graduate_id = v_uid and lifted_at is null and (until is null or until > v_now);
    if v_until is not null then
      raise exception 'penalized' using detail = v_until::text;
    end if;

    v_limit := (public.get_setting('application.selective_limit'))::int;
    if v_limit is not null then
      select count(*) into v_count
      from public.applications a join public.programs p on p.id = a.program_id
      where a.graduate_id = v_uid and a.program_id <> p_program_id
        and p.selection_type in ('selective', 'referral')
        and a.status in ('submitted', 'selected', 'confirmed', 'waitlisted');
      if v_count >= v_limit then
        raise exception 'limit_exceeded' using detail = v_limit::text;
      end if;
    end if;
    v_status := 'submitted';
  else
    select count(*) filter (where status in ('selected', 'confirmed', 'completed', 'no_show')),
           count(*) filter (where status = 'waitlisted')
      into v_seats, v_wait
    from public.applications
    where program_id = p_program_id;
    if v_seats < v_prog.capacity then
      if public.find_schedule_conflict(v_uid, p_program_id, array['confirmed']) is not null then
        raise exception 'schedule_conflict';
      end if;
      v_status := 'confirmed';
    else
      if v_prog.waitlist_limit is not null and v_wait >= v_prog.waitlist_limit then
        raise exception 'waitlist_full' using detail = 'next_round_alert_available';
      end if;
      v_status := 'waitlisted';
      v_wait_no := v_wait + 1;
    end if;
  end if;

  -- 마감 직후 도착한 요청: 잠금을 기다린 뒤 저장 직전 시각으로 한 번 더 판정
  v_now := clock_timestamp();
  if v_now >= v_prog.apply_closes_at then
    raise exception 'closed';
  end if;

  if v_reapply then
    update public.applications
       set status = v_status, applied_at = v_now, waitlist_no = v_wait_no,
           decided_at = case when v_status = 'confirmed' then v_now end,
           confirmed_at = case when v_status = 'confirmed' then v_now end,
           confirm_due_at = null, score = null, score_detail = null
     where id = v_app.id
    returning * into v_app;
  else
    insert into public.applications (program_id, graduate_id, status, applied_at, waitlist_no, decided_at, confirmed_at)
    values (p_program_id, v_uid, v_status, v_now, v_wait_no,
            case when v_status = 'confirmed' then v_now end,
            case when v_status = 'confirmed' then v_now end)
    returning * into v_app;
  end if;

  v_event := public.record_application_event(v_app.id, case when v_reapply then 'cancelled' end, v_status, v_uid);
  perform public.enqueue_notification(
    v_uid, 'application_result', v_app.id::text || ':' || v_event,
    jsonb_build_object('application_id', v_app.id, 'program_id', p_program_id, 'program_title', v_prog.title,
                       'status', v_status, 'waitlist_no', v_wait_no));
  perform public.log_event('application_submitted', v_uid,
    jsonb_build_object('program_id', p_program_id, 'result', v_status, 'waitlist_no', v_wait_no,
                       'seconds_since_open', round(extract(epoch from v_now - v_prog.apply_opens_at)::numeric, 3)));
  update public.recommendations
     set applied_at = coalesce(applied_at, v_now)
   where graduate_id = v_uid and item_type = 'program' and item_id = p_program_id;

  return public.application_json(v_app);
end;
$$;

-- 신청 취소 (본인). 시작 전까지 가능하고, 취소 마감(시작 3일 전) 뒤의 자리 취소는 늦은 취소로 표시한다.
-- 이미 끝난 신청(취소·포기·탈락·운영 취소)은 그대로 돌려준다(멱등).
-- 반환: application_json + {penalized, reapply_allowed}
-- 오류: not_authenticated, not_found, forbidden, cancel_closed
create function public.cancel_application(p_application_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_program_id uuid;
  v_prog public.programs;
  v_app public.applications;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select graduate_id, program_id into v_owner, v_program_id from public.applications where id = p_application_id;
  if not found then
    raise exception 'not_found';
  end if;
  if v_owner <> v_uid then
    raise exception 'forbidden';
  end if;

  perform 1 from public.graduates where user_id = v_uid for update;
  select * into v_prog from public.programs where id = v_program_id for update;
  select * into v_app from public.applications where id = p_application_id for update;

  if v_app.status in ('cancelled', 'op_cancelled', 'forfeited', 'rejected') then
    return public.cancel_result_json(v_app);
  end if;
  if v_app.status in ('completed', 'no_show')
     or (v_prog.starts_at is not null and clock_timestamp() >= v_prog.starts_at) then
    raise exception 'cancel_closed';
  end if;
  return public.cancel_application_core(v_app, v_prog, 'cancelled', v_uid, null);
end;
$$;

-- 선발·승격된 자리 확정 (본인). 확정 마감이 지났거나 확정한 다른 프로그램과 일정이 겹치면 거절.
-- 반환: application_json. 오류: not_found, forbidden, confirm_expired, schedule_conflict(DETAIL: 겹치는 신청 id), invalid_state
create function public.confirm_selection(p_application_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_program_id uuid;
  v_prog public.programs;
  v_app public.applications;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select graduate_id, program_id into v_owner, v_program_id from public.applications where id = p_application_id;
  if not found then
    raise exception 'not_found';
  end if;
  if v_owner <> v_uid then
    raise exception 'forbidden';
  end if;
  perform 1 from public.graduates where user_id = v_uid for update;
  select * into v_prog from public.programs where id = v_program_id for update;
  select * into v_app from public.applications where id = p_application_id for update;
  return public.confirm_application_core(v_app, v_prog, v_uid);
end;
$$;

-- 일정이 겹치는 두 자리 중 하나 고르기 (본인). drop은 취소(선발 상태면 포기)하고 keep은 확정한다.
-- keep이 일정 중복으로 승격에서 건너뛴 대기 신청이면, drop을 비운 뒤 승격을 다시 돌려 자리가 있으면 바로 확정한다.
-- 반환: {keep: application_json, drop: application_json + {penalized, reapply_allowed}}
create function public.choose_between(p_keep_id uuid, p_drop_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_keep public.applications;
  v_drop public.applications;
  v_keep_prog public.programs;
  v_drop_prog public.programs;
  v_drop_result jsonb;
  v_keep_result jsonb;
  v_pid uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_keep_id is null or p_drop_id is null or p_keep_id = p_drop_id then
    raise exception 'invalid_input';
  end if;
  select * into v_keep from public.applications where id = p_keep_id;
  if not found then
    raise exception 'not_found';
  end if;
  select * into v_drop from public.applications where id = p_drop_id;
  if not found then
    raise exception 'not_found';
  end if;
  if v_keep.graduate_id <> v_uid or v_drop.graduate_id <> v_uid then
    raise exception 'forbidden';
  end if;

  perform 1 from public.graduates where user_id = v_uid for update;
  for v_pid in select unnest(array[v_keep.program_id, v_drop.program_id]) as id order by 1 loop
    perform 1 from public.programs where id = v_pid for update;
  end loop;
  select * into v_keep_prog from public.programs where id = v_keep.program_id;
  select * into v_drop_prog from public.programs where id = v_drop.program_id;
  select * into v_drop from public.applications where id = p_drop_id for update;
  select * into v_keep from public.applications where id = p_keep_id for update;

  if v_keep.status not in ('selected', 'confirmed', 'waitlisted') then
    raise exception 'invalid_state' using detail = 'keep:' || v_keep.status;
  end if;

  if v_drop.status in ('cancelled', 'forfeited', 'op_cancelled', 'rejected') then
    v_drop_result := public.cancel_result_json(v_drop);
  elsif v_drop.status in ('completed', 'no_show') then
    raise exception 'invalid_state' using detail = 'drop:' || v_drop.status;
  else
    v_drop_result := public.cancel_application_core(
      v_drop, v_drop_prog, case when v_drop.status = 'selected' then 'forfeited' else 'cancelled' end,
      v_uid, 'choose_between');
  end if;

  select * into v_keep from public.applications where id = p_keep_id;
  if v_keep.status = 'waitlisted' then
    perform public.promote_waitlist_core(v_keep.program_id, v_uid);
    select * into v_keep from public.applications where id = p_keep_id;
  end if;
  if v_keep.status in ('selected', 'confirmed') then
    v_keep_result := public.confirm_application_core(v_keep, v_keep_prog, v_uid);
  else
    v_keep_result := public.application_json(v_keep);
  end if;
  return jsonb_build_object('keep', v_keep_result, 'drop', v_drop_result);
end;
$$;

-- "다음 회차 알림 받기" (본인). 같은 회차 묶음의 다음 프로그램이 등록되면 next_round_open 알림. 여러 번 눌러도 1건.
-- 반환: {program_id, series_id, requested: true}
create function public.request_next_round_alert(p_program_id uuid) -- 임의
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_series uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate'
     or not exists (select 1 from public.graduates where user_id = v_uid) then
    raise exception 'forbidden';
  end if;
  select coalesce(series_id, id) into v_series from public.programs where id = p_program_id;
  if not found then
    raise exception 'not_found';
  end if;
  insert into public.next_round_alerts (graduate_id, series_id, program_id)
  values (v_uid, v_series, p_program_id)
  on conflict (graduate_id, series_id) do update
    set program_id = excluded.program_id, notified_at = null, notified_program_id = null
    where public.next_round_alerts.notified_at is not null;
  return jsonb_build_object('program_id', p_program_id, 'series_id', v_series, 'requested', true);
end;
$$;

-- ═════════════ 예약 작업 ═════════════

-- 확정 마감(confirm_due_at)이 지난 선발을 포기 처리하고 그 프로그램의 대기자를 승격한다. 10분마다(pg_cron).
-- 반환: 포기 처리한 신청 수
create function public.expire_confirmations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_pid uuid;
  v_title text;
  v_app public.applications;
  v_event uuid;
  v_count int := 0;
begin
  for v_pid in
    select distinct program_id from public.applications
    where status = 'selected' and confirm_due_at <= v_now
    order by program_id
  loop
    select title into v_title from public.programs where id = v_pid for update;
    for v_app in
      select * from public.applications
      where program_id = v_pid and status = 'selected' and confirm_due_at <= v_now
      order by confirm_due_at
      for update
    loop
      update public.applications set status = 'forfeited' where id = v_app.id;
      v_event := public.record_application_event(v_app.id, 'selected', 'forfeited', null, 'confirm_expired');
      perform public.skip_confirm_reminders(v_app.id);
      perform public.enqueue_notification(
        v_app.graduate_id, 'confirm_expired', v_app.id::text || ':' || v_event,
        jsonb_build_object('application_id', v_app.id, 'program_id', v_pid, 'program_title', v_title,
                           'confirm_due_at', v_app.confirm_due_at));
      v_count := v_count + 1;
    end loop;
    perform public.promote_waitlist_core(v_pid, null);
  end loop;
  return v_count;
end;
$$;

-- ═════════════ 경쟁률 뷰 보강 (E9) ═════════════
-- 기존 열은 그대로 두고 뒤에 붙인다(create or replace view는 열 추가만 허용). 권한은 유지된다.
-- 추가 열(임의): series_id(회차 묶음), prev_program_id·prev_ratio·prev_cutoff_score(지난 회차 경쟁률과 선발 점수 커트라인),
--   waitlist_remaining(대기 한도까지 남은 자리, 한도 없으면 null → 0이면 "대기 마감")
-- 배지(마감 임박·여유·인기)와 오픈 전/후 경쟁률 선택은 lib/scoring/competition.ts가 이 열과 programs로 계산한다.
create or replace view public.program_stats with (security_barrier = true) as
select
  p.id as program_id,
  coalesce(w.wish_count, 0)::int as wish_count,
  coalesce(a.applied_count, 0)::int as applied_count,
  coalesce(a.confirmed_count, 0)::int as confirmed_count,
  coalesce(a.waitlist_count, 0)::int as waitlist_count,
  p.capacity,
  round(coalesce(a.applied_count, 0)::numeric / p.capacity, 2) as ratio,
  round(coalesce(w.wish_count, 0)::numeric / p.capacity, 2) as expected_ratio,
  greatest(p.capacity - coalesce(a.seat_count, 0), 0)::int as remaining,
  coalesce(p.series_id, p.id) as series_id,
  prev.id as prev_program_id,
  prev.ratio as prev_ratio,
  prev.cutoff_score as prev_cutoff_score,
  case when p.waitlist_limit is null then null
       else greatest(p.waitlist_limit - coalesce(a.waitlist_count, 0), 0)::int end as waitlist_remaining
from public.programs p
left join (
  select program_id, count(*) as wish_count
  from public.wishlists
  group by program_id
) w on w.program_id = p.id
left join (
  select
    program_id,
    count(*) filter (where status not in ('cancelled', 'op_cancelled')) as applied_count,
    count(*) filter (where status in ('confirmed', 'completed', 'no_show')) as confirmed_count,
    count(*) filter (where status = 'waitlisted') as waitlist_count,
    count(*) filter (where status in ('selected', 'confirmed', 'completed', 'no_show')) as seat_count
  from public.applications
  group by program_id
) a on a.program_id = p.id
left join lateral (
  select
    pp.id,
    round((select count(*) from public.applications x
           where x.program_id = pp.id and x.status not in ('cancelled', 'op_cancelled'))::numeric / pp.capacity, 2) as ratio,
    -- 커트라인: 처음 선발된 사람 중 가장 낮은 점수 (대기에서 승격된 사람은 뺀다)
    (select min(x.score) from public.applications x
      where x.program_id = pp.id and x.score is not null
        and x.status in ('selected', 'confirmed', 'completed', 'no_show', 'forfeited')
        and not exists (select 1 from public.application_events e
                        where e.application_id = x.id and e.from_status = 'waitlisted' and e.to_status = 'selected')
    ) as cutoff_score
  from public.programs pp
  where coalesce(pp.series_id, pp.id) = coalesce(p.series_id, p.id)
    and pp.id <> p.id and pp.status <> 'cancelled' and pp.apply_opens_at < p.apply_opens_at
  order by pp.apply_opens_at desc
  limit 1
) prev on true;

-- ═════════════ 함수 실행 권한 ═════════════
-- 새 함수는 기본으로 PUBLIC(과 Supabase 기본 권한으로 anon)에 실행 권한이 생기므로 모두 거두고 필요한 것만 준다.
revoke all on function
  public.application_json(public.applications),
  public.program_eligibility_failures(text, text, date, jsonb, timestamptz),
  public.periods_overlap(timestamptz, timestamptz, timestamptz, timestamptz),
  public.find_schedule_conflict(uuid, uuid, text[]),
  public.record_application_event(uuid, text, text, uuid, text),
  public.schedule_notification(uuid, text, text, jsonb, timestamptz),
  public.schedule_confirm_reminders(public.applications, text, text),
  public.skip_confirm_reminders(uuid),
  public.schedule_open_reminders(uuid, public.programs),
  public.skip_open_reminders(uuid, uuid),
  public.renumber_waitlist(uuid),
  public.promote_waitlist_core(uuid, uuid),
  public.cancel_result_json(public.applications),
  public.cancel_application_core(public.applications, public.programs, text, uuid, text),
  public.confirm_application_core(public.applications, public.programs, uuid),
  public.validate_program(public.programs),
  public.check_selective_open_gap(public.programs),
  public.upsert_program(jsonb),
  public.pause_program(uuid, boolean),
  public.cancel_program(uuid, text),
  public.clone_program(uuid, jsonb),
  public.promote_waitlist(uuid),
  public.toggle_wishlist(uuid),
  public.apply_to_program(uuid),
  public.cancel_application(uuid),
  public.confirm_selection(uuid),
  public.choose_between(uuid, uuid),
  public.request_next_round_alert(uuid),
  public.expire_confirmations()
from public, anon, authenticated;

grant execute on function
  public.upsert_program(jsonb),
  public.pause_program(uuid, boolean),
  public.cancel_program(uuid, text),
  public.clone_program(uuid, jsonb),
  public.promote_waitlist(uuid),
  public.toggle_wishlist(uuid),
  public.apply_to_program(uuid),
  public.cancel_application(uuid),
  public.confirm_selection(uuid),
  public.choose_between(uuid, uuid),
  public.request_next_round_alert(uuid)
to authenticated, service_role;

grant execute on function public.expire_confirmations() to service_role;
