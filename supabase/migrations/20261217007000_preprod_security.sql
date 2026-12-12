-- X1 실서비스 전 보안·유지보수 (설계서 "보안 기능" 표와 "시스템 유지보수 기능" 표의 "실서비스 전" 행)
--
-- 이 파일에 있는 것
--   1. 2단계 인증 정책: 기능 스위치 staff_mfa(기본 꺼짐) + settings security.mfa, staff_mfa_policy() (상담사·관리자 화면 게이트가 읽음)
--      TOTP 등록·확인은 Supabase Auth MFA가 하므로 DB에는 정책만 둔다.
--   2. 컬럼 암호화 1단계("추가 → 배포 → 정리"의 추가): graduates.phone_enc, counseling_sessions.note_enc (pgcrypto),
--      키는 Supabase Vault 비밀(기본 이름 column_encryption_key), 기능 스위치 column_encryption(기본 꺼짐).
--      평문 컬럼과 기존 RPC·화면은 그대로 둔다. 쓰기는 트리거가 암호문을 함께 채우고, 이관은 encrypt_backfill.
--      전환 순서는 docs/encryption.md.
--   3. 오류 알림: error_events + record_error_event (같은 오류가 10분 안에 5번 넘게 나면 운영 담당에게 알림 예약)
--   4. 정기 권한 점검: staff_access_review(그만둔 상담사 계정에 남은 담당·권한, 오래 로그인 안 한 스태프),
--      access_review_notify(분기 1회 관리자 알림 예약). 일정(pg_cron)은 20261217007001_preprod_security_cron.sql.
--
-- 이름(함수·테이블·컬럼·설정 키·기능 스위치·오류 코드·알림 type)은 모두 임의로 정했다. 숫자는 settings에서 읽는다.
-- 오류는 raise exception의 메시지에 오류 코드만 넣는다: forbidden, invalid_input, encryption_inactive, encryption_key_missing, decrypt_failed
-- 새 함수는 anon에게 열지 않는다.

-- ═════════════ 설정값·기능 스위치 ═════════════

insert into public.settings (key, value, description) values
  ('security.mfa', '{"reauth_minutes": 15}'::jsonb,
   '상담사·관리자 2단계 인증. 관리자 메뉴(시스템·프로그램)에 들어갈 때 마지막 OTP 확인이 reauth_minutes분보다 오래됐으면 다시 확인 (15분은 임의 값). 켜고 끄기는 기능 스위치 staff_mfa'),
  ('security.column_encryption', '{"vault_secret_name": "column_encryption_key", "batch_size": 500}'::jsonb,
   '연락처·상담 메모 컬럼 암호화. 키는 Supabase Vault 비밀 vault_secret_name(32자 이상). batch_size는 이관 한 번에 바꾸는 행 수 (이름·숫자는 임의 값). 켜고 끄기는 기능 스위치 column_encryption'),
  ('ops.error_alert', '{"window_minutes": 10, "more_than": 5, "recipient_user_ids": [], "retention_days": 30}'::jsonb,
   '오류 알림: 같은 오류가 window_minutes분 안에 more_than번을 넘으면 운영 담당에게 메일 (설계서 10분·5번 넘게). recipient_user_ids가 비면 관리자 전원. retention_days는 오류 기록 보관 일수 (임의 값)'),
  ('security.access_review', '{"inactive_days": 90}'::jsonb,
   '분기 권한 점검: 이 일수(일) 동안 로그인하지 않은 상담사·관리자를 점검 목록에 올린다 (90일은 임의 값)')
on conflict (key) do nothing;

-- 데모 때문에 2단계 인증과 컬럼 암호화는 꺼 둔다. 실서비스 전에 docs/security.md 순서대로 켠다.
insert into public.feature_flags (name, enabled) values
  ('staff_mfa', false),
  ('column_encryption', false),
  ('job.access_review', true)
on conflict (name) do nothing;

-- ═════════════ 1. 2단계 인증 정책 ═════════════

-- 상담사·관리자 화면 게이트(app/(staff)/layout.tsx → lib/security/mfa.ts)가 요청마다 읽는다.
-- 반환: {"required": 기능 스위치 staff_mfa, "reauth_minutes": settings security.mfa}
-- 정책 값일 뿐이라 로그인한 사용자면 누구나 읽는다. 졸업생은 required = false.
create function public.staff_mfa_policy()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cfg jsonb := coalesce(public.get_setting('security.mfa'), '{}'::jsonb);
begin
  if auth.uid() is null then
    raise exception 'forbidden';
  end if;
  return jsonb_build_object(
    'required', public.is_staff()
                and coalesce((select f.enabled from public.feature_flags f where f.name = 'staff_mfa'), false),
    'reauth_minutes', greatest(coalesce((v_cfg ->> 'reauth_minutes')::int, 15), 1));
end;
$$;

-- ═════════════ 2. 컬럼 암호화 (1단계: 추가) ═════════════
-- Supabase에는 pgcrypto가 extensions 스키마에 이미 있다. 로컬 PGlite는 하네스가 확장을 싣는다.
create extension if not exists pgcrypto with schema extensions;

alter table public.graduates
  add column phone_enc bytea; -- 추가(임의): phone의 pgcrypto 암호문 (컬럼 암호화 1단계, docs/encryption.md)
alter table public.counseling_sessions
  add column note_enc bytea; -- 추가(임의): note의 pgcrypto 암호문 (컬럼 암호화 1단계, docs/encryption.md)

-- 암호화 키. Vault 비밀(settings의 vault_secret_name)을 읽는다. Vault가 없거나 비밀이 없거나 32자보다 짧으면 null.
-- 키를 돌려주므로 소유자(다른 security definer 함수) 말고는 아무도 부를 수 없다.
create function public.pii_key()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_name text := coalesce(public.get_setting('security.column_encryption') ->> 'vault_secret_name', 'column_encryption_key');
  v_key text;
begin
  if pg_catalog.to_regclass('vault.decrypted_secrets') is null then
    return null;
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_key using v_name;
  if v_key is null or char_length(v_key) < 32 then
    return null;
  end if;
  return v_key;
end;
$$;

-- 지금 새로 쓰는 값을 암호화하는가: 기능 스위치 column_encryption이 켜져 있고 키가 있을 때
create function public.pii_encryption_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select f.enabled from public.feature_flags f where f.name = 'column_encryption'), false)
         and public.pii_key() is not null
$$;

-- 평문 → 암호문 (AES-256, 압축 끔: 압축 길이로 내용이 드러나지 않게). 키가 없으면 encryption_key_missing
create function public.pii_encrypt(p_plain text)
returns bytea
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  if p_plain is null then
    return null;
  end if;
  v_key := public.pii_key();
  if v_key is null then
    raise exception 'encryption_key_missing';
  end if;
  return extensions.pgp_sym_encrypt(p_plain, v_key, 'cipher-algo=aes256, compress-algo=0');
end;
$$;

-- 암호문 → 평문. 키가 없으면 encryption_key_missing, 키가 틀리거나 값이 깨졌으면 decrypt_failed
create function public.pii_decrypt(p_enc bytea)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  if p_enc is null then
    return null;
  end if;
  v_key := public.pii_key();
  if v_key is null then
    raise exception 'encryption_key_missing';
  end if;
  begin
    return extensions.pgp_sym_decrypt(p_enc, v_key);
  exception when others then
    raise exception 'decrypt_failed';
  end;
end;
$$;

-- 읽기 도우미 (2단계에서 RPC가 평문 컬럼 대신 쓴다): 암호문이 있으면 풀어서, 없으면 평문 컬럼 값.
-- 평문이 남아 있는 동안(1·2단계)은 암호문을 풀 수 없을 때도 평문으로 돌아가 화면이 깨지지 않는다.
create function public.pii_read(p_enc bytea, p_plain text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_enc is null then
    return p_plain;
  end if;
  begin
    return public.pii_decrypt(p_enc);
  exception when others then
    if p_plain is not null then
      return p_plain;
    end if;
    raise;
  end;
end;
$$;

-- 2단계에서 쓸 읽기 함수: 졸업생 연락처, 상담 메모 (권한 확인은 부르는 RPC가 이미 한다. 클라이언트에 열지 않음)
create function public.graduate_phone_of(p_graduate_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select public.pii_read(g.phone_enc, g.phone) from public.graduates g where g.user_id = p_graduate_id
$$;

create function public.counseling_note_of(p_session_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select public.pii_read(s.note_enc, s.note) from public.counseling_sessions s where s.id = p_session_id
$$;

-- 쓰기: 평문 컬럼이 바뀌면 트리거가 암호문을 함께 맞춘다 (기존 화면·RPC는 평문만 쓰므로 고치지 않아도 된다).
--   - 값이 null이 되면(파기·탈퇴) 암호문도 지운다
--   - 암호화가 꺼져 있거나 키가 없으면 암호문을 비워 둔다(오래된 암호문이 남지 않게). 켠 뒤 encrypt_backfill이 채운다
--   - 값이 그대로면(다른 컬럼만 바뀜) 있던 암호문을 둔다
create function public.graduates_phone_enc_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.phone is not distinct from old.phone and new.phone_enc is not null then
    return new;
  end if;
  if new.phone is null or not public.pii_encryption_active() then
    new.phone_enc := null;
  else
    new.phone_enc := public.pii_encrypt(new.phone);
  end if;
  return new;
end;
$$;

create function public.counseling_note_enc_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.note is not distinct from old.note and new.note_enc is not null then
    return new;
  end if;
  if new.note is null or not public.pii_encryption_active() then
    new.note_enc := null;
  else
    new.note_enc := public.pii_encrypt(new.note);
  end if;
  return new;
end;
$$;

create trigger graduates_phone_enc_sync before insert or update of phone on public.graduates
  for each row execute function public.graduates_phone_enc_sync();
create trigger counseling_sessions_note_enc_sync before insert or update of note on public.counseling_sessions
  for each row execute function public.counseling_note_enc_sync();

-- 이관(encrypt_backfill)이 암호문만 채울 때는 updated_at을 바꾸지 않는다.
-- 같은 시점의 before 트리거는 이름 순서로 돈다: *_set_updated_at 다음에 *_zz_enc_keep_updated_at이 되돌린다.
create function public.graduates_enc_keep_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.phone is not distinct from old.phone then
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

create function public.counseling_enc_keep_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.note is not distinct from old.note then
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

create trigger graduates_zz_enc_keep_updated_at before update of phone_enc on public.graduates
  for each row execute function public.graduates_enc_keep_updated_at();
create trigger counseling_sessions_zz_enc_keep_updated_at before update of note_enc on public.counseling_sessions
  for each row execute function public.counseling_enc_keep_updated_at();

-- 이관: 평문은 있는데 암호문이 없는 행을 p_batch개씩 암호화한다. 다시 불러도 이미 된 행은 건너뛴다(멱등).
-- p_target: 'graduates.phone' | 'counseling_sessions.note'
-- 반환: {"target", "processed", "remaining"}. job_runs에 encrypt_backfill로 기록한다.
-- service_role 전용 (scripts/encrypt-backfill.mjs)
create function public.encrypt_backfill(p_target text, p_batch int default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_batch int := least(greatest(coalesce(p_batch,
                   (public.get_setting('security.column_encryption') ->> 'batch_size')::int, 500), 1), 5000);
  v_started timestamptz := clock_timestamp();
  v_n int := 0;
  v_remaining int := 0;
begin
  if p_target not in ('graduates.phone', 'counseling_sessions.note') then
    raise exception 'invalid_input' using detail = 'target';
  end if;
  if not public.pii_encryption_active() then
    raise exception 'encryption_inactive';
  end if;

  if p_target = 'graduates.phone' then
    with picked as (
      select g.user_id from public.graduates g
       where g.phone is not null and g.phone_enc is null
       order by g.user_id
       limit v_batch
       for update skip locked
    )
    update public.graduates g
       set phone_enc = public.pii_encrypt(g.phone)
      from picked
     where g.user_id = picked.user_id;
    get diagnostics v_n = row_count;
    select count(*)::int into v_remaining from public.graduates g where g.phone is not null and g.phone_enc is null;
  else
    with picked as (
      select s.id from public.counseling_sessions s
       where s.note is not null and s.note_enc is null
       order by s.id
       limit v_batch
       for update skip locked
    )
    update public.counseling_sessions s
       set note_enc = public.pii_encrypt(s.note)
      from picked
     where s.id = picked.id;
    get diagnostics v_n = row_count;
    select count(*)::int into v_remaining from public.counseling_sessions s where s.note is not null and s.note_enc is null;
  end if;

  insert into public.job_runs (job_name, started_at, finished_at, processed_count, detail)
  values ('encrypt_backfill', v_started, clock_timestamp(), v_n,
          jsonb_build_object('target', p_target, 'remaining', v_remaining, 'batch', v_batch));

  return jsonb_build_object('target', p_target, 'processed', v_n, 'remaining', v_remaining);
end;
$$;

-- 이관 진행 상황. p_verify면 암호문을 풀어 평문과 다른 행 수(mismatched)도 센다(느리다).
-- 반환: {"enabled", "key_present", "active", "targets": [{"target", "plain", "encrypted", "pending", "mismatched"?}]}
-- 관리자와 service_role만. 값은 돌려주지 않고 개수만.
create function public.encryption_status(p_verify boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_targets jsonb;
  v_g_mis int;
  v_c_mis int;
begin
  if not public.is_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;

  if p_verify and public.pii_key() is not null then
    select count(*)::int into v_g_mis from public.graduates g
     where g.phone_enc is not null and public.pii_read(g.phone_enc, null) is distinct from g.phone;
    select count(*)::int into v_c_mis from public.counseling_sessions s
     where s.note_enc is not null and public.pii_read(s.note_enc, null) is distinct from s.note;
  end if;

  select jsonb_build_array(
    (select jsonb_strip_nulls(jsonb_build_object(
        'target', 'graduates.phone',
        'plain', count(*) filter (where g.phone is not null),
        'encrypted', count(*) filter (where g.phone_enc is not null),
        'pending', count(*) filter (where g.phone is not null and g.phone_enc is null),
        'mismatched', v_g_mis))
       from public.graduates g),
    (select jsonb_strip_nulls(jsonb_build_object(
        'target', 'counseling_sessions.note',
        'plain', count(*) filter (where s.note is not null),
        'encrypted', count(*) filter (where s.note_enc is not null),
        'pending', count(*) filter (where s.note is not null and s.note_enc is null),
        'mismatched', v_c_mis))
       from public.counseling_sessions s))
  into v_targets;

  return jsonb_build_object(
    'enabled', coalesce((select f.enabled from public.feature_flags f where f.name = 'column_encryption'), false),
    'key_present', public.pii_key() is not null,
    'active', public.pii_encryption_active(),
    'targets', v_targets);
end;
$$;

-- ═════════════ 3. 오류 알림 ═════════════
-- 서버 오류 기록 (Sentry DSN이 없을 때 lib/ops/error-report.ts가 쓴다). 메시지는 서버가 이메일·전화번호·숫자를 지운 뒤 보낸다.
-- 관리자만 읽는다. 보관 기간은 ops.error_alert.retention_days.
create table public.error_events (
  id bigint generated always as identity primary key,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{8,64}$'),
  source text not null check (char_length(source) between 1 and 200), -- 예: render /staff/system, action, route /api/cron/[job]
  message text not null check (char_length(message) <= 500),
  detail jsonb not null default '{}'::jsonb,
  alerted boolean not null default false, -- 이 기록에서 운영 담당 알림을 예약했는가
  created_at timestamptz not null default now()
);
create index error_events_fingerprint_idx on public.error_events (fingerprint, created_at desc);
create index error_events_created_idx on public.error_events (created_at);

alter table public.error_events enable row level security;
revoke all on table public.error_events from anon, authenticated;
grant select on public.error_events to authenticated;
create policy error_events_select_admin on public.error_events
  for select to authenticated
  using ((select public.is_admin()));

-- 오류 한 건 기록. 같은 fingerprint가 window_minutes분 안에 more_than번을 넘었고 그 창 안에 아직 알림이 없으면
-- 운영 담당(recipient_user_ids, 비면 관리자 전원)에게 ops_error_alert 알림을 예약한다. 메일은 send_due_notifications가 보낸다.
-- 반환: {"id", "count"(창 안 횟수), "alerted"(이번에 알림을 예약했는가)}
-- service_role 전용
create function public.record_error_event(
  p_fingerprint text,
  p_source text,
  p_message text,
  p_detail jsonb default '{}'::jsonb,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cfg jsonb := coalesce(public.get_setting('ops.error_alert'), '{}'::jsonb);
  v_window int := greatest(coalesce((v_cfg ->> 'window_minutes')::int, 10), 1);
  v_more_than int := greatest(coalesce((v_cfg ->> 'more_than')::int, 5), 0);
  v_retention int := greatest(coalesce((v_cfg ->> 'retention_days')::int, 30), 1);
  v_fp text := lower(btrim(coalesce(p_fingerprint, '')));
  v_source text := left(btrim(coalesce(p_source, '')), 200);
  v_id bigint;
  v_count int;
  v_first timestamptz;
  v_already boolean;
  v_alerted boolean := false;
  v_recipients uuid[];
  v_uid uuid;
  v_payload jsonb;
begin
  if v_fp !~ '^[0-9a-f]{8,64}$' or v_source = '' then
    raise exception 'invalid_input';
  end if;

  -- 같은 오류가 동시에 여러 번 들어와도 알림은 하나만
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('error_events:' || v_fp));

  insert into public.error_events (fingerprint, source, message, detail, created_at)
  values (v_fp, v_source, left(coalesce(p_message, ''), 500), coalesce(p_detail, '{}'::jsonb), p_now)
  returning id into v_id;

  select count(*)::int, min(e.created_at), coalesce(bool_or(e.alerted), false)
    into v_count, v_first, v_already
    from public.error_events e
   where e.fingerprint = v_fp
     and e.created_at > p_now - pg_catalog.make_interval(mins => v_window)
     and e.created_at <= p_now;

  if v_count > v_more_than and not v_already then
    update public.error_events set alerted = true where id = v_id;
    v_alerted := true;
    v_payload := jsonb_build_object(
      'fingerprint', v_fp, 'source', v_source, 'message', left(coalesce(p_message, ''), 200),
      'count', v_count, 'window_minutes', v_window, 'first_at', v_first, 'last_at', p_now);

    select coalesce(array_agg(u.id), '{}') into v_recipients
      from public.users u
     where u.is_active and u.role in ('counselor', 'admin')
       and u.id::text in (select jsonb_array_elements_text(coalesce(v_cfg -> 'recipient_user_ids', '[]'::jsonb)));

    if cardinality(v_recipients) = 0 then
      perform public.notify_admins('ops_error_alert', 'error:' || v_fp || ':' || v_id, v_payload);
    else
      foreach v_uid in array v_recipients loop
        perform public.enqueue_notification(v_uid, 'ops_error_alert', 'error:' || v_fp || ':' || v_id, v_payload);
      end loop;
    end if;
  end if;

  -- 오래된 기록 정리 (한 번에 조금씩)
  delete from public.error_events e
   where e.id in (select x.id from public.error_events x
                   where x.created_at < p_now - pg_catalog.make_interval(days => v_retention)
                   order by x.created_at limit 200);

  return jsonb_build_object('id', v_id, 'count', v_count, 'alerted', v_alerted);
end;
$$;

-- ═════════════ 4. 정기 권한 점검 ═════════════
-- 분기 1회 권한 점검 보고 (설계서 "정기 점검": 그만둔 상담사 계정 비활성화).
--   deactivated_with_access: 비활성화했는데 아직 담당 졸업생·운영 프로그램·학과 기본 상담사·열린 할 일·다가올 상담이 남은 계정
--   inactive_staff: 활성 상담사·관리자 중 inactive_days일 넘게 로그인하지 않은 계정(한 번도 안 했으면 만든 지 그만큼 지난 계정)
-- 반환: {"generated_at", "inactive_days", "deactivated_with_access": [...], "inactive_staff": [...], "active_staff_count", "active_admin_count"}
-- 관리자가 화면에서 열면 감사 로그(access_review_viewed). service_role(예약 작업)도 부른다.
create function public.staff_access_review(p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_days int := greatest(coalesce((public.get_setting('security.access_review') ->> 'inactive_days')::int, 90), 1);
  v_cut timestamptz := p_now - pg_catalog.make_interval(days => v_days);
  v_deactivated jsonb;
  v_inactive jsonb;
  v_staff int;
  v_admins int;
begin
  if not public.is_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;

  select coalesce(jsonb_agg(x order by x ->> 'name'), '[]'::jsonb) into v_deactivated
  from (
    select jsonb_build_object(
      'user_id', u.id, 'name', u.name, 'email', u.email, 'role', u.role,
      'assigned_graduates', (select count(*) from public.graduates g where g.counselor_id = u.id),
      'operated_programs', (select count(*) from public.program_operators o where o.counselor_id = u.id),
      'default_departments', (select count(*) from public.departments d where d.default_counselor_id = u.id),
      'open_tasks', (select count(*) from public.counselor_tasks t where t.counselor_id = u.id and t.done_at is null),
      'upcoming_sessions', (select count(*) from public.counseling_sessions s
                             where s.counselor_id = u.id and s.status = 'booked' and s.scheduled_at > p_now)
    ) as x
    from public.users u
    where not u.is_active and u.role in ('counselor', 'admin')
  ) t
  where (x ->> 'assigned_graduates')::int + (x ->> 'operated_programs')::int + (x ->> 'default_departments')::int
        + (x ->> 'open_tasks')::int + (x ->> 'upcoming_sessions')::int > 0;

  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', u.id, 'name', u.name, 'email', u.email, 'role', u.role,
           'last_sign_in_at', au.last_sign_in_at, 'created_at', u.created_at,
           'assigned_graduates', (select count(*) from public.graduates g where g.counselor_id = u.id))
         order by au.last_sign_in_at nulls first, u.name), '[]'::jsonb)
    into v_inactive
    from public.users u
    left join auth.users au on au.id = u.id
   where u.is_active and u.role in ('counselor', 'admin')
     and coalesce(au.last_sign_in_at, u.created_at) < v_cut;

  select count(*) filter (where u.role in ('counselor', 'admin')), count(*) filter (where u.role = 'admin')
    into v_staff, v_admins
    from public.users u where u.is_active;

  if auth.uid() is not null then
    perform public.log_audit('access_review_viewed', null, jsonb_build_object(
      'deactivated_with_access', jsonb_array_length(v_deactivated),
      'inactive_staff', jsonb_array_length(v_inactive),
      'inactive_days', v_days));
  end if;

  return jsonb_build_object(
    'generated_at', p_now,
    'inactive_days', v_days,
    'deactivated_with_access', v_deactivated,
    'inactive_staff', v_inactive,
    'active_staff_count', v_staff,
    'active_admin_count', v_admins);
end;
$$;

-- 분기 점검 알림 예약 (pg_cron이 분기 첫날 부른다). 관리자 전원에게 access_review_due를 분기당 한 번만.
-- 기능 스위치 job.access_review가 꺼져 있으면 건너뛴다. job_runs에 access_review로 기록한다.
-- 반환: {"quarter", "notified", "deactivated_with_access", "inactive_staff"} 또는 {"skipped": "job_disabled"}
-- service_role 전용
create function public.access_review_notify(p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_started timestamptz := clock_timestamp();
  v_local timestamp := p_now at time zone 'Asia/Seoul';
  v_quarter text := to_char(v_local, 'YYYY') || '-Q' || to_char(v_local, 'Q');
  v_review jsonb;
  v_n int;
  v_payload jsonb;
begin
  -- 실행 권한은 service_role과 소유자(pg_cron)에게만 있다(아래 grant).
  if not public.job_enabled('access_review') then
    return jsonb_build_object('skipped', 'job_disabled');
  end if;
  if coalesce(auth.role(), '') <> 'service_role' then
    -- pg_cron(JWT 없음)에서 부를 때: staff_access_review의 권한 확인을 통과하도록 이 트랜잭션 안에서만
    perform pg_catalog.set_config('request.jwt.claims', '{"role": "service_role"}', true);
  end if;

  v_review := public.staff_access_review(p_now);
  v_payload := jsonb_build_object(
    'quarter', v_quarter,
    'deactivated_with_access', jsonb_array_length(v_review -> 'deactivated_with_access'),
    'inactive_staff', jsonb_array_length(v_review -> 'inactive_staff'),
    'inactive_days', v_review -> 'inactive_days');
  v_n := public.notify_admins('access_review_due', 'access_review:' || v_quarter, v_payload);

  insert into public.job_runs (job_name, started_at, finished_at, processed_count, detail)
  values ('access_review', v_started, clock_timestamp(), v_n, v_payload);

  return v_payload || jsonb_build_object('notified', v_n);
end;
$$;

-- ═════════════ 실행 권한 ═════════════

revoke all on function
  public.staff_mfa_policy(),
  public.pii_key(),
  public.pii_encryption_active(),
  public.pii_encrypt(text),
  public.pii_decrypt(bytea),
  public.pii_read(bytea, text),
  public.graduate_phone_of(uuid),
  public.counseling_note_of(uuid),
  public.graduates_phone_enc_sync(),
  public.counseling_note_enc_sync(),
  public.graduates_enc_keep_updated_at(),
  public.counseling_enc_keep_updated_at(),
  public.encrypt_backfill(text, int),
  public.encryption_status(boolean),
  public.record_error_event(text, text, text, jsonb, timestamptz),
  public.staff_access_review(timestamptz),
  public.access_review_notify(timestamptz)
from public, anon, authenticated;

-- 키·암호화 도우미(pii_*, *_of)와 트리거 함수는 소유자(다른 security definer 함수·트리거) 말고는 부르지 못한다.
-- service_role도 막는다: 키는 DB 밖으로 나가지 않는다.
revoke all on function
  public.pii_key(),
  public.pii_encryption_active(),
  public.pii_encrypt(text),
  public.pii_decrypt(bytea),
  public.pii_read(bytea, text),
  public.graduate_phone_of(uuid),
  public.counseling_note_of(uuid),
  public.graduates_phone_enc_sync(),
  public.counseling_note_enc_sync(),
  public.graduates_enc_keep_updated_at(),
  public.counseling_enc_keep_updated_at()
from service_role;

grant execute on function public.staff_mfa_policy() to authenticated;
grant execute on function public.encryption_status(boolean), public.staff_access_review(timestamptz) to authenticated, service_role;
grant execute on function
  public.encrypt_backfill(text, int),
  public.record_error_event(text, text, text, jsonb, timestamptz),
  public.access_review_notify(timestamptz)
to service_role;
