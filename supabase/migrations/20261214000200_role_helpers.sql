-- E2 권한 도우미 함수
--
-- RLS 정책과 RPC가 같은 판정을 쓰도록 역할 판정을 함수로 모은다.
-- - 모두 security definer + search_path 고정('')이고, 이름은 스키마까지 적는다.
-- - users.is_active = false(비활성화된 계정)이면 어떤 역할로도 판정하지 않는다.
-- - 정책 안에서는 (select public.is_admin()) 처럼 감싸서 쓰면 문장당 한 번만 계산된다.

-- 현재 로그인한 사용자의 역할 (graduate / counselor / admin). 로그인 안 했거나 비활성이면 null
create function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.role
  from public.users u
  where u.id = auth.uid()
    and u.is_active
$$;

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.current_user_role() = 'admin', false)
$$;

create function public.is_counselor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.current_user_role() = 'counselor', false)
$$;

-- 상담사 또는 관리자
create function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.current_user_role() in ('counselor', 'admin'), false)
$$;

-- 현재 사용자가 이 졸업생의 담당 상담사인가 (graduates.counselor_id 기준).
-- 담당이 바뀌면 새 담당자에게 권한이 넘어간다. 관리자는 담당 상담사로 보지 않는다(마음 상태·상담 기록 차단).
create function public.is_assigned_counselor(p_graduate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.graduates g
    where g.user_id = p_graduate_id
      and g.counselor_id = auth.uid()
  ) and public.is_counselor()
$$;

-- 현재 사용자가 이 프로그램의 운영 상담사인가 (program_operators 기준)
create function public.is_program_operator(p_program_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.program_operators po
    where po.program_id = p_program_id
      and po.counselor_id = auth.uid()
  ) and public.is_counselor()
$$;

-- 현재 사용자가 운영하는 프로그램에 이 졸업생이 신청했는가 (프로필 "이름·학과만 (신청자일 때)")
create function public.is_applicant_of_my_program(p_graduate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.applications a
    join public.program_operators po on po.program_id = a.program_id
    where a.graduate_id = p_graduate_id
      and po.counselor_id = auth.uid()
  ) and public.is_counselor()
$$;

-- 규칙 설정값 읽기. RPC(security definer) 안에서 쓰는 내부용이며, 클라이언트에는 실행 권한을 주지 않는다.
create function public.get_setting(p_key text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select s.value from public.settings s where s.key = p_key
$$;

-- 이메일 가운데를 가린다: abc@example.com → a***@example.com
create function public.mask_email(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_email is null or position('@' in p_email) = 0 then null
    else left(p_email, 1) || '***' || substr(p_email, position('@' in p_email))
  end
$$;

-- 감사 로그 남기기 (상담사·관리자). actor_id는 호출자로 고정된다.
-- 예: 연락처 전체 보기, 내보내기, 민감 정보 열람
create function public.log_audit(p_action text, p_target_id text default null, p_detail jsonb default '{}'::jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  if p_action is null or btrim(p_action) = '' then
    raise exception 'invalid_input';
  end if;
  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (auth.uid(), p_action, p_target_id, coalesce(p_detail, '{}'::jsonb));
end;
$$;

-- ───────────── 공통 트리거 ─────────────

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger graduates_set_updated_at before update on public.graduates
  for each row execute function public.set_updated_at();
create trigger programs_set_updated_at before update on public.programs
  for each row execute function public.set_updated_at();
create trigger counseling_sessions_set_updated_at before update on public.counseling_sessions
  for each row execute function public.set_updated_at();

-- graduates.status가 바뀔 때마다 status_history에 남긴다 (바꾼 주체: 본인·상담사·시스템)
create function public.record_status_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_type text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  v_type := case
    when v_actor is null then 'system'
    when v_actor = new.user_id then 'self'
    when public.is_staff() then 'counselor'
    else 'system'
  end;
  insert into public.status_history (graduate_id, from_status, to_status, actor_type, actor_id)
  values (new.user_id, case when tg_op = 'UPDATE' then old.status end, new.status, v_type, v_actor);
  return new;
end;
$$;

create trigger graduates_status_history after insert or update of status on public.graduates
  for each row execute function public.record_status_history();
