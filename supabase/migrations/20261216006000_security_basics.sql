-- E25 보안 기본: 설계서 "개인정보와 보안 > 보안 기능" 표의 MVP 항목 중 DB에 두는 것
--
--  1. 로그인 5회 실패 15분 잠금, 본인 확인 3회 실패 10분 잠금: auth_lockouts + auth_guard_check / auth_guard_fail / auth_guard_reset
--     (service_role 전용. 서버 액션이 lib/security/login-guard.ts로 부른다)
--  2. 세션: 역할을 JWT에 넣는 Custom Access Token Hook (custom_access_token_hook). proxy가 무활동 시간을 역할별로 고른다
--  3. 계정당 요청 속도 제한: rate_limit_counters + check_rate_limit, 비정상 요청 기록: security_events
--  4. 화면 노출 최소화: 연락처 전체 보기는 reveal_graduate_contact(20261216004000)가 이미 함. 여기에는 없음
--  5. 내보내기 통제: record_export (관리자만, 사유 필수, 감사 로그)
--  6. 증빙 파일 비공개 저장: 버킷 proofs(20261216003000)에 상담사 읽기 정책 (담당 상담사, 그 이의 신청을 다루는 운영 상담사)
--  7. 탈퇴: delete_my_account. 익명화는 purge_expired_data와 같은 anonymize_graduates를 쓴다
--
-- 이름은 설계서 "API와 DB 함수" 표의 delete_my_account 말고는 모두 임의로 정했다.
-- 숫자는 settings의 security.* 키에서 읽는다(설계서 숫자 + 임의 값은 설명에 표시).

-- ═════════════ 설정값 ═════════════

insert into public.settings (key, value, description) values
  ('security.login_lock', '{"max_failures": 5, "lock_minutes": 15, "window_minutes": 15}'::jsonb,
   '로그인 실패 잠금: window_minutes분 안에 max_failures번 실패하면 lock_minutes분 잠금 (설계서 5회·15분, window_minutes는 임의 값)'),
  ('security.identity_lock', '{"max_failures": 3, "lock_minutes": 10, "window_minutes": 10}'::jsonb,
   '가입 본인 확인(학번+이름+생년월일) 실패 잠금 (설계서 3회·10분, window_minutes는 임의 값)'),
  ('security.rate_limits', '{
     "default":    {"limit": 30, "window_seconds": 60},
     "apply":      {"limit": 10, "window_seconds": 60},
     "wishlist":   {"limit": 30, "window_seconds": 60},
     "checkin":    {"limit": 10, "window_seconds": 60},
     "counseling": {"limit": 10, "window_seconds": 60},
     "employment": {"limit": 5,  "window_seconds": 60},
     "upload":     {"limit": 10, "window_seconds": 600},
     "export":     {"limit": 10, "window_seconds": 3600},
     "account":    {"limit": 5,  "window_seconds": 600}
   }'::jsonb,
   '계정당 요청 속도 제한(고정 창). 서버 액션이 check_rate_limit(action)으로 부른다. 없는 action은 default (숫자는 모두 임의 값)'),
  ('security.open_burst', '{"after_open_seconds": 300, "min_requests": 5}'::jsonb,
   '신청 오픈 뒤 after_open_seconds초 안에 같은 창에서 min_requests번 이상 요청하면 security_events에 기록 (자동 차단은 확장, 임의 값)'),
  ('security.export_reason', '{"min_length": 2, "max_length": 200}'::jsonb,
   '내보내기 사유 길이 (임의 값)')
on conflict (key) do nothing;

-- ═════════════ 1. 로그인·본인 확인 실패 잠금 ═════════════
-- 열쇠(key)는 소문자로 바꾼 뒤 SHA-256으로만 저장한다(이메일·학번을 이 표에 남기지 않음).
--   login: 로그인 이메일 / identity: 'user:<uid>'와 'student:<학번>' 두 열쇠 (lib/security/login-guard.ts)

create table public.auth_lockouts (
  kind text not null check (kind in ('login', 'identity')),
  key_hash text not null,
  failures int not null default 0 check (failures >= 0),
  window_started_at timestamptz,
  locked_until timestamptz,
  updated_at timestamptz not null default now(),
  primary key (kind, key_hash)
);
create index auth_lockouts_updated_idx on public.auth_lockouts (updated_at);

-- 보안 이벤트: 속도 제한 초과, 오픈 직후 반복 요청, 잠금. 관리자만 읽는다.
-- user_id에는 외래 키를 걸지 않는다(감사 로그와 같은 이유).
create table public.security_events (
  id bigint generated always as identity primary key,
  user_id uuid,
  -- rate_limited(속도 제한 초과) open_burst(오픈 직후 반복 요청) login_locked(로그인 잠금) identity_locked(본인 확인 잠금)
  kind text not null check (kind in ('rate_limited', 'open_burst', 'login_locked', 'identity_locked')),
  action text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index security_events_kind_idx on public.security_events (kind, created_at desc);
create index security_events_user_idx on public.security_events (user_id, created_at desc);

create table public.rate_limit_counters (
  user_id uuid not null references public.users (id) on delete cascade,
  action text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (user_id, action, window_start)
);

alter table public.auth_lockouts enable row level security;
alter table public.security_events enable row level security;
alter table public.rate_limit_counters enable row level security;
revoke all on table public.auth_lockouts, public.security_events, public.rate_limit_counters from anon, authenticated;

grant select on public.security_events to authenticated;
create policy security_events_select_admin on public.security_events
  for select to authenticated
  using ((select public.is_admin()));

create function public.auth_guard_key_hash(p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(pg_catalog.sha256(convert_to(lower(btrim(coalesce(p_key, ''))), 'UTF8')), 'hex')
$$;

-- 잠금 설정 읽기 (kind별 settings 키)
create function public.auth_guard_config(p_kind text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  if p_kind = 'login' then
    v := public.get_setting('security.login_lock');
    return coalesce(v, '{}'::jsonb) || jsonb_build_object(
      'max_failures', coalesce((v ->> 'max_failures')::int, 5),
      'lock_minutes', coalesce((v ->> 'lock_minutes')::int, 15),
      'window_minutes', coalesce((v ->> 'window_minutes')::int, 15));
  elsif p_kind = 'identity' then
    v := public.get_setting('security.identity_lock');
    return coalesce(v, '{}'::jsonb) || jsonb_build_object(
      'max_failures', coalesce((v ->> 'max_failures')::int, 3),
      'lock_minutes', coalesce((v ->> 'lock_minutes')::int, 10),
      'window_minutes', coalesce((v ->> 'window_minutes')::int, 10));
  end if;
  raise exception 'invalid_input' using detail = 'kind';
end;
$$;

create function public.auth_guard_status_json(p_row public.auth_lockouts, p_max int, p_now timestamptz, p_window_minutes int)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case
    when p_row.locked_until is not null and p_row.locked_until > p_now then
      jsonb_build_object(
        'locked', true,
        'locked_until', p_row.locked_until,
        'retry_after_seconds', ceil(extract(epoch from (p_row.locked_until - p_now)))::int,
        'remaining', 0)
    else
      jsonb_build_object(
        'locked', false,
        'locked_until', null,
        'retry_after_seconds', 0,
        'remaining', greatest(p_max - case
          when p_row.window_started_at is null
            or p_row.window_started_at < p_now - pg_catalog.make_interval(mins => p_window_minutes) then 0
          else coalesce(p_row.failures, 0) end, 0))
  end
$$;

-- auth_guard_check(kind, key): 잠겨 있는지 본다. 로그인·본인 확인을 시도하기 전에 부른다.
-- 반환: {locked, locked_until, retry_after_seconds, remaining(잠기기까지 남은 실패 횟수)}
-- service_role 전용 (서버 액션이 service role 클라이언트로 부른다)
create function public.auth_guard_check(p_kind text, p_key text, p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cfg jsonb := public.auth_guard_config(p_kind);
  v_row public.auth_lockouts;
begin
  if btrim(coalesce(p_key, '')) = '' then
    raise exception 'invalid_input' using detail = 'key';
  end if;
  select * into v_row from public.auth_lockouts
   where kind = p_kind and key_hash = public.auth_guard_key_hash(p_key);
  return public.auth_guard_status_json(v_row, (v_cfg ->> 'max_failures')::int, p_now, (v_cfg ->> 'window_minutes')::int);
end;
$$;

-- auth_guard_fail(kind, key): 실패 한 번을 기록한다.
--   - 이미 잠겨 있으면 세지 않고 잠금 상태를 돌려준다.
--   - 마지막 창(window_minutes)이 지났으면 1부터 다시 센다.
--   - max_failures번째 실패에서 lock_minutes분 잠그고, 횟수를 0으로 돌린다. security_events에 기록한다.
-- 반환: auth_guard_check와 같은 모양
create function public.auth_guard_fail(p_kind text, p_key text, p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cfg jsonb := public.auth_guard_config(p_kind);
  v_max int := (v_cfg ->> 'max_failures')::int;
  v_window int := (v_cfg ->> 'window_minutes')::int;
  v_hash text;
  v_row public.auth_lockouts;
begin
  if btrim(coalesce(p_key, '')) = '' then
    raise exception 'invalid_input' using detail = 'key';
  end if;
  v_hash := public.auth_guard_key_hash(p_key);

  insert into public.auth_lockouts (kind, key_hash) values (p_kind, v_hash)
  on conflict (kind, key_hash) do nothing;
  select * into v_row from public.auth_lockouts where kind = p_kind and key_hash = v_hash for update;

  if v_row.locked_until is not null and v_row.locked_until > p_now then
    return public.auth_guard_status_json(v_row, v_max, p_now, v_window);
  end if;

  if v_row.window_started_at is null or v_row.window_started_at < p_now - pg_catalog.make_interval(mins => v_window) then
    v_row.failures := 1;
    v_row.window_started_at := p_now;
  else
    v_row.failures := v_row.failures + 1;
  end if;
  v_row.locked_until := null;

  if v_row.failures >= v_max then
    v_row.locked_until := p_now + pg_catalog.make_interval(mins => (v_cfg ->> 'lock_minutes')::int);
    v_row.failures := 0;
    v_row.window_started_at := null;
    insert into public.security_events (user_id, kind, action, detail)
    values (
      case when p_kind = 'identity' and p_key like 'user:%'
           and substr(p_key, 6) ~ '^[0-9a-fA-F-]{36}$' then substr(p_key, 6)::uuid end,
      p_kind || '_locked',
      p_kind,
      jsonb_build_object('key_hash', left(v_hash, 16), 'locked_until', v_row.locked_until));
  end if;

  update public.auth_lockouts
     set failures = v_row.failures,
         window_started_at = v_row.window_started_at,
         locked_until = v_row.locked_until,
         updated_at = p_now
   where kind = p_kind and key_hash = v_hash;

  return public.auth_guard_status_json(v_row, v_max, p_now, v_window);
end;
$$;

-- auth_guard_reset(kind, key): 성공하면 실패 기록을 지운다. 잠겨 있는 동안에는 지우지 않는다(잠금을 풀 수 없게).
-- 반환: 지웠으면 true
create function public.auth_guard_reset(p_kind text, p_key text, p_now timestamptz default now())
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  perform public.auth_guard_config(p_kind);
  delete from public.auth_lockouts
   where kind = p_kind
     and key_hash = public.auth_guard_key_hash(p_key)
     and (locked_until is null or locked_until <= p_now);
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- ═════════════ 2. 세션: 역할 클레임 (Custom Access Token Hook) ═════════════
-- Supabase 대시보드 Authentication > Hooks > Customize Access Token에 public.custom_access_token_hook을 등록한다.
-- 액세스 토큰에 user_role(graduate / counselor / admin)을 넣는다. 비활성 계정이면 넣지 않는다.
-- proxy(lib/supabase/proxy.ts)가 이 값으로 무활동 로그아웃 시간(졸업생 30일, 상담사·관리자 8시간)을 고른다.
-- 이 클레임은 화면 분기용이다. 권한은 지금처럼 RLS·RPC가 public.users로 판단한다.
create function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims jsonb := coalesce(event -> 'claims', '{}'::jsonb);
  v_role text;
begin
  if (event ->> 'user_id') ~ '^[0-9a-fA-F-]{36}$' then
    select u.role into v_role from public.users u where u.id = (event ->> 'user_id')::uuid and u.is_active;
  end if;
  if v_role is null then
    v_claims := v_claims - 'user_role';
  else
    v_claims := jsonb_set(v_claims, '{user_role}', to_jsonb(v_role));
  end if;
  return jsonb_set(coalesce(event, '{}'::jsonb), '{claims}', v_claims);
end;
$$;

-- ═════════════ 3. 계정당 요청 속도 제한 ═════════════

-- 내부용: (사용자, action)의 고정 창 카운터를 하나 올린다. 테스트에서 시각을 정하려고 p_now를 받는다.
-- 반환: {allowed, count, limit, remaining, window_seconds, reset_at}
create function public.rate_limit_hit(p_user_id uuid, p_action text, p_subject text, p_now timestamptz)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_limits jsonb := coalesce(public.get_setting('security.rate_limits'), '{}'::jsonb);
  v_cfg jsonb;
  v_limit int;
  v_win int;
  v_window timestamptz;
  v_count int;
  v_burst jsonb := coalesce(public.get_setting('security.open_burst'), '{}'::jsonb);
  v_opens timestamptz;
  v_since numeric;
begin
  if p_user_id is null then
    raise exception 'not_authenticated';
  end if;
  if p_action is null or p_action !~ '^[a-z][a-z_]{0,39}$' then
    raise exception 'invalid_input' using detail = 'action';
  end if;
  v_cfg := coalesce(v_limits -> p_action, v_limits -> 'default', '{"limit": 30, "window_seconds": 60}'::jsonb);
  v_limit := greatest(coalesce((v_cfg ->> 'limit')::int, 30), 1);
  v_win := greatest(coalesce((v_cfg ->> 'window_seconds')::int, 60), 1);
  v_window := to_timestamp(floor(extract(epoch from p_now) / v_win) * v_win);

  delete from public.rate_limit_counters
   where user_id = p_user_id and action = p_action and window_start < v_window;

  insert into public.rate_limit_counters as c (user_id, action, window_start, count)
  values (p_user_id, p_action, v_window, 1)
  on conflict (user_id, action, window_start) do update set count = c.count + 1
  returning c.count into v_count;

  -- 창마다 처음 넘었을 때 한 번만 기록
  if v_count = v_limit + 1 then
    insert into public.security_events (user_id, kind, action, detail)
    values (p_user_id, 'rate_limited', p_action,
            jsonb_build_object('subject', p_subject, 'limit', v_limit, 'window_seconds', v_win, 'window_start', v_window));
  end if;

  -- 오픈 직후 비정상적으로 빠른 반복 요청 (대상이 프로그램 id일 때). 창마다 기준 횟수에 닿을 때 한 번 기록
  if p_subject ~ '^[0-9a-fA-F-]{36}$' and v_count = greatest(coalesce((v_burst ->> 'min_requests')::int, 5), 1) then
    select p.apply_opens_at into v_opens from public.programs p where p.id = p_subject::uuid;
    if v_opens is not null then
      v_since := extract(epoch from (p_now - v_opens));
      if v_since >= 0 and v_since < coalesce((v_burst ->> 'after_open_seconds')::int, 300) then
        insert into public.security_events (user_id, kind, action, detail)
        values (p_user_id, 'open_burst', p_action,
                jsonb_build_object('program_id', p_subject, 'count', v_count, 'seconds_after_open', floor(v_since)::int,
                                   'window_seconds', v_win));
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'allowed', v_count <= v_limit,
    'count', v_count,
    'limit', v_limit,
    'remaining', greatest(v_limit - v_count, 0),
    'window_seconds', v_win,
    'reset_at', v_window + pg_catalog.make_interval(secs => v_win));
end;
$$;

-- check_rate_limit(action, subject): 로그인한 사용자 본인의 카운터를 올리고 허용 여부를 돌려준다.
-- 상태를 바꾸는 서버 액션(신청·취소·체크인·상담 예약·업로드 등)이 RPC를 부르기 전에 부른다 (lib/security/rate-limit.ts).
-- subject: 대상 id(예: 프로그램 id). 프로그램 id면 오픈 직후 반복 요청을 기록한다.
-- 반환: {allowed, count, limit, remaining, window_seconds, reset_at}. 넘었어도 오류를 던지지 않는다(기록이 롤백되지 않게).
-- 오류: not_authenticated, invalid_input
create function public.check_rate_limit(p_action text, p_subject text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.users u where u.id = auth.uid()) then
    raise exception 'not_authenticated';
  end if;
  return public.rate_limit_hit(auth.uid(), p_action, p_subject, now());
end;
$$;

-- ═════════════ 4. 연락처 전체 보기 ═════════════
-- reveal_graduate_contact(20261216004000_staff_core_screens.sql)가 이미 한다(담당 상담사·관리자, 감사 로그 contact_viewed).
-- 가림 함수는 lib/security/mask.ts.

-- ═════════════ 5. 내보내기 기록 ═════════════
-- CSV 내보내기는 관리자만, 사유 필수, 감사 로그 기록 (설계서 "내보내기 통제").
-- 내보내기 서버 액션(export_report)이 파일을 만들기 전에 부르고, 돌려받은 exported_by_name·exported_at을
-- 파일 머리에 넣는다 (lib/security/export.ts).
-- p_kind: 보고서 종류(영문 소문자·밑줄), p_row_count: 행 수, p_params: 기간·학과 같은 조건
-- 반환: {audit_id, exported_by, exported_by_name, exported_at}
-- 오류: not_authenticated, forbidden, invalid_input(detail: kind / reason_required / reason_too_long / reason_html)
create function public.record_export(p_kind text, p_reason text, p_row_count int default null, p_params jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cfg jsonb := coalesce(public.get_setting('security.export_reason'), '{}'::jsonb);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_id bigint;
  v_at timestamptz := now();
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_kind is null or p_kind !~ '^[a-z][a-z0-9_]{0,39}$' then
    raise exception 'invalid_input' using detail = 'kind';
  end if;
  if char_length(v_reason) < coalesce((v_cfg ->> 'min_length')::int, 2) then
    raise exception 'invalid_input' using detail = 'reason_required';
  end if;
  if char_length(v_reason) > coalesce((v_cfg ->> 'max_length')::int, 200) then
    raise exception 'invalid_input' using detail = 'reason_too_long';
  end if;
  if public.staff_text_has_html(v_reason) then
    raise exception 'invalid_input' using detail = 'reason_html';
  end if;

  select u.name into v_name from public.users u where u.id = auth.uid();
  insert into public.audit_logs (actor_id, action, target_id, detail, created_at)
  values (auth.uid(), 'export', p_kind,
          jsonb_build_object('reason', v_reason, 'row_count', p_row_count, 'params', coalesce(p_params, '{}'::jsonb)),
          v_at)
  returning id into v_id;

  return jsonb_build_object('audit_id', v_id, 'exported_by', auth.uid(), 'exported_by_name', v_name, 'exported_at', v_at);
end;
$$;

-- ═════════════ 6. 증빙 파일 저장소 (버킷 proofs) ═════════════
-- 버킷 proofs(비공개, 10MB, PDF·이미지)와 본인 올리기·읽기 정책은 20261216003000_graduate_support.sql에 있다.
-- 여기서는 상담사 읽기 정책만 더한다. 정책은 OR로 합쳐지므로 본인 읽기는 그대로다.
-- 경로: 취업 증빙 <졸업생 uid>/employment/<id>.<확장자>, 불참 이의 증빙 <졸업생 uid>/appeals/<id>.<확장자>
-- DB(employments.proof_file_url, appeals.file_url)에는 URL이 아니라 이 경로를 넣는다.
-- 열람은 사용자 세션으로 만든 10분 서명 URL로만 한다 (lib/security/evidence.ts). 서명 URL을 만들 때도 이 정책이 적용된다.

-- 경로 첫 폴더의 졸업생 uid (정해진 모양이 아니면 null)
create function public.proof_owner(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(employment|appeals)/[A-Za-z0-9-]{1,64}\.(pdf|jpg|jpeg|png|webp|heic|heif)$'
      then split_part(p_name, '/', 1)::uuid
  end
$$;

-- 상담사가 이 증빙 파일을 읽을 수 있는가 (본인 읽기는 proofs_select_own 정책)
--   - 담당 상담사: 그 졸업생의 증빙 전부 (취업 확인·이의 신청 처리)
--   - 그 파일을 붙인 이의 신청을 다룰 수 있는 사람: 불참 제한 이의 신청은 can_handle_penalty(관리자·담당·운영 상담사),
--     신청 건 이의 신청은 그 프로그램 운영 상담사
create function public.proof_readable_by_staff(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select
       public.is_assigned_counselor(o)
       or exists (
         select 1
           from public.appeals a
           left join public.penalties pe on pe.id = a.penalty_id
           left join public.applications ap on ap.id = coalesce(a.application_id, pe.application_id)
          where a.graduate_id = o
            and a.file_url = p_name
            and (
              (a.penalty_id is not null and public.can_handle_penalty(a.penalty_id))
              or (a.application_id is not null and public.is_program_operator(ap.program_id))
            )
       )
     from (select public.proof_owner(p_name) as o) x
     where x.o is not null),
    false)
$$;

create policy proofs_select_staff on storage.objects
  for select to authenticated
  using (
    bucket_id = 'proofs'
    and public.proof_readable_by_staff(name)
  );

-- 수정·삭제 정책은 두지 않는다(올린 증빙은 바꿀 수 없음). 탈퇴 때는 서버(service role)가 Storage API로 지운다.

-- ═════════════ 7. 탈퇴 ═════════════

-- 개인 식별 정보 파기 (purge_expired_data와 delete_my_account가 함께 쓴다). 내부용.
--   이름·이메일·학번·연락처·생년월일(명단 행)과 자유 입력(체크인 메모, 상담 메모, 이의 신청 사유, 증빙 파일 경로)을 지우고
--   학과·학위·졸업일, 체크인 선택 답, 신청·참여·취업 회사, 이벤트는 통계용으로 남긴다.
-- 반환: auth 스키마를 고치지 못했을 때의 오류 문구(없으면 null)
create function public.anonymize_graduates(p_ids uuid[])
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := coalesce(p_ids, '{}');
  v_student_nos text[];
  v_auth_error text;
begin
  if cardinality(v_ids) = 0 then
    return null;
  end if;

  select coalesce(array_agg(g.student_no), '{}') into v_student_nos
    from public.graduates g
   where g.user_id = any (v_ids) and g.student_no not like 'purged:%';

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
  delete from public.rate_limit_counters c where c.user_id = any (v_ids);

  -- 로그인 계정의 식별 정보. auth 스키마 권한이 없는 환경이면 public 쪽 파기는 그대로 두고 오류 문구를 돌려준다.
  begin
    update auth.users au set email = null, raw_user_meta_data = '{}'::jsonb where au.id = any (v_ids);
    if pg_catalog.to_regclass('auth.identities') is not null then
      execute 'update auth.identities set identity_data = ''{}''::jsonb where user_id = any ($1)' using v_ids;
    end if;
  exception when others then
    v_auth_error := sqlerrm;
  end;
  return v_auth_error;
end;
$$;

-- purge_expired_data: 동작은 20261215005000_notify_jobs.sql과 같다. 파기 본문만 anonymize_graduates로 옮겼다.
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

-- delete_my_account(): 탈퇴 (설계서 "예외 상황 > 졸업생·계정 > 탈퇴 요청", "API와 DB 함수").
--   1. 진행 중 신청(접수·선발·확정·대기)을 취소한다. 취소 규칙(늦은 취소 표시, 대기자 승격)은 cancel_application과 같다.
--   2. 앞으로 있을 상담 예약을 취소하고 슬롯을 비운다. 담당 상담사에게 알린다.
--   3. 관심 담기·다음 회차 알림을 지우고, 이 졸업생에 대한 상담사 할 일을 끝낸다.
--   4. 개인 식별 정보를 지운다(anonymize_graduates, purge_expired_data와 같은 파기). 통계용 집계는 익명으로 남는다.
--   5. 감사 로그(account_deleted)를 남긴다.
-- 로그인 계정 자체(auth.users)는 서버 액션(lib/security/delete-account.ts)이 service role로 지운다(soft delete).
-- 증빙 파일도 서버 액션이 Storage API로 지운다.
-- 졸업생 계정만. 상담사·관리자 계정은 관리자가 deactivate_user로 끈다.
-- 반환: {deleted: true, already_deleted, cancelled_applications, cancelled_sessions}
-- 오류: not_authenticated, not_found, forbidden
-- 멱등: 이미 탈퇴한 계정이면 already_deleted = true를 돌려준다.
create function public.delete_my_account()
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

-- ═════════════ 함수 실행 권한 ═════════════

revoke execute on function
  public.auth_guard_key_hash(text),
  public.auth_guard_config(text),
  public.auth_guard_status_json(public.auth_lockouts, int, timestamptz, int),
  public.auth_guard_check(text, text, timestamptz),
  public.auth_guard_fail(text, text, timestamptz),
  public.auth_guard_reset(text, text, timestamptz),
  public.custom_access_token_hook(jsonb),
  public.rate_limit_hit(uuid, text, text, timestamptz),
  public.check_rate_limit(text, text),
  public.record_export(text, text, int, jsonb),
  public.proof_owner(text),
  public.proof_readable_by_staff(text),
  public.anonymize_graduates(uuid[]),
  public.delete_my_account()
from public, anon, authenticated;

-- 서버(service role) 전용: 잠금 장치, 시각을 정하는 속도 제한 본체
grant execute on function
  public.auth_guard_check(text, text, timestamptz),
  public.auth_guard_fail(text, text, timestamptz),
  public.auth_guard_reset(text, text, timestamptz),
  public.rate_limit_hit(uuid, text, text, timestamptz)
to service_role;

-- 클라이언트가 부르는 함수 (안에서 본인·역할을 다시 확인)
grant execute on function
  public.check_rate_limit(text, text),
  public.record_export(text, text, int, jsonb),
  public.delete_my_account()
to authenticated;

-- storage 정책이 부르는 도우미 (정책은 호출자 권한으로 평가된다)
grant execute on function
  public.proof_owner(text),
  public.proof_readable_by_staff(text)
to authenticated;

-- Auth 서버만 훅을 부른다
grant usage on schema public to supabase_auth_admin;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
