-- X14 운영 고도화 (설계서 "시스템 유지보수 기능", "장애 대응 절차", "관리자 기능", "연간 운영 캘린더")
--
-- 이 파일에 있는 것
--   1. 설정값·기능 스위치: ops.maintenance(점검 모드), ops.queue(접속 대기열), ops.status_window_hours, ops.cleanup,
--      ops.annual_calendar(연간 운영 캘린더 8가지), apply_queue(대기열 스위치), job.purge_expired_invites
--   2. 테이블: notice_banners(공지 배너), changelog_entries(변경 내역), apply_queue_tickets(대기열 번호표),
--      notification_templates에 updated_by·updated_at 추가
--   3. 점검 모드: site_status()(비로그인도 읽음), set_maintenance_mode(), 신청 저장 막기 트리거
--   4. 시스템 상태: admin_system_status()
--   5. 메일 발송 큐: admin_mail_queue(), admin_bounced_addresses(), requeue_notification()
--   6. 접속 대기열: queue_poll()
--   7. 데이터 정리: purge_expired_invites() + job_kind·invoke_job_function 다시 만듦(작업 하나 추가)
--   8. 변경 내역: upsert_changelog_entry(), admin_changelog()
--   9. 알림 문구 템플릿: admin_notification_templates(), upsert_notification_template(), delete_notification_template(),
--      notification_template_overrides()(발송기용, service_role)
--  10. 공지 배너: admin_notice_banners(), upsert_notice_banner(), delete_notice_banner(), active_notice_banners()
--  11. 졸업생 화면 보기(대리 로그인 대신 읽기 전용): start_graduate_view(), admin_graduate_view()
--  12. 연간 운영 캘린더: set_annual_calendar(), checkin_reminders_paused(), enqueue_checkin_reminders 다시 만듦(연말연시 중단)
--
-- 규칙
-- - 함수·테이블·설정 키·오류 코드·감사 로그 action 이름은 모두 임의로 정했다.
-- - 오류는 메시지에 코드만 넣는다: forbidden, invalid_input, not_found, invalid_state, reason_required, view_expired
-- - anon에게 여는 함수는 site_status() 하나다 (점검 안내 화면은 로그인 전에도 보여야 한다).
-- - 금지어 검사(졸업생에게 보이는 문구)는 저장 전에 서버 액션(lib/ext-ops)이 한다. 목록이 lib/i18n.ts에 있기 때문이다.

-- ═════════════ 1. 설정값·기능 스위치 ═════════════

insert into public.settings (key, value, description) values
  ('ops.maintenance', '{"scope": "off", "message": "", "ends_at": null}'::jsonb,
   '점검 모드. scope: off(꺼짐) / apply(신청 기능만 막음) / all(관리자 외 전체 막음). message: 안내 문구, ends_at: 예상 종료 시각(표시용). 시스템 메뉴 > 운영 고도화 > 점검 모드에서 바꾼다'),
  ('ops.queue', '{"batch_size": 50, "interval_seconds": 30, "pass_minutes": 20, "poll_seconds": 10}'::jsonb,
   '접속 대기열 (임의 값). 대기열을 켠 시각부터 interval_seconds마다 batch_size명씩 신청 화면에 들여보낸다. 들어간 사람의 통행증은 pass_minutes분 유효, 대기 화면은 poll_seconds초마다 순서를 다시 확인'),
  ('ops.status_window_hours', '24'::jsonb, '시스템 상태 화면의 "최근 오류 수"를 세는 기간(시간) (임의 값)'),
  ('ops.cleanup', '{"invite_request_keep_days": 90, "queue_ticket_keep_hours": 24}'::jsonb,
   '데이터 정리 작업(purge_expired_invites) 기준 (임의 값). 처리된 초대 발송 예약을 며칠 남길지, 대기열 번호표를 몇 시간 남길지'),
  ('ops.annual_calendar', '{
     "items": [
       {"key": "degree_conferral", "periods": [{"start": "02-15", "end": "02-28"}, {"start": "08-15", "end": "08-31"}], "note": ""},
       {"key": "hiring_season", "periods": [{"start": "03-01", "end": "03-31"}, {"start": "09-01", "end": "09-30"}], "note": ""},
       {"key": "apply_peak", "periods": [{"start": "04-01", "end": "04-30"}, {"start": "10-01", "end": "10-31"}], "note": ""},
       {"key": "half_report", "periods": [{"start": "06-01", "end": "06-30"}, {"start": "12-01", "end": "12-31"}], "note": ""},
       {"key": "followup_close", "periods": [{"start": "07-01", "end": "07-31"}, {"start": "01-01", "end": "01-31"}], "note": ""},
       {"key": "year_end_pause", "periods": [{"start": "12-24", "end": "01-03"}], "note": ""},
       {"key": "quarterly", "periods": [{"start": "01-02", "end": "01-02"}, {"start": "04-01", "end": "04-01"}, {"start": "07-01", "end": "07-01"}, {"start": "10-01", "end": "10-01"}], "note": ""},
       {"key": "monthly", "periods": [], "day_of_month": 1, "note": ""}
     ]
   }'::jsonb,
   '연간 운영 캘린더 8가지 일정 (설계서 "연간 운영 캘린더"). 날짜(MM-DD, 한국 날짜)는 임의 값이며 학사 일정에 맞춰 바꾼다. year_end_pause 기간에는 체크인 리마인드를 보내지 않는다')
on conflict (key) do nothing;

insert into public.feature_flags (name, enabled) values
  ('apply_queue', false),
  ('job.purge_expired_invites', true)
on conflict (name) do nothing;

-- ═════════════ 2. 테이블 ═════════════

-- 공지 배너: 기간 지정 공지. audience: graduate(졸업생 홈 상단) / staff(상담사·관리자 화면 상단) / all(둘 다)
create table public.notice_banners (
  id uuid primary key default gen_random_uuid(),
  body text not null check (char_length(btrim(body)) between 1 and 300),
  audience text not null default 'graduate' check (audience in ('graduate', 'staff', 'all')),
  -- info(안내) / warning(주의: 장애·점검 공지)
  tone text not null default 'info' check (tone in ('info', 'warning')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index notice_banners_active_idx on public.notice_banners (ends_at, starts_at);

-- 변경 내역: 배포할 때 개발자가 마이그레이션이나 관리자 화면으로 한 줄씩 남긴다. version이 같으면 고친다(멱등).
create table public.changelog_entries (
  id uuid primary key default gen_random_uuid(),
  version text not null unique check (char_length(btrim(version)) between 1 and 40),
  released_on date not null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null default '' check (char_length(body) <= 4000),
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index changelog_entries_released_idx on public.changelog_entries (released_on desc, created_at desc);

-- 접속 대기열 번호표. session_started_at = 대기열 스위치(apply_queue)를 켠 시각. 한 회차에 한 사람 한 장.
create table public.apply_queue_tickets (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  session_started_at timestamptz not null,
  created_at timestamptz not null default now(),
  admitted_at timestamptz,
  unique (user_id, session_started_at)
);
create index apply_queue_tickets_session_idx on public.apply_queue_tickets (session_started_at, id);

alter table public.notification_templates
  add column updated_by uuid references public.users (id) on delete set null, -- 추가(임의)
  add column updated_at timestamptz not null default now(); -- 추가(임의)

-- RLS: 정책 없음. 읽기·쓰기는 아래 security definer 함수와 service_role만.
alter table public.notice_banners enable row level security;
alter table public.changelog_entries enable row level security;
alter table public.apply_queue_tickets enable row level security;
revoke all on table public.notice_banners, public.changelog_entries, public.apply_queue_tickets from anon, authenticated;

-- 이 작업의 변경 내역 첫 줄
insert into public.changelog_entries (version, released_on, title, body) values
  ('X14', '2026-12-17', '운영 고도화',
   '시스템 상태, 점검 모드, 메일 발송 큐, 접속 대기열, 만료된 초대 정리 작업, 변경 내역, 알림 문구 편집, 공지 배너, 졸업생 화면 보기(읽기 전용), 연간 운영 캘린더 설정을 더했습니다.')
on conflict (version) do nothing;

-- ═════════════ 3. 점검 모드 ═════════════

-- 점검 모드·대기열 상태. proxy와 점검 안내 화면이 부른다. 로그인 전에도 읽는다(anon 허용 — 예외).
-- 개인정보는 없다: 점검 범위, 안내 문구, 예상 종료 시각, 대기열 켜짐 여부.
create function public.site_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'maintenance', jsonb_build_object(
      'scope', coalesce(m.v ->> 'scope', 'off'),
      'message', coalesce(m.v ->> 'message', ''),
      'ends_at', m.v -> 'ends_at'
    ),
    'queue', jsonb_build_object(
      'enabled', coalesce((select f.enabled from public.feature_flags f where f.name = 'apply_queue'), false),
      'poll_seconds', coalesce((public.get_setting('ops.queue') ->> 'poll_seconds')::int, 10),
      'pass_minutes', coalesce((public.get_setting('ops.queue') ->> 'pass_minutes')::int, 20)
    )
  )
  from (select coalesce(public.get_setting('ops.maintenance'), '{}'::jsonb) as v) m
$$;

-- 점검 모드 켜고 끄기 (관리자). 같은 값을 다시 보내도 결과가 같다. settings 트리거가 감사 로그를 남긴다.
create function public.set_maintenance_mode(p_scope text, p_message text default '', p_ends_at timestamptz default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_value jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_scope is null or p_scope not in ('off', 'apply', 'all') then
    raise exception 'invalid_input' using detail = 'scope';
  end if;
  if char_length(coalesce(p_message, '')) > 500 then
    raise exception 'invalid_input' using detail = 'message';
  end if;
  if p_scope <> 'off' and btrim(coalesce(p_message, '')) = '' then
    raise exception 'invalid_input' using detail = 'message';
  end if;
  v_value := jsonb_build_object('scope', p_scope, 'message', btrim(coalesce(p_message, '')), 'ends_at', p_ends_at);
  insert into public.settings (key, value, description)
  values ('ops.maintenance', v_value, '점검 모드')
  on conflict (key) do update set value = excluded.value
  where public.settings.value is distinct from excluded.value;
  return v_value;
end;
$$;

-- 점검 중 신청 저장 막기: 신청 기능을 막은 동안(scope = apply 또는 all) 졸업생이 신청(새 신청·재신청)하면 paused.
-- apply_to_program의 insert와 재신청 update(applied_at이 바뀜)를 잡는다. 서버(service_role)·관리자 동작은 막지 않는다.
create function public.applications_block_in_maintenance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.applied_at is not distinct from old.applied_at then
    return new;
  end if;
  if coalesce(auth.role(), '') = 'service_role' or auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if coalesce(public.get_setting('ops.maintenance') ->> 'scope', 'off') in ('apply', 'all') then
    raise exception 'paused' using detail = 'maintenance';
  end if;
  return new;
end;
$$;

create trigger applications_maintenance_block
  before insert or update of applied_at on public.applications
  for each row execute function public.applications_block_in_maintenance();

-- ═════════════ 4. 시스템 상태 ═════════════

-- DB·메일·AI·예약 작업의 마지막 성공 시각과 최근 오류 수 (최근 = ops.status_window_hours 시간).
-- 반환: {"checked_at", "window_hours", "db": {...}, "mail": {...}, "ai": {...}, "jobs": [{job_name, last_run_at, last_success_at, last_error_at, last_error, errors_recent, running}]}
create function public.admin_system_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hours int := coalesce((public.get_setting('ops.status_window_hours'))::int, 24);
  v_since timestamptz := now() - pg_catalog.make_interval(hours => v_hours);
  v_mail jsonb;
  v_ai jsonb;
  v_jobs jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;

  select jsonb_build_object(
    'last_sent_at', (select max(n.sent_at) from public.notifications n where n.channel = 'email' and n.status = 'sent'),
    'sent_recent', (select count(*) from public.notifications n
                     where n.channel = 'email' and n.status = 'sent' and n.sent_at >= v_since),
    'failed_recent', (select count(*) from public.notifications n
                       where n.status = 'failed' and n.bounced_at is null and n.scheduled_at >= v_since),
    'bounced_recent', (select count(*) from public.notifications n where n.bounced_at >= v_since),
    'pending', (select count(*) from public.notifications n where n.status = 'pending'),
    -- 보낼 시각이 30분(임의 값) 넘게 지났는데 아직 대기인 메일: 발송 작업이 멈췄을 수 있다
    'overdue', (select count(*) from public.notifications n
                 where n.status = 'pending' and n.scheduled_at < now() - interval '30 minutes')
  ) into v_mail;

  select jsonb_build_object(
    'last_call_at', (select max(a.created_at) from public.ai_calls a),
    'calls_recent', (select count(*) from public.ai_calls a where a.created_at >= v_since),
    'tokens_recent', (select coalesce(sum(a.tokens_in + a.tokens_out), 0) from public.ai_calls a where a.created_at >= v_since),
    'summary_enabled', coalesce((select f.enabled from public.feature_flags f where f.name = 'ai_summary'), true),
    'reason_enabled', coalesce((select f.enabled from public.feature_flags f where f.name = 'ai_recommendation_reason'), false)
  ) into v_ai;

  select coalesce(jsonb_agg(x order by x ->> 'job_name'), '[]'::jsonb) into v_jobs
  from (
    select jsonb_build_object(
      'job_name', j.job_name,
      'last_run_at', max(j.started_at),
      'last_success_at', max(j.finished_at) filter (where j.error is null and j.finished_at is not null),
      'last_error_at', max(j.finished_at) filter (where j.error is not null),
      'last_error', (select left(e.error, 300) from public.job_runs e
                      where e.job_name = j.job_name and e.error is not null
                      order by e.started_at desc limit 1),
      'errors_recent', count(*) filter (where j.error is not null and j.started_at >= v_since),
      'running', bool_or(j.finished_at is null)
    ) as x
    from public.job_runs j
    group by j.job_name
  ) s;

  return jsonb_build_object(
    'checked_at', now(),
    'window_hours', v_hours,
    -- 이 함수가 돌았다는 것이 DB가 응답한다는 뜻이다. 마지막 예약 작업 성공 시각을 DB 쓰기 확인으로 함께 보인다.
    'db', jsonb_build_object(
      'ok', true,
      'last_write_at', (select max(j.finished_at) from public.job_runs j where j.error is null)
    ),
    'mail', v_mail,
    'ai', v_ai,
    'jobs', v_jobs
  );
end;
$$;

-- ═════════════ 5. 메일 발송 큐 ═════════════

-- 대기·실패 메일 목록 (관리자). p_status: pending / failed / bounced / null(대기+실패 전부). 메일 주소는 가린다.
create function public.admin_mail_queue(p_status text default null, p_limit int default 100)
returns table (
  id uuid,
  user_id uuid,
  user_name text,
  email_masked text,
  role text,
  type text,
  channel text,
  status text,
  status_reason text,
  retry_count int,
  scheduled_at timestamptz,
  sent_at timestamptz,
  bounced_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_status is not null and p_status not in ('pending', 'failed', 'bounced') then
    raise exception 'invalid_input' using detail = 'status';
  end if;
  return query
  select n.id, n.user_id, u.name, public.mask_email(u.email), u.role, n.type, n.channel, n.status, n.status_reason,
         n.retry_count, n.scheduled_at, n.sent_at, n.bounced_at, n.created_at
    from public.notifications n
    join public.users u on u.id = n.user_id
   where n.channel = 'email'
     and case coalesce(p_status, '')
           when 'pending' then n.status = 'pending'
           when 'failed' then n.status = 'failed' and n.bounced_at is null
           when 'bounced' then n.bounced_at is not null
           else n.status in ('pending', 'failed')
         end
   order by case when n.status = 'failed' then 0 else 1 end, n.scheduled_at desc
   limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- 반송된 주소 (관리자). 반송이 한 번이라도 있는 사용자. 메일 주소는 가린다.
create function public.admin_bounced_addresses(p_limit int default 100)
returns table (
  user_id uuid,
  user_name text,
  email_masked text,
  role text,
  bounce_count int,
  last_bounced_at timestamptz,
  last_reason text,
  needs_check boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit_bounce int := coalesce((public.get_setting('notify.bounce_limit'))::int, 3);
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return query
  select n.user_id, u.name, public.mask_email(u.email), u.role, count(*)::int, max(n.bounced_at),
         (select x.status_reason from public.notifications x
           where x.user_id = n.user_id and x.bounced_at is not null order by x.bounced_at desc limit 1),
         count(*) >= v_limit_bounce
    from public.notifications n
    join public.users u on u.id = n.user_id
   where n.bounced_at is not null
   group by n.user_id, u.name, u.email, u.role
   order by max(n.bounced_at) desc
   limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- 실패한 메일 다시 보내기 (관리자): 대기로 되돌려 다음 send_due_notifications 회차에 보낸다.
--   - failed → pending, 재시도 횟수 0, 보낼 시각 지금, 이유 'manual_resend'
--   - 이미 pending이면 그대로 돌려준다(멱등). sent·skipped는 invalid_state.
--   - 반송(bounced_at)된 메일도 되돌릴 수 있다(주소를 고친 뒤). 반송 기록(bounced_at)은 남긴다.
create function public.requeue_notification(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n public.notifications%rowtype;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_n from public.notifications n where n.id = p_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_n.status = 'pending' then
    return jsonb_build_object('id', v_n.id, 'status', v_n.status, 'changed', false);
  end if;
  if v_n.status <> 'failed' or v_n.channel <> 'email' then
    raise exception 'invalid_state' using detail = v_n.status;
  end if;
  update public.notifications n
     set status = 'pending', retry_count = 0, scheduled_at = now(), status_reason = 'manual_resend'
   where n.id = p_id;
  perform public.log_audit('notification_requeued', p_id::text,
    jsonb_build_object('type', v_n.type, 'user_id', v_n.user_id, 'bounced', v_n.bounced_at is not null));
  return jsonb_build_object('id', v_n.id, 'status', 'pending', 'changed', true);
end;
$$;

-- ═════════════ 6. 접속 대기열 ═════════════

-- 대기 화면이 poll_seconds마다 부른다 (로그인한 사용자). 대기열이 꺼져 있으면 바로 통과.
-- 켜져 있으면 번호표를 한 장 받고(같은 회차에 다시 불러도 같은 번호), 켠 시각부터 interval_seconds마다
-- batch_size명씩 늘어나는 "들어갈 수 있는 번호" 안에 들면 admitted = true.
-- 반환: {"enabled", "admitted", "position", "ahead", "wait_seconds", "poll_seconds", "pass_minutes"}
create function public.queue_poll()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cfg jsonb := coalesce(public.get_setting('ops.queue'), '{}'::jsonb);
  v_batch int := greatest(coalesce((v_cfg ->> 'batch_size')::int, 50), 1);
  v_interval int := greatest(coalesce((v_cfg ->> 'interval_seconds')::int, 30), 1);
  v_poll int := greatest(coalesce((v_cfg ->> 'poll_seconds')::int, 10), 3);
  v_pass int := greatest(coalesce((v_cfg ->> 'pass_minutes')::int, 20), 1);
  v_flag public.feature_flags%rowtype;
  v_ticket public.apply_queue_tickets%rowtype;
  v_position int;
  v_allowed bigint;
  v_ahead int;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_flag from public.feature_flags f where f.name = 'apply_queue';
  if not found or not v_flag.enabled then
    return jsonb_build_object('enabled', false, 'admitted', true, 'position', 0, 'ahead', 0, 'wait_seconds', 0,
                              'poll_seconds', v_poll, 'pass_minutes', v_pass);
  end if;

  insert into public.apply_queue_tickets (user_id, session_started_at)
  values (v_uid, v_flag.updated_at)
  on conflict (user_id, session_started_at) do nothing;
  select * into v_ticket from public.apply_queue_tickets t
   where t.user_id = v_uid and t.session_started_at = v_flag.updated_at;

  select count(*)::int into v_position
    from public.apply_queue_tickets t
   where t.session_started_at = v_flag.updated_at and t.id <= v_ticket.id;

  v_allowed := v_batch::bigint * (1 + floor(extract(epoch from (now() - v_flag.updated_at)) / v_interval)::bigint);
  v_ahead := greatest(v_position - v_allowed, 0)::int;

  if v_ahead = 0 and v_ticket.admitted_at is null then
    update public.apply_queue_tickets t set admitted_at = now() where t.id = v_ticket.id;
  end if;

  return jsonb_build_object(
    'enabled', true,
    'admitted', v_ahead = 0,
    'position', v_position,
    'ahead', v_ahead,
    'wait_seconds', ceil(v_ahead::numeric / v_batch)::int * v_interval,
    'poll_seconds', v_poll,
    'pass_minutes', v_pass
  );
end;
$$;

-- ═════════════ 7. 데이터 정리: 만료된 초대 링크 ═════════════

-- purge_expired_data 옆 작업 (매월 1일, 20261217004100_ext_ops_cron.sql). 처리한 건수 합계를 돌려준다.
--   1. 가입한 명단 행의 초대 링크 만료일(invite_expires_at)을 비운다 — 가입했으니 링크는 더 쓰이지 않는다.
--   2. 처리 전 초대 발송 예약 중 이미 가입한 학번은 처리됨으로 바꾼다 (보낼 필요가 없다).
--   3. 처리된 초대 발송 예약은 ops.cleanup.invite_request_keep_days일 뒤 지운다.
--   4. 지난 회차의 대기열 번호표는 ops.cleanup.queue_ticket_keep_hours시간 뒤 지운다.
--   가입하지 않은 행의 만료일은 남긴다: invite_no_response("연락 안 됨")가 쓰고, 3년 뒤 purge_expired_data가 행을 지운다.
-- 결과는 job_runs.detail(run_job이 남김)과 감사 로그(purge_expired_invites)에 남는다.
create function public.purge_expired_invites(p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cfg jsonb := coalesce(public.get_setting('ops.cleanup'), '{}'::jsonb);
  v_keep_days int := coalesce((v_cfg ->> 'invite_request_keep_days')::int, 90);
  v_ticket_hours int := coalesce((v_cfg ->> 'queue_ticket_keep_hours')::int, 24);
  v_links int;
  v_closed int;
  v_requests int;
  v_tickets int;
  v_detail jsonb;
begin
  update public.graduate_roster r
     set invite_expires_at = null
   where r.registered_at is not null
     and r.invite_expires_at is not null;
  get diagnostics v_links = row_count;

  update public.invite_send_requests q
     set processed_at = p_now
   where q.processed_at is null
     and exists (select 1 from public.graduate_roster r where r.student_no = q.student_no and r.registered_at is not null);
  get diagnostics v_closed = row_count;

  delete from public.invite_send_requests q
   where q.processed_at is not null
     and q.processed_at < p_now - pg_catalog.make_interval(days => v_keep_days);
  get diagnostics v_requests = row_count;

  delete from public.apply_queue_tickets t
   where t.created_at < p_now - pg_catalog.make_interval(hours => v_ticket_hours)
     and t.session_started_at is distinct from (
       select f.updated_at from public.feature_flags f where f.name = 'apply_queue' and f.enabled
     );
  get diagnostics v_tickets = row_count;

  v_detail := jsonb_build_object(
    'processed', v_links + v_closed + v_requests + v_tickets,
    'used_links_cleared', v_links,
    'requests_closed', v_closed,
    'requests_deleted', v_requests,
    'queue_tickets_deleted', v_tickets
  );
  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (null, 'purge_expired_invites', null, v_detail);
  return v_detail;
end;
$$;

-- 예약 작업 목록에 purge_expired_invites를 더한다 (20261215005000_notify_jobs.sql의 함수를 그대로 옮기고 한 줄 추가).
-- 다른 작업을 더하는 마이그레이션이 이 함수를 다시 만들면 목록을 합쳐야 한다.
create or replace function public.job_kind(p_job_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_job_name in ('expire_confirmations', 'recompute_risk', 'purge_expired_data', 'update_lifecycle', 'crisis_followup_check',
                        'extend_counselor_slots', 'purge_expired_invites')
      then 'sql'
    when p_job_name in ('send_due_notifications', 'refresh_recommendations', 'send_checkin_reminders', 'weekly_digest',
                        'send_invites', 'monthly_report')
      then 'server'
  end
$$;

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

-- ═════════════ 8. 변경 내역 ═════════════

create function public.admin_changelog(p_limit int default 50)
returns table (id uuid, version text, released_on date, title text, body text, created_by_name text, updated_at timestamptz)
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
  select c.id, c.version, c.released_on, c.title, c.body, u.name, c.updated_at
    from public.changelog_entries c
    left join public.users u on u.id = c.created_by
   order by c.released_on desc, c.created_at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

-- 변경 내역 한 줄 남기기 (관리자). 같은 version이면 고친다(멱등).
create function public.upsert_changelog_entry(p_version text, p_released_on date, p_title text, p_body text default '')
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.changelog_entries%rowtype;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if btrim(coalesce(p_version, '')) = '' or char_length(btrim(p_version)) > 40
     or btrim(coalesce(p_title, '')) = '' or char_length(btrim(p_title)) > 120
     or char_length(coalesce(p_body, '')) > 4000 or p_released_on is null then
    raise exception 'invalid_input';
  end if;
  insert into public.changelog_entries (version, released_on, title, body, created_by)
  values (btrim(p_version), p_released_on, btrim(p_title), coalesce(p_body, ''), auth.uid())
  on conflict (version) do update
    set released_on = excluded.released_on, title = excluded.title, body = excluded.body, updated_at = now()
  returning * into v_row;
  perform public.log_audit('changelog_upserted', v_row.version, jsonb_build_object('title', v_row.title));
  return jsonb_build_object('id', v_row.id, 'version', v_row.version);
end;
$$;

-- ═════════════ 9. 알림 문구 템플릿 ═════════════

create function public.admin_notification_templates()
returns table (type text, subject text, body text, updated_by_name text, updated_at timestamptz)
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
  select t.type, t.subject, t.body, u.name, t.updated_at
    from public.notification_templates t
    left join public.users u on u.id = t.updated_by
   order by t.type;
end;
$$;

-- 이벤트별 제목·본문 덮어쓰기 (관리자). 금지어·변수 검사는 서버 액션이 저장 전에 한다. 같은 값이면 바꾸지 않는다.
create function public.upsert_notification_template(p_type text, p_subject text, p_body text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if coalesce(p_type, '') !~ '^[a-z][a-z0-9_]{0,63}$'
     or btrim(coalesce(p_subject, '')) = '' or char_length(p_subject) > 200
     or btrim(coalesce(p_body, '')) = '' or char_length(p_body) > 4000 then
    raise exception 'invalid_input';
  end if;
  insert into public.notification_templates (type, subject, body, updated_by, updated_at)
  values (p_type, btrim(p_subject), p_body, auth.uid(), now())
  on conflict (type) do update
    set subject = excluded.subject, body = excluded.body, updated_by = excluded.updated_by, updated_at = now()
  where public.notification_templates.subject is distinct from excluded.subject
     or public.notification_templates.body is distinct from excluded.body;
  perform public.log_audit('notification_template_saved', p_type, jsonb_build_object('subject', btrim(p_subject)));
  return jsonb_build_object('type', p_type);
end;
$$;

-- 덮어쓰기 지우기 = 코드 템플릿으로 되돌리기 (관리자). 없으면 아무것도 하지 않는다(멱등).
create function public.delete_notification_template(p_type text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  delete from public.notification_templates t where t.type = p_type;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform public.log_audit('notification_template_deleted', p_type, '{}'::jsonb);
  end if;
  return jsonb_build_object('type', p_type, 'deleted', v_n > 0);
end;
$$;

-- 발송기(service_role)가 한 회차에 한 번 읽는다
create function public.notification_template_overrides()
returns table (type text, subject text, body text)
language sql
stable
security definer
set search_path = ''
as $$
  select t.type, t.subject, t.body from public.notification_templates t
$$;

-- ═════════════ 10. 공지 배너 ═════════════

create function public.admin_notice_banners()
returns table (
  id uuid, body text, audience text, tone text, starts_at timestamptz, ends_at timestamptz,
  created_by_name text, updated_at timestamptz
)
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
  select b.id, b.body, b.audience, b.tone, b.starts_at, b.ends_at, u.name, b.updated_at
    from public.notice_banners b
    left join public.users u on u.id = b.created_by
   order by b.ends_at desc, b.starts_at desc
   limit 200;
end;
$$;

-- 공지 등록·수정 (관리자). p_id는 화면이 만든 uuid라 두 번 보내도 한 건이다(멱등).
create function public.upsert_notice_banner(
  p_id uuid, p_body text, p_audience text, p_tone text, p_starts_at timestamptz, p_ends_at timestamptz
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.notice_banners%rowtype;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_id is null or btrim(coalesce(p_body, '')) = '' or char_length(btrim(p_body)) > 300
     or coalesce(p_audience, '') not in ('graduate', 'staff', 'all')
     or coalesce(p_tone, '') not in ('info', 'warning')
     or p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception 'invalid_input';
  end if;
  insert into public.notice_banners (id, body, audience, tone, starts_at, ends_at, created_by)
  values (p_id, btrim(p_body), p_audience, p_tone, p_starts_at, p_ends_at, auth.uid())
  on conflict (id) do update
    set body = excluded.body, audience = excluded.audience, tone = excluded.tone,
        starts_at = excluded.starts_at, ends_at = excluded.ends_at, updated_at = now()
  returning * into v_row;
  perform public.log_audit('notice_banner_saved', v_row.id::text,
    jsonb_build_object('audience', v_row.audience, 'starts_at', v_row.starts_at, 'ends_at', v_row.ends_at));
  return jsonb_build_object('id', v_row.id);
end;
$$;

create function public.delete_notice_banner(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  delete from public.notice_banners b where b.id = p_id;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform public.log_audit('notice_banner_deleted', p_id::text, '{}'::jsonb);
  end if;
  return jsonb_build_object('id', p_id, 'deleted', v_n > 0);
end;
$$;

-- 지금 보일 공지 (로그인한 사용자). 졸업생은 graduate·all, 상담사·관리자는 staff·all만 받는다.
create function public.active_notice_banners()
returns table (id uuid, body text, tone text, starts_at timestamptz, ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select b.id, b.body, b.tone, b.starts_at, b.ends_at
    from public.notice_banners b
   where auth.uid() is not null
     and b.starts_at <= now()
     and b.ends_at > now()
     and b.audience in ('all', case when public.is_staff() then 'staff' else 'graduate' end)
   order by b.tone desc, b.starts_at desc
   limit 5
$$;

-- ═════════════ 11. 졸업생 화면 보기 (읽기 전용) ═════════════
-- 실제 세션을 바꾸지 않는다. 관리자가 사유를 적고 시작하면(감사 로그) 그 기록 id로 한 시간(임의 값) 동안
-- 같은 졸업생의 화면 데이터를 읽을 수 있다. 읽을 때마다 감사 로그를 남긴다.

-- 학번으로 찾아 시작. 반환: {"graduate_id", "view_id"} (view_id = 시작 감사 로그 id)
create function public.start_graduate_view(p_student_no text, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_gid uuid;
  v_log bigint;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 2 or char_length(p_reason) > 200 then
    raise exception 'reason_required';
  end if;
  select g.user_id into v_gid from public.graduates g where g.student_no = btrim(coalesce(p_student_no, ''));
  if v_gid is null then
    raise exception 'not_found';
  end if;
  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (auth.uid(), 'graduate_view_started', v_gid::text, jsonb_build_object('reason', btrim(p_reason)))
  returning id into v_log;
  return jsonb_build_object('graduate_id', v_gid, 'view_id', v_log);
end;
$$;

-- 졸업생 화면 데이터 (졸업생 본인이 보는 것과 같은 범위: 위험도·상담 메모·마음 상태 점수는 넣지 않는다).
create function public.admin_graduate_view(p_graduate_id uuid, p_view_id bigint)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_start public.audit_logs%rowtype;
  v_out jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_start from public.audit_logs a
   where a.id = p_view_id and a.action = 'graduate_view_started'
     and a.actor_id = auth.uid() and a.target_id = p_graduate_id::text;
  if not found or v_start.created_at < now() - interval '60 minutes' then
    raise exception 'view_expired';
  end if;
  if not exists (select 1 from public.graduates g where g.user_id = p_graduate_id) then
    raise exception 'not_found';
  end if;

  select jsonb_build_object(
    'started_at', v_start.created_at,
    'reason', v_start.detail ->> 'reason',
    'profile', (
      select jsonb_build_object('name', u.name, 'dept', g.dept, 'status', g.status, 'approval_status', g.approval_status,
                                'next_checkin_at', g.next_checkin_at, 'consent_at', g.consent_at)
        from public.graduates g join public.users u on u.id = g.user_id
       where g.user_id = p_graduate_id
    ),
    'latest_checkin', (
      select jsonb_build_object('status', c.status, 'stage', c.stage, 'desired_jobs', c.desired_jobs,
                                'needs', c.needs, 'created_at', c.created_at)
        from public.checkins c where c.graduate_id = p_graduate_id order by c.created_at desc limit 1
    ),
    'applications', coalesce((
      select jsonb_agg(jsonb_build_object('program_title', p.title, 'status', a.status, 'applied_at', a.applied_at,
                                          'waitlist_no', a.waitlist_no, 'confirm_due_at', a.confirm_due_at)
                       order by a.applied_at desc)
        from public.applications a join public.programs p on p.id = a.program_id
       where a.graduate_id = p_graduate_id
    ), '[]'::jsonb),
    'wishlists', coalesce((
      select jsonb_agg(jsonb_build_object('program_title', p.title, 'apply_opens_at', p.apply_opens_at)
                       order by p.apply_opens_at)
        from public.wishlists w join public.programs p on p.id = w.program_id
       where w.graduate_id = p_graduate_id
    ), '[]'::jsonb),
    'recommendations', coalesce((
      select jsonb_agg(x order by (x ->> 'score')::int desc nulls last)
        from (
          select jsonb_build_object(
                   'item_type', r.item_type,
                   'title', coalesce((select p.title from public.programs p where r.item_type = 'program' and p.id = r.item_id),
                                     (select j.company || ' · ' || j.title from public.job_postings j
                                       where r.item_type = 'job_posting' and j.id = r.item_id)),
                   'reason', r.reason, 'score', r.score) as x
            from public.recommendations r
           where r.graduate_id = p_graduate_id and r.dismissed_at is null
           order by r.score desc nulls last
           limit 10
        ) s
    ), '[]'::jsonb),
    'counseling', coalesce((
      select jsonb_agg(jsonb_build_object('scheduled_at', s.scheduled_at, 'channel', s.channel, 'status', s.status)
                       order by s.scheduled_at desc)
        from (select * from public.counseling_sessions s where s.graduate_id = p_graduate_id
               order by s.scheduled_at desc nulls last limit 10) s
    ), '[]'::jsonb),
    'employments', coalesce((
      select jsonb_agg(jsonb_build_object('company', e.company, 'job_title', e.job_title, 'start_date', e.start_date,
                                          'verified', e.verified_at is not null, 'end_date', e.end_date)
                       order by e.created_at desc)
        from public.employments e where e.graduate_id = p_graduate_id
    ), '[]'::jsonb),
    'notifications', coalesce((
      select jsonb_agg(jsonb_build_object('type', n.type, 'channel', n.channel, 'status', n.status,
                                          'created_at', n.created_at, 'read_at', n.read_at)
                       order by n.created_at desc)
        from (select * from public.notifications n where n.user_id = p_graduate_id
               order by n.created_at desc limit 20) n
    ), '[]'::jsonb)
  ) into v_out;

  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (auth.uid(), 'graduate_view_read', p_graduate_id::text, jsonb_build_object('view_id', p_view_id));
  return v_out;
end;
$$;

-- ═════════════ 12. 연간 운영 캘린더 ═════════════

-- 캘린더 저장 (관리자). 형식: {"items": [{"key", "periods": [{"start": "MM-DD", "end": "MM-DD"}], "day_of_month"?, "note"}]}
-- 8가지 key가 모두 한 번씩 있어야 한다. 날짜 모양만 여기서 보고, 달력에 있는 날짜인지는 서버 액션이 본다.
create function public.set_annual_calendar(p_value jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_keys text[] := array['degree_conferral', 'hiring_season', 'apply_peak', 'half_report', 'followup_close',
                         'year_end_pause', 'quarterly', 'monthly'];
  v_item jsonb;
  v_period jsonb;
  v_seen text[] := '{}';
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_value is null or jsonb_typeof(p_value -> 'items') is distinct from 'array' then
    raise exception 'invalid_input';
  end if;
  for v_item in select * from jsonb_array_elements(p_value -> 'items') loop
    if not (coalesce(v_item ->> 'key', '') = any (v_keys)) or v_item ->> 'key' = any (v_seen)
       or jsonb_typeof(v_item -> 'periods') is distinct from 'array'
       or char_length(coalesce(v_item ->> 'note', '')) > 200 then
      raise exception 'invalid_input' using detail = coalesce(v_item ->> 'key', '');
    end if;
    v_seen := v_seen || (v_item ->> 'key');
    for v_period in select * from jsonb_array_elements(v_item -> 'periods') loop
      if coalesce(v_period ->> 'start', '') !~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
         or coalesce(v_period ->> 'end', '') !~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' then
        raise exception 'invalid_input' using detail = v_item ->> 'key';
      end if;
    end loop;
    if v_item ? 'day_of_month' and coalesce((v_item ->> 'day_of_month')::int, 0) not between 1 and 28 then
      raise exception 'invalid_input' using detail = v_item ->> 'key';
    end if;
  end loop;
  if cardinality(v_seen) <> cardinality(v_keys) then
    raise exception 'invalid_input' using detail = 'missing';
  end if;
  insert into public.settings (key, value, description)
  values ('ops.annual_calendar', p_value, '연간 운영 캘린더')
  on conflict (key) do update set value = excluded.value
  where public.settings.value is distinct from excluded.value;
  return p_value;
end;
$$;

-- 연말연시 체크인 요청 중단 기간인가 (한국 날짜 기준). 기간이 해를 넘으면(12-24 ~ 01-03) 두 쪽을 본다.
create function public.checkin_reminders_paused(p_now timestamptz default now())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(bool_or(
           case when p ->> 'start' <= p ->> 'end'
                then d between p ->> 'start' and p ->> 'end'
                else d >= p ->> 'start' or d <= p ->> 'end'
           end), false)
    from (select to_char(p_now at time zone 'Asia/Seoul', 'MM-DD') as d) today
    cross join lateral jsonb_array_elements(coalesce(public.get_setting('ops.annual_calendar') -> 'items', '[]'::jsonb)) i
    cross join lateral jsonb_array_elements(coalesce(i -> 'periods', '[]'::jsonb)) p
   where i ->> 'key' = 'year_end_pause'
$$;

-- 리마인드 예약 (20261215005000_notify_jobs.sql와 같고, 연말연시 중단 기간이면 0건). 중단이 끝난 첫날 밀린 대상을 한 번에 예약한다.
create or replace function public.enqueue_checkin_reminders(p_now timestamptz default now())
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
  if public.checkin_reminders_paused(p_now) then
    return 0;
  end if;
  for r in select * from public.checkin_reminder_targets(p_now) loop
    perform public.enqueue_notification(
      r.graduate_id, r.type, r.target_id, jsonb_build_object('cycle_days', r.cycle_days), p_now
    );
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- ═════════════ 함수 실행 권한 ═════════════

revoke all on function
  public.site_status(),
  public.set_maintenance_mode(text, text, timestamptz),
  public.applications_block_in_maintenance(),
  public.admin_system_status(),
  public.admin_mail_queue(text, int),
  public.admin_bounced_addresses(int),
  public.requeue_notification(uuid),
  public.queue_poll(),
  public.purge_expired_invites(timestamptz),
  public.admin_changelog(int),
  public.upsert_changelog_entry(text, date, text, text),
  public.admin_notification_templates(),
  public.upsert_notification_template(text, text, text),
  public.delete_notification_template(text),
  public.notification_template_overrides(),
  public.admin_notice_banners(),
  public.upsert_notice_banner(uuid, text, text, text, timestamptz, timestamptz),
  public.delete_notice_banner(uuid),
  public.active_notice_banners(),
  public.start_graduate_view(text, text),
  public.admin_graduate_view(uuid, bigint),
  public.set_annual_calendar(jsonb),
  public.checkin_reminders_paused(timestamptz)
from public, anon, authenticated;

-- 예외: 점검 안내는 로그인 전에도 보여야 한다
grant execute on function public.site_status() to anon, authenticated, service_role;

-- 로그인한 사용자 (안에서 역할을 다시 확인)
grant execute on function
  public.set_maintenance_mode(text, text, timestamptz),
  public.admin_system_status(),
  public.admin_mail_queue(text, int),
  public.admin_bounced_addresses(int),
  public.requeue_notification(uuid),
  public.queue_poll(),
  public.admin_changelog(int),
  public.upsert_changelog_entry(text, date, text, text),
  public.admin_notification_templates(),
  public.upsert_notification_template(text, text, text),
  public.delete_notification_template(text),
  public.admin_notice_banners(),
  public.upsert_notice_banner(uuid, text, text, text, timestamptz, timestamptz),
  public.delete_notice_banner(uuid),
  public.active_notice_banners(),
  public.start_graduate_view(text, text),
  public.admin_graduate_view(uuid, bigint),
  public.set_annual_calendar(jsonb)
to authenticated;

-- 서버(예약 작업·발송기)
grant execute on function
  public.purge_expired_invites(timestamptz),
  public.notification_template_overrides(),
  public.checkin_reminders_paused(timestamptz)
to service_role;
