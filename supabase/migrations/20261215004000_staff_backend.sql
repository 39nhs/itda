-- E10·E13·E16·E26 상담사·관리자 백엔드 (DB 부분)
--
-- - 상담사(E10·E13): log_contact, open_slots / stop_slot_rule / extend_counselor_slots / close_slot,
--   counseling_booking_options, book_counseling, cancel_counseling, approve_counseling, mark_no_show,
--   save_counseling_note, save_counseling_summary, complete_task
-- - 취업(E16): report_employment, verify_employment, reject_employment, report_resignation
-- - 관리자(E26): approve_registration, upsert_counselor, upsert_department, list_departments, deactivate_user,
--   reassignment_queue, reassign_graduates, update_setting, upsert_job_posting,
--   invite_targets / record_invites_sent / invite_no_response (send_invites 서버 액션의 DB 쪽)
--
-- 규칙
-- - 오류는 raise exception의 메시지에 오류 코드만 넣는다 (20261214000400과 같음).
--   not_authenticated, forbidden, invalid_input, not_found, not_registered, invalid_state,
--   slot_taken, booking_closed, cancel_closed
-- - 모든 함수는 security definer + search_path '' 이고, 함수 안에서 역할을 다시 확인한다.
-- - 규칙 숫자는 settings에서 읽는다. 아래에서 새 키 4개를 더한다.
-- - 시각은 UTC로 저장하고, 반복 일정·날짜 계산은 한국 시간(Asia/Seoul) 기준이다.
-- - 알림 type은 docs/notification-types.md에 적는다. 실제 발송은 send_due_notifications(E17)가 한다.
-- - 위험도 재계산(recompute_risk, E5)은 아직 없을 수 있어 to_regprocedure로 있을 때만 부른다.

-- ═════════════ 스키마 추가 ═════════════

-- 추가(임의): 닫은 슬롯은 지우지 않고 표시만 한다. 반복 일정이 같은 시각을 다시 열지 않게 하려는 것
alter table public.counselor_slots add column if not exists closed_at timestamptz;

-- 추가(임의): 노쇼 규칙(30일 2회)에 걸린 예약은 상담사 승인이 필요하다. status는 booked로 두고 승인 여부만 따로 둔다
alter table public.counseling_sessions
  add column if not exists approval_required boolean not null default false,
  add column if not exists approved_by uuid references public.users (id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references public.users (id) on delete set null;

-- 추가(임의): 할 일이 어디서 생겼는지 (next_contact → 상담 id 또는 졸업생 id, employment_verify → 취업 id).
-- 같은 대상의 열린 할 일은 하나만 둔다 (같은 요청을 두 번 보내도 할 일이 하나)
alter table public.counselor_tasks add column if not exists target_id uuid;
create unique index if not exists counselor_tasks_open_target_uniq
  on public.counselor_tasks (kind, target_id)
  where done_at is null and target_id is not null;

-- 추가(임의): 취업 소식 반려와 "이전 상태로 되돌리기"
alter table public.employments
  add column if not exists rejected_at timestamptz,
  add column if not exists rejected_by uuid references public.users (id) on delete set null,
  add column if not exists reject_reason text check (char_length(reject_reason) <= 200),
  add column if not exists prev_status text check (
    prev_status in ('invited', 'active', 'resting', 'interviewing', 'lost_contact', 'pending_employment', 'employed', 'closed')
  );

-- 추가(임의): 상담 슬롯 반복 일정. open_slots가 저장하고, extend_counselor_slots(매일)가 2주 창을 앞으로 민다
create table public.counselor_slot_rules (
  id uuid primary key default gen_random_uuid(),
  counselor_id uuid not null references public.users (id) on delete cascade,
  -- {"weekdays": [2, 4], "start": "14:00", "end": "17:00", "channel": "phone"|null, "until": "2027-02-28"|null}
  rule jsonb not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index counselor_slot_rules_active_idx on public.counselor_slot_rules (counselor_id) where active;

alter table public.counselor_slot_rules enable row level security;
revoke all on table public.counselor_slot_rules from anon, authenticated;
grant select on public.counselor_slot_rules to authenticated;
-- TODO(결정 필요: 권한 매트릭스 빈칸) 상담 슬롯과 같게 상담사 본인 것만 읽는다. 쓰기는 open_slots / stop_slot_rule
create policy counselor_slot_rules_select_own on public.counselor_slot_rules
  for select to authenticated
  using (counselor_id = (select auth.uid()));

-- ═════════════ 규칙 설정값 추가 ═════════════

insert into public.settings (key, value, description) values
  ('counseling.slot_minutes', '30'::jsonb, '상담 슬롯 길이(분)'),
  ('counseling.no_show_rule', '"approval"'::jsonb,
   '상담 노쇼 규칙. "approval" = 상담 예약 상세(기간 안 노쇼가 한도 이상이면 다음 예약은 상담사 승인), "none" = 예외 상황 표(기록만, 제한 없음). TODO(결정 필요)'),
  ('counseling.alternative_slots', '3'::jsonb, '상담사가 예약을 취소할 때 안내하는 대체 슬롯 수'),
  ('counseling.reminders', '{"day_before_at": "18:00", "before_minutes": 60}'::jsonb,
   '상담 리마인드 시각: 전날 몇 시(한국 시간), 시작 몇 분 전')
on conflict (key) do nothing;

-- ═════════════ 내부 도우미 (클라이언트에 열지 않음) ═════════════

create function public.staff_setting_int(p_key text, p_default int)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select (s.value #>> '{}')::int from public.settings s where s.key = p_key and jsonb_typeof(s.value) = 'number'),
    p_default
  )
$$;

-- 위험도 재계산 (E5의 recompute_risk가 있을 때만). 실패해도 부른 쪽 작업은 계속한다 (매일 03:00에 다시 계산됨)
create function public.try_recompute_risk(p_graduate_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if to_regprocedure('public.recompute_risk(uuid)') is null then
    return false;
  end if;
  begin
    execute 'select public.recompute_risk($1)' using p_graduate_id;
  exception when others then
    raise warning 'recompute_risk failed: %', sqlerrm;
    return false;
  end;
  return true;
end;
$$;

-- 노쇼 규칙: 기간 안 노쇼가 한도 이상이면 다음 예약은 상담사 승인 필요 (settings 스위치가 "none"이면 항상 false)
create function public.counseling_needs_approval(p_graduate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.get_setting('counseling.no_show_rule') #>> '{}', 'approval') = 'approval'
    and (
      select count(*)
      from public.counseling_sessions s
      where s.graduate_id = p_graduate_id
        and s.status = 'no_show'
        and s.scheduled_at > now() - make_interval(days => public.staff_setting_int('counseling.no_show_window_days', 30))
    ) >= public.staff_setting_int('counseling.no_show_limit', 2)
$$;

-- 예약 가능한 빈 슬롯 (닫히지 않고, 예약 없고, 시작 n시간 전 마감을 넘기지 않은 것)
create function public.counseling_alternative_slots(p_counselor_id uuid, p_exclude_slot_id uuid, p_limit int)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object('slot_id', x.id, 'counselor_id', x.counselor_id, 'starts_at', x.starts_at, 'ends_at', x.ends_at, 'channel', x.channel)
      order by x.starts_at
    ),
    '[]'::jsonb
  )
  from (
    select s.*
    from public.counselor_slots s
    where s.counselor_id = p_counselor_id
      and s.id is distinct from p_exclude_slot_id
      and s.closed_at is null
      and s.booked_session_id is null
      and s.starts_at > now() + make_interval(hours => public.staff_setting_int('counseling.book_until_hours', 2))
    order by s.starts_at
    limit greatest(p_limit, 0)
  ) x
$$;

create function public.counseling_session_json(p_session_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'session_id', s.id,
    'status', case when s.status = 'booked' and s.approval_required and s.approved_at is null then 'pending_approval' else s.status end,
    'slot_id', (select x.id from public.counselor_slots x where x.booked_session_id = s.id),
    'counselor_id', s.counselor_id,
    'scheduled_at', s.scheduled_at,
    'channel', s.channel,
    'kind', s.kind,
    'approval_required', s.approval_required
  )
  from public.counseling_sessions s
  where s.id = p_session_id
$$;

-- 상담 리마인드 예약: 전날 18시(한국 시간), 시작 1시간 전. 이미 지난 시각은 건너뛴다
create function public.enqueue_counseling_reminders(p_session_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_s public.counseling_sessions%rowtype;
  v_conf jsonb := coalesce(public.get_setting('counseling.reminders'), '{}'::jsonb);
  v_day_before timestamptz;
  v_before timestamptz;
  v_payload jsonb;
begin
  select * into v_s from public.counseling_sessions where id = p_session_id;
  if not found or v_s.scheduled_at is null then
    return;
  end if;
  v_payload := jsonb_build_object('session_id', v_s.id, 'scheduled_at', v_s.scheduled_at, 'channel', v_s.channel);
  v_day_before := (((v_s.scheduled_at at time zone 'Asia/Seoul')::date - 1)
    + coalesce((v_conf ->> 'day_before_at')::time, time '18:00')) at time zone 'Asia/Seoul';
  v_before := v_s.scheduled_at - make_interval(mins => coalesce((v_conf ->> 'before_minutes')::int, 60));
  if v_day_before > now() then
    perform public.enqueue_notification(v_s.graduate_id, 'counseling_reminder_day_before', v_s.id::text, v_payload, v_day_before);
  end if;
  if v_before > now() then
    perform public.enqueue_notification(v_s.graduate_id, 'counseling_reminder_hour_before', v_s.id::text, v_payload, v_before);
  end if;
end;
$$;

create function public.skip_counseling_reminders(p_session_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.notifications
  set status = 'skipped'
  where target_id = p_session_id::text
    and type in ('counseling_reminder_day_before', 'counseling_reminder_hour_before')
    and status = 'pending'
$$;

-- 다음 연락일 → 상담사 할 일 (상담 하나에 열린 할 일 하나. 날짜가 바뀌면 고친다)
create function public.upsert_next_contact_task(p_counselor_id uuid, p_graduate_id uuid, p_session_id uuid, p_due date)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_due timestamptz := p_due::timestamp at time zone 'Asia/Seoul';
  v_id uuid;
begin
  update public.counselor_tasks
  set due_at = v_due, counselor_id = p_counselor_id
  where kind = 'next_contact' and target_id = p_session_id and done_at is null
  returning id into v_id;
  if v_id is null then
    insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at, target_id)
    values (p_counselor_id, p_graduate_id, 'next_contact', v_due, p_session_id)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- 상담 메모·요약 입력 검사: HTML 불가 (보안 기능 "메모에 HTML 불가")
create function public.staff_text_has_html(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_text ~ '<\s*/?\s*[A-Za-z!]', false)
$$;

-- ═════════════ 연락 기록 (E10) ═════════════

-- 담당 상담사만. result: reached(통화) no_answer(부재) replied(회신) referred(연계)
-- 같은 내용(채널·결과)을 1분 안에 다시 보내면 새로 만들지 않고 처음 기록을 돌려준다(멱등)
create function public.log_contact(p_graduate_id uuid, p_channel text, p_result text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_recomputed boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_assigned_counselor(p_graduate_id) then
    raise exception 'forbidden';
  end if;
  if p_channel is null or p_channel not in ('email', 'phone', 'sms', 'in_person', 'video', 'other')
     or p_result is null or p_result not in ('reached', 'no_answer', 'replied', 'referred') then
    raise exception 'invalid_input';
  end if;

  select c.id into v_id
  from public.contacts c
  where c.graduate_id = p_graduate_id and c.counselor_id = v_uid
    and c.channel = p_channel and c.result = p_result
    and c.created_at > now() - interval '1 minute'
  order by c.created_at desc
  limit 1;
  if v_id is not null then
    return jsonb_build_object('contact_id', v_id, 'duplicate', true, 'risk_recomputed', false);
  end if;

  insert into public.contacts (graduate_id, counselor_id, channel, result)
  values (p_graduate_id, v_uid, p_channel, p_result)
  returning id into v_id;

  v_recomputed := public.try_recompute_risk(p_graduate_id);
  perform public.log_event('counselor_contacted', p_graduate_id, jsonb_build_object('result', p_result, 'channel', p_channel));

  return jsonb_build_object('contact_id', v_id, 'duplicate', false, 'risk_recomputed', v_recomputed);
end;
$$;

-- ═════════════ 상담 슬롯 (E13) ═════════════

-- 반복 일정 검사·정리. weekdays는 ISO 요일(1=월 … 7=일), start·end는 한국 시간 'HH:MM'
create function public.normalize_slot_rule(p_rule jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_days int[];
  v_start time;
  v_end time;
  v_until date;
  v_channel text;
begin
  if p_rule is null or jsonb_typeof(p_rule) <> 'object' or jsonb_typeof(p_rule -> 'weekdays') is distinct from 'array' then
    raise exception 'invalid_input' using detail = 'rule';
  end if;
  begin
    select array_agg(distinct (e #>> '{}')::int) into v_days from jsonb_array_elements(p_rule -> 'weekdays') e;
    v_start := (p_rule ->> 'start')::time;
    v_end := (p_rule ->> 'end')::time;
    v_until := (p_rule ->> 'until')::date;
  exception when others then
    raise exception 'invalid_input' using detail = 'rule';
  end;
  v_channel := nullif(p_rule ->> 'channel', '');
  if v_days is null or not (v_days <@ array[1, 2, 3, 4, 5, 6, 7])
     or v_start is null or v_end is null or v_start >= v_end
     or (v_channel is not null and v_channel not in ('in_person', 'phone', 'video')) then
    raise exception 'invalid_input' using detail = 'rule';
  end if;
  select array_agg(d order by d) into v_days from unnest(v_days) d;
  return jsonb_build_object(
    'weekdays', to_jsonb(v_days),
    'start', to_char(v_start, 'HH24:MI'),
    'end', to_char(v_end, 'HH24:MI'),
    'channel', v_channel,
    'until', v_until
  );
end;
$$;

-- 반복 일정으로 지금부터 open_weeks 주 앞까지 슬롯을 만든다. 이미 있거나 겹치는 슬롯(닫은 슬롯 포함)은 건너뛴다
create function public.generate_counselor_slots(p_counselor_id uuid, p_rule jsonb)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_minutes int := public.staff_setting_int('counseling.slot_minutes', 30);
  v_step interval;
  v_until timestamptz := now() + make_interval(days => 7 * public.staff_setting_int('counseling.open_weeks', 2));
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_count int;
begin
  if v_minutes <= 0 then
    raise exception 'invalid_input' using detail = 'counseling.slot_minutes';
  end if;
  v_step := make_interval(mins => v_minutes);
  if (p_rule ->> 'until') is not null then
    v_until := least(v_until, ((p_rule ->> 'until')::date + 1)::timestamp at time zone 'Asia/Seoul');
  end if;

  with candidates as (
    select (s at time zone 'Asia/Seoul') as starts_at
    from generate_series(v_today::timestamp, (v_until at time zone 'Asia/Seoul')::date::timestamp, interval '1 day') d
    cross join lateral generate_series(
      d + (p_rule ->> 'start')::time,
      d + (p_rule ->> 'end')::time - v_step,
      v_step
    ) s
    where extract(isodow from d)::int in (select jsonb_array_elements_text(p_rule -> 'weekdays')::int)
  ),
  ins as (
    insert into public.counselor_slots (counselor_id, starts_at, ends_at, channel)
    select p_counselor_id, c.starts_at, c.starts_at + v_step, p_rule ->> 'channel'
    from candidates c
    where c.starts_at > now()
      and c.starts_at <= v_until
      and not exists (
        select 1 from public.counselor_slots x
        where x.counselor_id = p_counselor_id
          and x.starts_at < c.starts_at + v_step
          and x.ends_at > c.starts_at
      )
    on conflict (counselor_id, starts_at) do nothing
    returning 1
  )
  select count(*) into v_count from ins;
  return v_count;
end;
$$;

-- open_slots(rule): 상담사 본인이 반복 일정을 등록하고 2주 앞까지 슬롯을 연다. 같은 일정을 다시 보내면 규칙을 새로 만들지 않는다
-- 반환: {"rule_id", "created": 새로 연 슬롯 수, "open_until"}
create function public.open_slots(p_rule jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_rule jsonb;
  v_rule_id uuid;
  v_created int;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_counselor() then
    raise exception 'forbidden';
  end if;
  v_rule := public.normalize_slot_rule(p_rule);

  select r.id into v_rule_id
  from public.counselor_slot_rules r
  where r.counselor_id = v_uid and r.active and r.rule = v_rule
  limit 1;
  if v_rule_id is null then
    insert into public.counselor_slot_rules (counselor_id, rule) values (v_uid, v_rule) returning id into v_rule_id;
  end if;

  v_created := public.generate_counselor_slots(v_uid, v_rule);
  return jsonb_build_object(
    'rule_id', v_rule_id,
    'created', v_created,
    'open_until', now() + make_interval(days => 7 * public.staff_setting_int('counseling.open_weeks', 2))
  );
end;
$$;

-- 반복 일정 멈추기 (이미 열린 슬롯은 남는다. 하나씩 close_slot으로 닫는다)
create function public.stop_slot_rule(p_rule_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rule public.counselor_slot_rules%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_rule from public.counselor_slot_rules where id = p_rule_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_rule.counselor_id <> auth.uid() or not public.is_counselor() then
    raise exception 'forbidden';
  end if;
  update public.counselor_slot_rules set active = false where id = p_rule_id;
  return jsonb_build_object('rule_id', p_rule_id, 'active', false);
end;
$$;

-- 매일 도는 작업용 (service_role): 켜진 반복 일정마다 2주 창을 앞으로 민다. 끝난 일정은 끈다.
-- 예약 작업 등록(pg_cron)은 E17 작업 실행기에서 한다.
create function public.extend_counselor_slots()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rule record;
  v_rules int := 0;
  v_created int := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  update public.counselor_slot_rules
  set active = false
  where active and (rule ->> 'until') is not null and (rule ->> 'until')::date < (now() at time zone 'Asia/Seoul')::date;

  for v_rule in
    select r.counselor_id, r.rule
    from public.counselor_slot_rules r
    join public.users u on u.id = r.counselor_id
    where r.active and u.is_active and u.role = 'counselor'
  loop
    v_rules := v_rules + 1;
    v_created := v_created + public.generate_counselor_slots(v_rule.counselor_id, v_rule.rule);
  end loop;
  return jsonb_build_object('rules', v_rules, 'created', v_created);
end;
$$;

-- close_slot(slot_id): 슬롯 주인(상담사) 또는 관리자. 예약이 있으면 예약을 취소하고 졸업생에게 사과 알림과
-- 대체 슬롯(기본 3개)을 보낸다. 이미 닫은 슬롯이면 그대로 돌려준다.
-- 반환: {"slot_id", "closed_at", "cancelled_session_id", "alternatives": [{slot_id, counselor_id, starts_at, ends_at, channel}]}
create function public.close_slot(p_slot_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_slot public.counselor_slots%rowtype;
  v_s public.counseling_sessions%rowtype;
  v_alts jsonb := '[]'::jsonb;
  v_cancelled uuid;
  v_closed_at timestamptz := now();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_slot from public.counselor_slots where id = p_slot_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not ((v_slot.counselor_id = v_uid and public.is_counselor()) or public.is_admin()) then
    raise exception 'forbidden';
  end if;
  if v_slot.closed_at is not null then
    return jsonb_build_object('slot_id', p_slot_id, 'closed_at', v_slot.closed_at, 'cancelled_session_id', null, 'alternatives', '[]'::jsonb);
  end if;
  if v_slot.starts_at <= now() then
    raise exception 'invalid_state' using detail = 'slot_started';
  end if;

  if v_slot.booked_session_id is not null then
    select * into v_s from public.counseling_sessions where id = v_slot.booked_session_id for update;
    if found and v_s.status = 'booked' then
      update public.counseling_sessions
      set status = 'cancelled', cancelled_at = now(), cancelled_by = v_uid
      where id = v_s.id;
      perform public.skip_counseling_reminders(v_s.id);
      v_alts := public.counseling_alternative_slots(
        v_slot.counselor_id, v_slot.id, public.staff_setting_int('counseling.alternative_slots', 3)
      );
      perform public.enqueue_notification(
        v_s.graduate_id, 'counseling_cancelled_by_counselor', v_s.id::text,
        jsonb_build_object('session_id', v_s.id, 'scheduled_at', v_s.scheduled_at, 'channel', v_s.channel, 'alternatives', v_alts)
      );
      v_cancelled := v_s.id;
    end if;
  end if;

  update public.counselor_slots set closed_at = v_closed_at, booked_session_id = null where id = p_slot_id;
  return jsonb_build_object('slot_id', p_slot_id, 'closed_at', v_closed_at, 'cancelled_session_id', v_cancelled, 'alternatives', v_alts);
end;
$$;

-- ═════════════ 상담 예약 (E13, 졸업생) ═════════════

-- 예약 화면용. 담당 상담사가 있으면 그 상담사 슬롯만, 없으면 전체 상담사 슬롯.
-- 위험도 긴급이면 슬롯 대신 mode = 'contact_today' ("오늘 연락드릴게요"). 위험도라는 말은 돌려주지 않는다.
-- 반환: {"mode": "slots"|"contact_today", "counselor_id", "approval_required", "slots": [{slot_id, counselor_id, counselor_name, starts_at, ends_at, channel}]}
create function public.counseling_booking_options()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_grad public.graduates%rowtype;
  v_slots jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  select * into v_grad from public.graduates where user_id = v_uid;
  if not found then
    raise exception 'not_registered';
  end if;
  if exists (select 1 from public.risk_scores r where r.graduate_id = v_uid and r.level = 'urgent') then
    return jsonb_build_object('mode', 'contact_today', 'counselor_id', v_grad.counselor_id, 'approval_required', false, 'slots', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object('slot_id', s.id, 'counselor_id', s.counselor_id, 'counselor_name', u.name,
                       'starts_at', s.starts_at, 'ends_at', s.ends_at, 'channel', s.channel)
    order by s.starts_at, u.name
  ), '[]'::jsonb)
  into v_slots
  from public.counselor_slots s
  join public.users u on u.id = s.counselor_id and u.is_active and u.role = 'counselor'
  where s.closed_at is null
    and s.booked_session_id is null
    and s.starts_at > now() + make_interval(hours => public.staff_setting_int('counseling.book_until_hours', 2))
    and (v_grad.counselor_id is null or s.counselor_id = v_grad.counselor_id);

  return jsonb_build_object(
    'mode', 'slots',
    'counselor_id', v_grad.counselor_id,
    'approval_required', public.counseling_needs_approval(v_uid),
    'slots', v_slots
  );
end;
$$;

-- book_counseling(slot_id, channel, question, kind): 슬롯 행을 잠그고 한 슬롯에 한 명만 예약한다.
-- - 시작 n시간(기본 2) 전까지만 (booking_closed)
-- - 다른 사람이 예약한 슬롯, 닫힌 슬롯: slot_taken. 같은 사람이 다시 보내면 처음 예약을 돌려준다(멱등)
-- - 담당 상담사가 있으면 그 상담사 슬롯만 (forbidden). 담당이 없으면 예약한 상담사가 담당이 된다(임의)
-- - 노쇼 규칙에 걸리면 예약은 잡되 status = 'pending_approval' (상담사가 approve_counseling)
-- - 위험도 긴급이면 예약하지 않고 status = 'contact_today', 상담사 할 일과 알림을 만든다
-- 반환: {"session_id", "status": "booked"|"pending_approval"|"contact_today", "slot_id", "counselor_id",
--        "scheduled_at", "channel", "kind", "approval_required"}
create function public.book_counseling(p_slot_id uuid, p_channel text default null, p_question text default null, p_kind text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_grad public.graduates%rowtype;
  v_slot public.counselor_slots%rowtype;
  v_existing public.counseling_sessions%rowtype;
  v_question text := nullif(btrim(coalesce(p_question, '')), '');
  v_channel text;
  v_counselor uuid;
  v_session uuid;
  v_approval boolean;
  v_payload jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  select * into v_grad from public.graduates where user_id = v_uid;
  if not found then
    raise exception 'not_registered';
  end if;
  if (p_kind is not null and p_kind not in ('career', 'documents', 'mock_interview', 'wellbeing'))
     or (p_channel is not null and p_channel not in ('in_person', 'phone', 'video'))
     or char_length(v_question) > 200 or public.staff_text_has_html(v_question) then
    raise exception 'invalid_input';
  end if;

  -- 위험도 긴급: 일반 슬롯 대신 상담사가 오늘 직접 연락
  if exists (select 1 from public.risk_scores r where r.graduate_id = v_uid and r.level = 'urgent') then
    v_counselor := coalesce(v_grad.counselor_id, (select s.counselor_id from public.counselor_slots s where s.id = p_slot_id));
    if v_counselor is not null then
      insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at, target_id)
      values (v_counselor, v_uid, 'next_contact', now(), v_uid)
      on conflict (kind, target_id) where done_at is null and target_id is not null do nothing;
      perform public.enqueue_notification(
        v_counselor, 'counseling_contact_requested',
        v_uid::text || ':' || ((now() at time zone 'Asia/Seoul')::date)::text,
        jsonb_build_object('graduate_id', v_uid, 'question', v_question)
      );
    end if;
    return jsonb_build_object('session_id', null, 'status', 'contact_today', 'slot_id', null, 'counselor_id', v_counselor,
                              'scheduled_at', null, 'channel', null, 'kind', p_kind, 'approval_required', false);
  end if;

  select * into v_slot from public.counselor_slots where id = p_slot_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_slot.booked_session_id is not null then
    select * into v_existing from public.counseling_sessions where id = v_slot.booked_session_id;
    if found and v_existing.graduate_id = v_uid and v_existing.status = 'booked' then
      return public.counseling_session_json(v_existing.id);
    end if;
    raise exception 'slot_taken';
  end if;
  if v_slot.closed_at is not null
     or not exists (select 1 from public.users u where u.id = v_slot.counselor_id and u.is_active and u.role = 'counselor') then
    raise exception 'slot_taken';
  end if;
  if v_slot.starts_at - make_interval(hours => public.staff_setting_int('counseling.book_until_hours', 2)) < now() then
    raise exception 'booking_closed';
  end if;
  if v_grad.counselor_id is not null and v_grad.counselor_id <> v_slot.counselor_id then
    raise exception 'forbidden' using detail = 'not_my_counselor';
  end if;
  if v_slot.channel is not null and p_channel is not null and p_channel <> v_slot.channel then
    raise exception 'invalid_input' using detail = 'channel';
  end if;
  v_channel := coalesce(v_slot.channel, p_channel);
  if v_channel is null then
    raise exception 'invalid_input' using detail = 'channel';
  end if;

  v_approval := public.counseling_needs_approval(v_uid);
  if v_grad.counselor_id is null then
    update public.graduates set counselor_id = v_slot.counselor_id where user_id = v_uid;
  end if;

  insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, channel, kind, status, question, approval_required)
  values (v_uid, v_slot.counselor_id, v_slot.starts_at, v_channel, p_kind, 'booked', v_question, v_approval)
  returning id into v_session;
  update public.counselor_slots set booked_session_id = v_session where id = p_slot_id;

  v_payload := jsonb_build_object('session_id', v_session, 'scheduled_at', v_slot.starts_at, 'channel', v_channel,
                                  'kind', p_kind, 'approval_required', v_approval);
  perform public.enqueue_notification(v_uid, 'counseling_booked', v_session::text, v_payload);
  if v_approval then
    perform public.enqueue_notification(v_slot.counselor_id, 'counseling_approval_requested', v_session::text,
                                        v_payload || jsonb_build_object('graduate_id', v_uid));
  else
    perform public.enqueue_notification(v_slot.counselor_id, 'counseling_booked_staff', v_session::text,
                                        v_payload || jsonb_build_object('graduate_id', v_uid));
    perform public.enqueue_counseling_reminders(v_session);
  end if;
  perform public.log_event('counsel_booked', v_uid,
                           jsonb_build_object('kind', p_kind, 'channel', v_channel, 'approval_required', v_approval));

  return public.counseling_session_json(v_session);
end;
$$;

-- cancel_counseling(session_id): 졸업생 본인. 시작 n시간(기본 3) 전 이후면 늦은 취소(late_cancelled), 시작 뒤에는 cancel_closed.
-- 반환: {"session_id", "status": "cancelled"|"late_cancelled", "late"}
create function public.cancel_counseling(p_session_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.counseling_sessions%rowtype;
  v_late boolean;
  v_status text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_s from public.counseling_sessions where id = p_session_id for update;
  if not found or v_s.graduate_id <> v_uid then
    raise exception 'not_found';
  end if;
  if v_s.status in ('cancelled', 'late_cancelled') then
    return jsonb_build_object('session_id', v_s.id, 'status', v_s.status, 'late', v_s.status = 'late_cancelled');
  end if;
  if v_s.status <> 'booked' then
    raise exception 'invalid_state';
  end if;
  if v_s.scheduled_at <= now() then
    raise exception 'cancel_closed';
  end if;

  v_late := now() > v_s.scheduled_at - make_interval(hours => public.staff_setting_int('counseling.free_cancel_hours', 3));
  v_status := case when v_late then 'late_cancelled' else 'cancelled' end;
  update public.counseling_sessions
  set status = v_status, cancelled_at = now(), cancelled_by = v_uid
  where id = v_s.id;
  update public.counselor_slots set booked_session_id = null where booked_session_id = v_s.id;
  perform public.skip_counseling_reminders(v_s.id);

  perform public.enqueue_notification(v_uid, 'counseling_cancelled', v_s.id::text,
    jsonb_build_object('session_id', v_s.id, 'scheduled_at', v_s.scheduled_at, 'late', v_late));
  if v_s.counselor_id is not null then
    perform public.enqueue_notification(v_s.counselor_id, 'counseling_cancelled_staff', v_s.id::text,
      jsonb_build_object('session_id', v_s.id, 'graduate_id', v_uid, 'scheduled_at', v_s.scheduled_at, 'late', v_late));
  end if;

  return jsonb_build_object('session_id', v_s.id, 'status', v_status, 'late', v_late);
end;
$$;

-- approve_counseling(session_id, approve): 노쇼 규칙으로 승인이 필요한 예약을 담당(또는 예약된) 상담사가 승인·거절.
-- 반환: counseling_session_json 모양
create function public.approve_counseling(p_session_id uuid, p_approve boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.counseling_sessions%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_approve is null then
    raise exception 'invalid_input';
  end if;
  select * into v_s from public.counseling_sessions where id = p_session_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not (public.is_assigned_counselor(v_s.graduate_id) or (v_s.counselor_id = v_uid and public.is_counselor())) then
    raise exception 'forbidden';
  end if;
  -- 이미 처리됨(멱등)
  if not v_s.approval_required or v_s.approved_at is not null or v_s.status <> 'booked' then
    if p_approve and v_s.status <> 'booked' then
      raise exception 'invalid_state';
    end if;
    return public.counseling_session_json(v_s.id);
  end if;

  if p_approve then
    update public.counseling_sessions set approved_at = now(), approved_by = v_uid where id = v_s.id;
    perform public.enqueue_counseling_reminders(v_s.id);
    perform public.enqueue_notification(v_s.graduate_id, 'counseling_approved', v_s.id::text,
      jsonb_build_object('session_id', v_s.id, 'scheduled_at', v_s.scheduled_at, 'channel', v_s.channel));
  else
    update public.counseling_sessions
    set status = 'cancelled', cancelled_at = now(), cancelled_by = v_uid
    where id = v_s.id;
    update public.counselor_slots set booked_session_id = null where booked_session_id = v_s.id;
    perform public.enqueue_notification(v_s.graduate_id, 'counseling_rejected', v_s.id::text,
      jsonb_build_object('session_id', v_s.id, 'scheduled_at', v_s.scheduled_at));
  end if;
  return public.counseling_session_json(v_s.id);
end;
$$;

-- mark_no_show(session_id): 시작 시각이 지난 예약만. 담당(또는 예약된) 상담사.
-- 반환: {"session_id", "status": "no_show", "no_show_count": 기간 안 노쇼 수, "next_booking_requires_approval"}
create function public.mark_no_show(p_session_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.counseling_sessions%rowtype;
  v_count int;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_s from public.counseling_sessions where id = p_session_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not (public.is_assigned_counselor(v_s.graduate_id) or (v_s.counselor_id = v_uid and public.is_counselor())) then
    raise exception 'forbidden';
  end if;
  if v_s.status <> 'no_show' then
    if v_s.status <> 'booked' then
      raise exception 'invalid_state';
    end if;
    if v_s.scheduled_at is null or v_s.scheduled_at > now() then
      raise exception 'invalid_state' using detail = 'not_started';
    end if;
    update public.counseling_sessions set status = 'no_show' where id = v_s.id;
    perform public.try_recompute_risk(v_s.graduate_id);
  end if;

  select count(*) into v_count
  from public.counseling_sessions s
  where s.graduate_id = v_s.graduate_id
    and s.status = 'no_show'
    and s.scheduled_at > now() - make_interval(days => public.staff_setting_int('counseling.no_show_window_days', 30));

  return jsonb_build_object(
    'session_id', v_s.id,
    'status', 'no_show',
    'no_show_count', v_count,
    'next_booking_requires_approval', public.counseling_needs_approval(v_s.graduate_id)
  );
end;
$$;

-- ═════════════ 상담 기록 (E13·E14 저장) ═════════════

-- save_counseling_note(session_id, note, next_due): 담당 상담사만. 시작 시각이 지난 예약이면 완료로 바꾼다.
-- 다음 연락일을 주면 그날 상담사 할 일(next_contact)을 만든다(이미 있으면 날짜만 고침).
-- 반환: {"session_id", "status", "next_due", "task_id"}
create function public.save_counseling_note(p_session_id uuid, p_note text, p_next_due date default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.counseling_sessions%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
  v_task uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_s from public.counseling_sessions where id = p_session_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not public.is_assigned_counselor(v_s.graduate_id) then
    raise exception 'forbidden';
  end if;
  if v_note = '' or char_length(v_note) > 5000 or public.staff_text_has_html(v_note)
     or (p_next_due is not null and p_next_due < (now() at time zone 'Asia/Seoul')::date) then
    raise exception 'invalid_input';
  end if;

  update public.counseling_sessions
  set note = v_note,
      next_due = coalesce(p_next_due, next_due),
      status = case when status = 'booked' and scheduled_at is not null and scheduled_at <= now() then 'completed' else status end
  where id = v_s.id
  returning * into v_s;

  if p_next_due is not null then
    v_task := public.upsert_next_contact_task(v_uid, v_s.graduate_id, v_s.id, p_next_due);
  end if;
  return jsonb_build_object('session_id', v_s.id, 'status', v_s.status, 'next_due', v_s.next_due, 'task_id', v_task);
end;
$$;

-- save_counseling_summary(session_id, summary, next_action, next_due): 상담사가 확인·수정한 AI 요약을 저장한다.
-- AI 호출(summarize_note)은 서버 액션이 하고, 여기서는 저장만 한다.
-- summary: {"summary": [문장 1~3개], "next_actions": [0~3개], "follow_up_days": 숫자(선택)} (lib/ai NoteSummary 모양)
-- 저장 값에는 confirmed_by, confirmed_at을 더한다. next_action을 비우면 next_actions를 줄바꿈으로 이어 저장한다.
-- 반환: {"session_id", "ai_summary", "next_action", "next_due", "task_id"}
create function public.save_counseling_summary(
  p_session_id uuid,
  p_summary jsonb,
  p_next_action text default null,
  p_next_due date default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.counseling_sessions%rowtype;
  v_next_action text := nullif(btrim(coalesce(p_next_action, '')), '');
  v_task uuid;
  v_bad boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_s from public.counseling_sessions where id = p_session_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not public.is_assigned_counselor(v_s.graduate_id) then
    raise exception 'forbidden';
  end if;

  if p_summary is null or jsonb_typeof(p_summary) <> 'object'
     or jsonb_typeof(p_summary -> 'summary') is distinct from 'array'
     or jsonb_array_length(p_summary -> 'summary') not between 1 and 3
     or (p_summary ? 'next_actions' and (jsonb_typeof(p_summary -> 'next_actions') <> 'array'
                                         or jsonb_array_length(p_summary -> 'next_actions') > 3))
     or (p_summary ? 'follow_up_days' and jsonb_typeof(p_summary -> 'follow_up_days') not in ('number', 'null')) then
    raise exception 'invalid_input';
  end if;
  select exists (
    select 1
    from jsonb_array_elements(p_summary -> 'summary' || coalesce(p_summary -> 'next_actions', '[]'::jsonb)) e
    where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') > 300 or public.staff_text_has_html(e #>> '{}')
  ) into v_bad;
  if v_bad or char_length(v_next_action) > 500 or public.staff_text_has_html(v_next_action)
     or (p_next_due is not null and p_next_due < (now() at time zone 'Asia/Seoul')::date) then
    raise exception 'invalid_input';
  end if;

  if v_next_action is null and jsonb_array_length(coalesce(p_summary -> 'next_actions', '[]'::jsonb)) > 0 then
    select string_agg(e, E'\n') into v_next_action from jsonb_array_elements_text(p_summary -> 'next_actions') e;
  end if;

  update public.counseling_sessions
  set ai_summary = p_summary || jsonb_build_object('confirmed_by', v_uid, 'confirmed_at', now()),
      next_action = coalesce(v_next_action, next_action),
      next_due = coalesce(p_next_due, next_due)
  where id = v_s.id
  returning * into v_s;

  if p_next_due is not null then
    v_task := public.upsert_next_contact_task(v_uid, v_s.graduate_id, v_s.id, p_next_due);
  end if;
  return jsonb_build_object('session_id', v_s.id, 'ai_summary', v_s.ai_summary, 'next_action', v_s.next_action,
                            'next_due', v_s.next_due, 'task_id', v_task);
end;
$$;

-- complete_task(task_id): 상담사 본인 할 일만. 두 번 불러도 처음 완료 시각을 돌려준다.
-- 반환: {"task_id", "kind", "done_at"}
create function public.complete_task(p_task_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_t public.counselor_tasks%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_t from public.counselor_tasks where id = p_task_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_t.counselor_id <> auth.uid() or not public.is_counselor() then
    raise exception 'forbidden';
  end if;
  update public.counselor_tasks set done_at = coalesce(done_at, now()) where id = p_task_id returning * into v_t;
  return jsonb_build_object('task_id', v_t.id, 'kind', v_t.kind, 'done_at', v_t.done_at);
end;
$$;

-- ═════════════ 취업 등록·확인 (E16) ═════════════

-- report_employment(company, job_title, start_date, file_path): 졸업생 본인. 상태를 취업 확인 대기로 바꾸고
-- 담당 상담사 할 일(employment_verify)과 알림(employment_reported)을 만든다.
-- file_path: Storage 경로(선택). 첫 폴더가 본인 uid여야 한다 (예: '<uid>/proof.pdf')
-- 같은 회사·시작일의 확인 대기 건이 있으면 그 건을 돌려준다(멱등).
-- 반환: {"employment_id", "status": "pending_employment", "counselor_notified"}
create function public.report_employment(p_company text, p_job_title text, p_start_date date, p_file_path text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_grad public.graduates%rowtype;
  v_company text := btrim(coalesce(p_company, ''));
  v_title text := nullif(btrim(coalesce(p_job_title, '')), '');
  v_path text := nullif(btrim(coalesce(p_file_path, '')), '');
  v_id uuid;
  v_prev text;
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
  if v_company = '' or char_length(v_company) > 100 or char_length(v_title) > 100 or p_start_date is null
     or public.staff_text_has_html(v_company) or public.staff_text_has_html(v_title) then
    raise exception 'invalid_input';
  end if;
  if v_path is not null and (position('..' in v_path) > 0 or split_part(v_path, '/', 1) <> v_uid::text or v_path !~ '/.') then
    raise exception 'invalid_input' using detail = 'file_path';
  end if;

  select e.id into v_id
  from public.employments e
  where e.graduate_id = v_uid and e.verified_at is null and e.rejected_at is null
    and e.company = v_company and e.start_date = p_start_date
  limit 1;
  if v_id is not null then
    return jsonb_build_object('employment_id', v_id, 'status', 'pending_employment', 'counselor_notified', v_grad.counselor_id is not null);
  end if;

  if v_grad.status = 'pending_employment' then
    select e.prev_status into v_prev
    from public.employments e
    where e.graduate_id = v_uid and e.verified_at is null and e.rejected_at is null
    order by e.created_at desc
    limit 1;
  else
    v_prev := v_grad.status;
  end if;

  insert into public.employments (graduate_id, company, job_title, start_date, proof_file_url, prev_status)
  values (v_uid, v_company, v_title, p_start_date, v_path, coalesce(v_prev, 'active'))
  returning id into v_id;
  update public.graduates set status = 'pending_employment' where user_id = v_uid and status <> 'pending_employment';

  if v_grad.counselor_id is not null then
    insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at, target_id)
    values (v_grad.counselor_id, v_uid, 'employment_verify', now(), v_id)
    on conflict (kind, target_id) where done_at is null and target_id is not null do nothing;
    perform public.enqueue_notification(v_grad.counselor_id, 'employment_reported', v_id::text,
      jsonb_build_object('employment_id', v_id, 'graduate_id', v_uid, 'has_proof', v_path is not null));
  end if;

  return jsonb_build_object('employment_id', v_id, 'status', 'pending_employment', 'counselor_notified', v_grad.counselor_id is not null);
end;
$$;

-- verify_employment(employment_id): 담당 상담사만. 상태를 취업으로, 이벤트 employment_confirmed(미취업 기간 개월).
-- 반환: {"employment_id", "status": "employed", "verified_at", "unemployed_months", "has_proof"}
create function public.verify_employment(p_employment_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_e public.employments%rowtype;
  v_grad_date date;
  v_months int;
  v_age interval;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_e from public.employments where id = p_employment_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not public.is_assigned_counselor(v_e.graduate_id) then
    raise exception 'forbidden';
  end if;

  select g.grad_date into v_grad_date from public.graduates g where g.user_id = v_e.graduate_id;
  if v_grad_date is not null and v_e.start_date is not null then
    v_age := age(v_e.start_date, v_grad_date);
    v_months := greatest(0, (extract(year from v_age) * 12 + extract(month from v_age))::int);
  end if;

  if v_e.verified_at is null then
    if v_e.rejected_at is not null or v_e.end_date is not null then
      raise exception 'invalid_state';
    end if;
    update public.employments set verified_by = v_uid, verified_at = now() where id = v_e.id returning * into v_e;
    update public.graduates set status = 'employed' where user_id = v_e.graduate_id;
    update public.counselor_tasks set done_at = now()
    where kind = 'employment_verify' and target_id = v_e.id and done_at is null;
    perform public.try_recompute_risk(v_e.graduate_id);
    perform public.log_event('employment_confirmed', v_e.graduate_id,
      jsonb_build_object('unemployed_months', v_months, 'has_proof', v_e.proof_file_url is not null));
  end if;

  return jsonb_build_object('employment_id', v_e.id, 'status', 'employed', 'verified_at', v_e.verified_at,
                            'unemployed_months', v_months, 'has_proof', v_e.proof_file_url is not null);
end;
$$;

-- reject_employment(employment_id, reason): 담당 상담사만. 사유 필수. 다른 확인 대기 건이 없으면 상태를 이전 상태로.
-- 반환: {"employment_id", "rejected_at", "status": 졸업생의 지금 상태}
create function public.reject_employment(p_employment_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_e public.employments%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_status text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_e from public.employments where id = p_employment_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not public.is_assigned_counselor(v_e.graduate_id) then
    raise exception 'forbidden';
  end if;
  if v_e.rejected_at is null then
    if v_reason = '' or char_length(v_reason) > 200 or public.staff_text_has_html(v_reason) then
      raise exception 'invalid_input';
    end if;
    if v_e.verified_at is not null then
      raise exception 'invalid_state';
    end if;
    update public.employments
    set rejected_at = now(), rejected_by = v_uid, reject_reason = v_reason
    where id = v_e.id
    returning * into v_e;
    if not exists (
      select 1 from public.employments e
      where e.graduate_id = v_e.graduate_id and e.verified_at is null and e.rejected_at is null
    ) then
      update public.graduates
      set status = coalesce(v_e.prev_status, 'active')
      where user_id = v_e.graduate_id and status = 'pending_employment';
    end if;
    update public.counselor_tasks set done_at = now()
    where kind = 'employment_verify' and target_id = v_e.id and done_at is null;
    perform public.enqueue_notification(v_e.graduate_id, 'employment_rejected', v_e.id::text,
      jsonb_build_object('employment_id', v_e.id, 'reason', v_e.reject_reason));
  end if;

  select g.status into v_status from public.graduates g where g.user_id = v_e.graduate_id;
  return jsonb_build_object('employment_id', v_e.id, 'rejected_at', v_e.rejected_at, 'status', v_status);
end;
$$;

-- report_resignation(employment_id, end_date, reason): 졸업생 본인, 확인된 취업만. 상태를 활동 중으로 되돌리고
-- (다니는 다른 확인된 직장이 없을 때) 담당 상담사에게 알린다. 다시 보내면 처음 결과를 돌려준다.
-- 반환: {"employment_id", "end_date", "status"}
create function public.report_resignation(p_employment_id uuid, p_end_date date, p_reason text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_e public.employments%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_counselor uuid;
  v_status text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_e from public.employments where id = p_employment_id for update;
  if not found or v_e.graduate_id <> v_uid then
    raise exception 'not_found';
  end if;
  if v_e.end_date is null then
    if v_e.verified_at is null then
      raise exception 'invalid_state';
    end if;
    if p_end_date is null or (v_e.start_date is not null and p_end_date < v_e.start_date)
       or char_length(v_reason) > 200 or public.staff_text_has_html(v_reason) then
      raise exception 'invalid_input';
    end if;
    update public.employments set end_date = p_end_date, end_reason = v_reason where id = v_e.id returning * into v_e;
    if not exists (
      select 1 from public.employments e
      where e.graduate_id = v_uid and e.id <> v_e.id and e.verified_at is not null and e.end_date is null
    ) then
      update public.graduates set status = 'active' where user_id = v_uid and status in ('employed', 'closed');
    end if;
    select g.counselor_id into v_counselor from public.graduates g where g.user_id = v_uid;
    if v_counselor is not null then
      perform public.enqueue_notification(v_counselor, 'resignation_reported', v_e.id::text,
        jsonb_build_object('employment_id', v_e.id, 'graduate_id', v_uid, 'end_date', v_e.end_date));
    end if;
    perform public.try_recompute_risk(v_uid);
  end if;

  select g.status into v_status from public.graduates g where g.user_id = v_uid;
  return jsonb_build_object('employment_id', v_e.id, 'end_date', v_e.end_date, 'status', v_status);
end;
$$;

-- ═════════════ 관리자 (E26) ═════════════

-- approve_registration(graduate_id, decision, profile): 명단에 없는 가입자(확인 대기) 승인·거절. 관리자만.
-- decision: 'approved' | 'rejected'. profile(선택): {"dept", "degree", "grad_date"} — 승인할 때 채우고,
-- 학과 기본 상담사가 있으면 담당으로 배정한다. 같은 결정을 다시 보내면 그대로 돌려준다.
-- 반환: {"graduate_id", "approval_status", "counselor_id"}
create function public.approve_registration(p_graduate_id uuid, p_decision text, p_profile jsonb default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_g public.graduates%rowtype;
  v_profile jsonb := coalesce(p_profile, '{}'::jsonb);
  v_dept text;
  v_degree text;
  v_grad_date date;
  v_counselor uuid;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') or jsonb_typeof(v_profile) <> 'object' then
    raise exception 'invalid_input';
  end if;
  select * into v_g from public.graduates where user_id = p_graduate_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_g.approval_status = p_decision then
    return jsonb_build_object('graduate_id', v_g.user_id, 'approval_status', v_g.approval_status, 'counselor_id', v_g.counselor_id);
  end if;
  if v_g.approval_status <> 'pending' then
    raise exception 'invalid_state';
  end if;

  if p_decision = 'approved' then
    v_dept := coalesce(nullif(btrim(v_profile ->> 'dept'), ''), v_g.dept);
    v_degree := coalesce(nullif(v_profile ->> 'degree', ''), v_g.degree);
    begin
      v_grad_date := coalesce((v_profile ->> 'grad_date')::date, v_g.grad_date);
    exception when others then
      raise exception 'invalid_input' using detail = 'grad_date';
    end;
    if v_degree is not null and v_degree not in ('bachelor', 'master', 'doctor') then
      raise exception 'invalid_input' using detail = 'degree';
    end if;
    v_counselor := coalesce(v_g.counselor_id, (
      select d.default_counselor_id
      from public.departments d
      join public.users u on u.id = d.default_counselor_id and u.is_active and u.role = 'counselor'
      where d.dept = v_dept
    ));
    update public.graduates
    set approval_status = 'approved', dept = v_dept, degree = v_degree, grad_date = v_grad_date, counselor_id = v_counselor
    where user_id = p_graduate_id
    returning * into v_g;
    perform public.enqueue_notification(p_graduate_id, 'registration_approved', p_graduate_id::text,
      jsonb_build_object('counselor_id', v_counselor));
  else
    update public.graduates set approval_status = 'rejected' where user_id = p_graduate_id returning * into v_g;
    perform public.enqueue_notification(p_graduate_id, 'registration_rejected', p_graduate_id::text, '{}'::jsonb);
  end if;

  perform public.log_audit('registration_' || p_decision, p_graduate_id::text, jsonb_build_object('profile', v_profile));
  return jsonb_build_object('graduate_id', v_g.user_id, 'approval_status', v_g.approval_status, 'counselor_id', v_g.counselor_id);
end;
$$;

-- upsert_counselor(user_id, depts): 계정을 상담사로(비활성이면 다시 켬) 바꾸고 담당 학과를 이 목록으로 맞춘다.
-- 그 학과에서 담당이 없는 승인된 졸업생은 이 상담사에게 배정한다(학과별 자동 배정). 관리자만.
-- 계정 초대(auth 사용자 만들기)는 서버 액션이 하고, 여기서는 이미 있는 계정을 받는다.
-- 반환: {"user_id", "role": "counselor", "depts": [...], "assigned_graduates"}
create function public.upsert_counselor(p_user_id uuid, p_depts text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_u public.users%rowtype;
  v_depts text[];
  v_assigned int;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_u from public.users where id = p_user_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_u.role = 'admin' or exists (select 1 from public.graduates g where g.user_id = p_user_id) then
    raise exception 'invalid_state';
  end if;
  select coalesce(array_agg(distinct d order by d), '{}') into v_depts
  from (select nullif(btrim(x), '') d from unnest(coalesce(p_depts, '{}')) x) s
  where d is not null;

  update public.users set role = 'counselor', is_active = true
  where id = p_user_id and (role <> 'counselor' or not is_active);

  update public.departments set default_counselor_id = null
  where default_counselor_id = p_user_id and not (dept = any (v_depts));
  insert into public.departments (dept, default_counselor_id)
  select d, p_user_id from unnest(v_depts) d
  on conflict (dept) do update set default_counselor_id = excluded.default_counselor_id;

  update public.graduates set counselor_id = p_user_id
  where counselor_id is null and approval_status = 'approved' and dept = any (v_depts);
  get diagnostics v_assigned = row_count;

  perform public.log_audit('counselor_upserted', p_user_id::text,
    jsonb_build_object('depts', to_jsonb(v_depts), 'assigned_graduates', v_assigned));
  return jsonb_build_object('user_id', p_user_id, 'role', 'counselor', 'depts', to_jsonb(v_depts), 'assigned_graduates', v_assigned);
end;
$$;

-- upsert_department(dept, default_counselor_id): 학과 기본 상담사 지정·해제(null). 관리자만.
-- 지정하면 그 학과에서 담당이 없는 승인된 졸업생을 배정한다.
-- 반환: {"dept", "default_counselor_id", "assigned_graduates"}
create function public.upsert_department(p_dept text, p_default_counselor_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_dept text := btrim(coalesce(p_dept, ''));
  v_assigned int := 0;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if v_dept = '' or char_length(v_dept) > 100 then
    raise exception 'invalid_input';
  end if;
  if p_default_counselor_id is not null and not exists (
    select 1 from public.users u where u.id = p_default_counselor_id and u.role = 'counselor' and u.is_active
  ) then
    raise exception 'invalid_input' using detail = 'counselor';
  end if;

  insert into public.departments (dept, default_counselor_id) values (v_dept, p_default_counselor_id)
  on conflict (dept) do update set default_counselor_id = excluded.default_counselor_id;
  if p_default_counselor_id is not null then
    update public.graduates set counselor_id = p_default_counselor_id
    where counselor_id is null and approval_status = 'approved' and dept = v_dept;
    get diagnostics v_assigned = row_count;
  end if;

  perform public.log_audit('department_upserted', v_dept,
    jsonb_build_object('default_counselor_id', p_default_counselor_id, 'assigned_graduates', v_assigned));
  return jsonb_build_object('dept', v_dept, 'default_counselor_id', p_default_counselor_id, 'assigned_graduates', v_assigned);
end;
$$;

-- 학과 목록 (상담사·관리자). 졸업생 수와 담당 없는 졸업생 수는 집계만
create function public.list_departments()
returns table (dept text, default_counselor_id uuid, counselor_name text, graduates bigint, unassigned bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  return query
  select
    d.dept,
    d.default_counselor_id,
    u.name,
    (select count(*) from public.graduates g where g.dept = d.dept),
    (select count(*) from public.graduates g where g.dept = d.dept and g.counselor_id is null and g.approval_status = 'approved')
  from public.departments d
  left join public.users u on u.id = d.default_counselor_id
  order by d.dept;
end;
$$;

-- deactivate_user(user_id): 계정 비활성화(모든 권한 도우미가 false). 관리자만, 자기 자신은 안 됨.
-- 상담사면: 학과 기본 상담사에서 빼고, 앞으로의 예약은 취소·알림, 빈 슬롯은 닫고, 반복 일정을 끈다.
-- 담당 졸업생은 그대로 두어 재배정 대기(reassignment_queue)에 나온다. 로그인 세션 종료는 서버 액션(Auth 관리 API)이 한다.
-- 반환: {"user_id", "is_active": false, "pending_reassignment", "cancelled_sessions"}
create function public.deactivate_user(p_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_u public.users%rowtype;
  v_s record;
  v_cancelled int := 0;
  v_pending int;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'invalid_input' using detail = 'self';
  end if;
  select * into v_u from public.users where id = p_user_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_u.is_active then
    update public.users set is_active = false where id = p_user_id;
  end if;

  if v_u.role = 'counselor' then
    update public.departments set default_counselor_id = null where default_counselor_id = p_user_id;
    for v_s in
      select s.id, s.graduate_id, s.scheduled_at, s.channel
      from public.counseling_sessions s
      where s.counselor_id = p_user_id and s.status = 'booked' and s.scheduled_at > now()
      for update
    loop
      update public.counseling_sessions
      set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid()
      where id = v_s.id;
      perform public.skip_counseling_reminders(v_s.id);
      perform public.enqueue_notification(v_s.graduate_id, 'counseling_cancelled_by_counselor', v_s.id::text,
        jsonb_build_object('session_id', v_s.id, 'scheduled_at', v_s.scheduled_at, 'channel', v_s.channel, 'alternatives', '[]'::jsonb));
      v_cancelled := v_cancelled + 1;
    end loop;
    update public.counselor_slots set closed_at = now(), booked_session_id = null
    where counselor_id = p_user_id and closed_at is null and starts_at > now();
    update public.counselor_slot_rules set active = false where counselor_id = p_user_id and active;
  end if;

  select count(*) into v_pending from public.graduates g where g.counselor_id = p_user_id;
  return jsonb_build_object('user_id', p_user_id, 'is_active', false, 'pending_reassignment', v_pending, 'cancelled_sessions', v_cancelled);
end;
$$;

-- 재배정 대기 목록 (관리자): 담당이 없거나 담당 상담사가 비활성인 승인된 졸업생
-- reason: 'unassigned' | 'counselor_inactive'
create function public.reassignment_queue()
returns table (graduate_id uuid, name text, dept text, counselor_id uuid, counselor_name text, reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return query
  select g.user_id, u.name, g.dept, g.counselor_id, c.name,
         case when g.counselor_id is null then 'unassigned' else 'counselor_inactive' end
  from public.graduates g
  join public.users u on u.id = g.user_id
  left join public.users c on c.id = g.counselor_id
  where g.approval_status = 'approved'
    and (g.counselor_id is null or not c.is_active or c.role <> 'counselor')
  order by g.dept, u.name;
end;
$$;

-- reassign_graduates(from_id, to_id, graduate_ids): from 상담사(null이면 담당 없는 졸업생)의 담당을 to로 옮긴다.
-- graduate_ids를 주면 그 졸업생만. 열린 할 일도 옮기고, 담당이 바뀐 졸업생에게 counselor_changed 알림. 관리자만.
-- 다시 보내면 옮길 졸업생이 없어 moved = 0 (멱등).
-- 반환: {"from_id", "to_id", "moved", "graduate_ids": [...]}
create function public.reassign_graduates(p_from_id uuid, p_to_id uuid, p_graduate_ids uuid[] default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_op uuid := gen_random_uuid();
  v_to_name text;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_to_id is null or p_from_id is not distinct from p_to_id then
    raise exception 'invalid_input';
  end if;
  select u.name into v_to_name from public.users u where u.id = p_to_id and u.role = 'counselor' and u.is_active;
  if not found then
    raise exception 'invalid_input' using detail = 'to_id';
  end if;

  with moved as (
    update public.graduates g
    set counselor_id = p_to_id
    where g.counselor_id is not distinct from p_from_id
      and (p_graduate_ids is null or g.user_id = any (p_graduate_ids))
    returning g.user_id
  )
  select coalesce(array_agg(user_id), '{}') into v_ids from moved;

  if cardinality(v_ids) > 0 then
    update public.counselor_tasks t
    set counselor_id = p_to_id
    where t.graduate_id = any (v_ids) and t.done_at is null and t.counselor_id is not distinct from p_from_id;
    if p_from_id is not null then
      perform public.enqueue_notification(gid, 'counselor_changed', v_op::text,
                                          jsonb_build_object('counselor_id', p_to_id, 'counselor_name', v_to_name))
      from unnest(v_ids) gid;
    end if;
    perform public.log_audit('graduates_reassigned', p_to_id::text,
      jsonb_build_object('from_id', p_from_id, 'to_id', p_to_id, 'graduate_ids', to_jsonb(v_ids)));
  end if;

  return jsonb_build_object('from_id', p_from_id, 'to_id', p_to_id, 'moved', cardinality(v_ids), 'graduate_ids', to_jsonb(v_ids));
end;
$$;

-- update_setting(key, value): 있는 키만, 같은 JSON 종류(객체면 같은 키 묶음)로만 바꾼다. 관리자만.
-- 감사 로그는 settings 트리거(settings_update, 변경 전후 값)가 남긴다. 값이 같으면 바꾸지 않는다.
-- 반환: {"key", "value", "changed", "updated_at"}
create function public.update_setting(p_key text, p_value jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_s public.settings%rowtype;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_s from public.settings where key = p_key for update;
  if not found then
    raise exception 'invalid_input' using detail = 'unknown_key';
  end if;
  if p_value is null or jsonb_typeof(p_value) <> jsonb_typeof(v_s.value) then
    raise exception 'invalid_input' using detail = 'type_mismatch';
  end if;
  if jsonb_typeof(p_value) = 'number' and (p_value #>> '{}')::numeric < 0 then
    raise exception 'invalid_input' using detail = 'negative';
  end if;
  if jsonb_typeof(p_value) = 'object'
     and (select array_agg(k order by k) from jsonb_object_keys(p_value) k)
         is distinct from (select array_agg(k order by k) from jsonb_object_keys(v_s.value) k) then
    raise exception 'invalid_input' using detail = 'keys_mismatch';
  end if;
  if p_key = 'counseling.no_show_rule' and (p_value #>> '{}') not in ('approval', 'none') then
    raise exception 'invalid_input';
  end if;

  if v_s.value = p_value then
    return jsonb_build_object('key', v_s.key, 'value', v_s.value, 'changed', false, 'updated_at', v_s.updated_at);
  end if;
  update public.settings set value = p_value where key = p_key returning * into v_s;
  return jsonb_build_object('key', v_s.key, 'value', v_s.value, 'changed', true, 'updated_at', v_s.updated_at);
end;
$$;

-- upsert_job_posting(data): 채용공고 등록·수정. 관리자만.
-- data: {"id"(수정할 때), "company", "title", "tags": [...], "region", "deadline", "source_url"}
-- id 없이 같은 source_url이 이미 있으면 그 공고를 고친다(멱등).
-- 반환: {"id", "created"}
create function public.upsert_job_posting(p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_company text;
  v_title text;
  v_tags text[];
  v_region text;
  v_deadline timestamptz;
  v_url text;
  v_created boolean := false;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object'
     or (p_data ? 'tags' and jsonb_typeof(p_data -> 'tags') not in ('array', 'null')) then
    raise exception 'invalid_input';
  end if;
  begin
    v_id := nullif(p_data ->> 'id', '')::uuid;
    v_deadline := nullif(p_data ->> 'deadline', '')::timestamptz;
  exception when others then
    raise exception 'invalid_input';
  end;
  v_company := btrim(coalesce(p_data ->> 'company', ''));
  v_title := btrim(coalesce(p_data ->> 'title', ''));
  v_region := nullif(p_data ->> 'region', '');
  v_url := nullif(btrim(coalesce(p_data ->> 'source_url', '')), '');
  select coalesce(array_agg(distinct btrim(t)) filter (where btrim(t) <> ''), '{}')
  into v_tags
  from jsonb_array_elements_text(coalesce(nullif(p_data -> 'tags', 'null'::jsonb), '[]'::jsonb)) t;

  if v_company = '' or v_title = '' or char_length(v_company) > 100 or char_length(v_title) > 200
     or cardinality(v_tags) > 12
     or (v_region is not null and v_region not in ('daegu_gyeongbuk', 'capital', 'other', 'online'))
     or (v_url is not null and v_url !~ '^https?://[^\s]+$') then
    raise exception 'invalid_input';
  end if;

  if v_id is null and v_url is not null then
    select j.id into v_id from public.job_postings j where j.source_url = v_url order by j.created_at limit 1;
  end if;
  if v_id is null then
    insert into public.job_postings (company, title, tags, region, deadline, source_url)
    values (v_company, v_title, v_tags, v_region, v_deadline, v_url)
    returning id into v_id;
    v_created := true;
  else
    update public.job_postings
    set company = v_company, title = v_title, tags = v_tags, region = v_region, deadline = v_deadline, source_url = v_url
    where id = v_id;
    if not found then
      raise exception 'not_found';
    end if;
  end if;
  return jsonb_build_object('id', v_id, 'created', v_created);
end;
$$;

-- ═════════════ 초대 (send_invites 서버 액션의 DB 쪽) ═════════════
-- 메일 발송은 서버(E17)가 한다. 순서: invite_targets()로 대상을 받고 → 메일을 보내고 → 보낸 학번을 record_invites_sent로 기록.
-- 회차: 첫 발송 1회 + invite.resend_days([7, 21])마다 재발송 = 최대 3회. 세 번 모두 응답이 없으면(마지막 링크 만료)
-- invite_no_response()에 "연락 안 됨"으로 나온다.

-- invite_targets(student_nos): 관리자 또는 service_role.
-- student_nos를 주면 그 학번 중 미가입·이메일 있는 사람(일정과 상관없이 관리자가 고른 것),
-- 없으면 오늘 보낼 차례인 사람(처음 보내는 사람 + 재발송 날짜가 된 사람).
create function public.invite_targets(p_student_nos text[] default null)
returns table (student_no text, name text, email text, dept text, invite_count int, last_invited_at timestamptz, round int)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_resend jsonb := coalesce(public.get_setting('invite.resend_days'), '[7, 21]'::jsonb);
  v_max int;
  v_n int;
begin
  if not public.is_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  v_max := 1 + jsonb_array_length(v_resend);

  return query
  select r.student_no, r.name, r.email, r.dept, r.invite_count, r.last_invited_at, r.invite_count + 1
  from public.graduate_roster r
  where r.registered_at is null
    and r.email is not null
    and not exists (select 1 from public.graduates g where g.student_no = r.student_no)
    and case
      when p_student_nos is not null then r.student_no = any (p_student_nos)
      else r.invite_count = 0
        or (
          r.invite_count < v_max
          and r.last_invited_at + make_interval(days =>
                (v_resend ->> (r.invite_count - 1))::int
                - case when r.invite_count >= 2 then (v_resend ->> (r.invite_count - 2))::int else 0 end
              ) <= now()
        )
    end
  order by r.dept, r.student_no;

  get diagnostics v_n = row_count;
  perform public.log_audit('invite_targets_viewed', null, jsonb_build_object('count', v_n));
end;
$$;

-- record_invites_sent(student_nos): 발송한 학번을 기록한다(회차 +1, 마지막 발송 시각, 링크 만료일, invite_sent 이벤트).
-- 같은 날(한국 시간) 이미 기록한 학번은 건너뛴다(재시도해도 회차가 두 번 오르지 않음). 관리자 또는 service_role.
-- 반환: {"recorded": n, "rounds": {"학번": 회차}, "skipped": [학번...]}
create function public.record_invites_sent(p_student_nos text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_expires int := public.staff_setting_int('invite.expires_days', 14);
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_rec record;
  v_rounds jsonb := '{}'::jsonb;
  v_skipped text[];
begin
  if not public.is_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  if p_student_nos is null then
    raise exception 'invalid_input';
  end if;

  for v_rec in
    update public.graduate_roster r
    set invite_count = r.invite_count + 1,
        last_invited_at = now(),
        invite_expires_at = now() + make_interval(days => v_expires)
    where r.student_no = any (p_student_nos)
      and r.registered_at is null
      and (r.last_invited_at is null or (r.last_invited_at at time zone 'Asia/Seoul')::date < v_today)
    returning r.student_no, r.invite_count
  loop
    v_rounds := v_rounds || jsonb_build_object(v_rec.student_no, v_rec.invite_count);
    perform public.log_event('invite_sent', null, jsonb_build_object('round', v_rec.invite_count));
  end loop;

  select coalesce(array_agg(distinct s order by s), '{}') into v_skipped
  from unnest(p_student_nos) s
  where not (v_rounds ? s);

  return jsonb_build_object('recorded', (select count(*) from jsonb_object_keys(v_rounds)), 'rounds', v_rounds,
                            'skipped', to_jsonb(v_skipped));
end;
$$;

-- invite_no_response(): 초대 3회를 모두 보냈고 마지막 링크가 만료될 때까지 가입하지 않은 명단(상담사 목록의 "연락 안 됨").
-- 관리자는 전체, 상담사는 자기가 기본 상담사인 학과만. 이메일은 가린다. 열람은 감사 로그에 남긴다.
create function public.invite_no_response()
returns table (student_no text, name text, dept text, email_masked text, invite_count int, last_invited_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_max int := 1 + jsonb_array_length(coalesce(public.get_setting('invite.resend_days'), '[7, 21]'::jsonb));
  v_admin boolean := public.is_admin();
  v_n int;
begin
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  return query
  select r.student_no, r.name, r.dept, public.mask_email(r.email), r.invite_count, r.last_invited_at
  from public.graduate_roster r
  where r.registered_at is null
    and r.invite_count >= v_max
    and r.invite_expires_at < now()
    and (v_admin or exists (select 1 from public.departments d where d.dept = r.dept and d.default_counselor_id = auth.uid()))
  order by r.dept, r.student_no;

  get diagnostics v_n = row_count;
  perform public.log_audit('invite_no_response_viewed', null, jsonb_build_object('count', v_n));
end;
$$;

-- ═════════════ 함수 실행 권한 ═════════════
-- 기본 권한(PUBLIC·anon·authenticated 실행)을 모두 거두고, 클라이언트가 부르는 함수만 authenticated에 준다.
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any (array[
        'staff_setting_int', 'try_recompute_risk', 'counseling_needs_approval', 'counseling_alternative_slots',
        'counseling_session_json', 'enqueue_counseling_reminders', 'skip_counseling_reminders',
        'upsert_next_contact_task', 'staff_text_has_html', 'normalize_slot_rule', 'generate_counselor_slots',
        'log_contact', 'open_slots', 'stop_slot_rule', 'extend_counselor_slots', 'close_slot',
        'counseling_booking_options', 'book_counseling', 'cancel_counseling', 'approve_counseling', 'mark_no_show',
        'save_counseling_note', 'save_counseling_summary', 'complete_task',
        'report_employment', 'verify_employment', 'reject_employment', 'report_resignation',
        'approve_registration', 'upsert_counselor', 'upsert_department', 'list_departments', 'deactivate_user',
        'reassignment_queue', 'reassign_graduates', 'update_setting', 'upsert_job_posting',
        'invite_targets', 'record_invites_sent', 'invite_no_response'
      ])
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;

grant execute on function
  public.log_contact(uuid, text, text),
  public.open_slots(jsonb),
  public.stop_slot_rule(uuid),
  public.close_slot(uuid),
  public.counseling_booking_options(),
  public.book_counseling(uuid, text, text, text),
  public.cancel_counseling(uuid),
  public.approve_counseling(uuid, boolean),
  public.mark_no_show(uuid),
  public.save_counseling_note(uuid, text, date),
  public.save_counseling_summary(uuid, jsonb, text, date),
  public.complete_task(uuid),
  public.report_employment(text, text, date, text),
  public.verify_employment(uuid),
  public.reject_employment(uuid, text),
  public.report_resignation(uuid, date, text),
  public.approve_registration(uuid, text, jsonb),
  public.upsert_counselor(uuid, text[]),
  public.upsert_department(text, uuid),
  public.list_departments(),
  public.deactivate_user(uuid),
  public.reassignment_queue(),
  public.reassign_graduates(uuid, uuid, uuid[]),
  public.update_setting(text, jsonb),
  public.upsert_job_posting(jsonb),
  public.invite_targets(text[]),
  public.record_invites_sent(text[]),
  public.invite_no_response()
to authenticated;

grant execute on function public.extend_counselor_slots() to service_role;
