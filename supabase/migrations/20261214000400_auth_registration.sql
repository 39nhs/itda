-- E3 인증·가입: auth.users → public.users 트리거, register_graduate, save_consent, import_roster_rows
--
-- 오류는 raise exception의 메시지에 오류 코드만 넣는다 (화면이 messages/ko.json 키로 바꿔 보여 준다).
--   not_authenticated, forbidden, invalid_input, already_registered, roster_not_found, not_registered

-- ───────────── auth.users → public.users ─────────────
-- 역할은 raw_app_meta_data.role(서버·관리자만 쓸 수 있음)에서만 읽는다. 사용자가 고칠 수 있는
-- raw_user_meta_data의 role은 무시한다. 없으면 graduate.

create function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := new.raw_app_meta_data ->> 'role';
begin
  if v_role is null or v_role not in ('graduate', 'counselor', 'admin') then
    v_role := 'graduate';
  end if;
  insert into public.users (id, role, email, name)
  values (new.id, v_role, new.email, nullif(btrim(new.raw_user_meta_data ->> 'name'), ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create function public.handle_auth_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.users set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.handle_auth_user_email_change();

-- ───────────── register_graduate ─────────────
-- 가입한(로그인한) 사용자가 학번·이름·생년월일로 명단과 대조해 졸업생 정보를 만든다.
--   - 명단과 일치: 승인(approved). 학과·학위·졸업일을 명단에서 가져오고, 학과 기본 상담사를 담당으로 배정
--   - 명단에 학번이 없음(편입·학번 오타): 가입은 하되 승인 대기(pending). 결과의 code = 'roster_not_found'
--   - 명단에 학번은 있는데 이름·생년월일이 다름: 남의 학번을 차지하지 않도록 가입하지 않고
--     roster_not_found 오류 (detail = 'identity_mismatch')
--   - 다른 계정이 이미 그 학번으로 가입: already_registered (detail = 기존 계정 이메일 일부, a***@...)
--   - 같은 계정이 같은 학번으로 다시 호출: 처음 결과를 그대로 돌려준다(멱등)
-- p_birth: 'YYMMDD'(6자리) 또는 'YYYYMMDD' / 'YYYY-MM-DD'
-- p_email: 로그인 계정 이메일과 같아야 한다 (가입 화면에서 받은 값 확인용)
-- TODO(E25) 본인 확인 3회 실패 시 10분 잠금은 서버 액션의 요청 제한으로 한다 (예외를 던지면 실패 기록이 롤백되므로 DB에 두지 않음)

create function public.register_graduate(p_student_no text, p_name text, p_birth text, p_email text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_student_no text := btrim(coalesce(p_student_no, ''));
  v_name text := btrim(coalesce(p_name, ''));
  v_birth text := regexp_replace(coalesce(p_birth, ''), '[^0-9]', '', 'g');
  v_user public.users%rowtype;
  v_existing public.graduates%rowtype;
  v_other_email text;
  v_roster public.graduate_roster%rowtype;
  v_counselor uuid;
  v_approval text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if v_student_no = '' or v_name = '' or length(v_birth) not in (6, 8) then
    raise exception 'invalid_input';
  end if;

  select * into v_user from public.users where id = v_uid;
  if not found or not v_user.is_active or v_user.role <> 'graduate' then
    raise exception 'forbidden';
  end if;
  if p_email is not null and lower(btrim(p_email)) is distinct from lower(v_user.email) then
    raise exception 'invalid_input' using detail = 'email_mismatch';
  end if;

  -- 같은 계정의 재호출
  select * into v_existing from public.graduates where user_id = v_uid;
  if found then
    if v_existing.student_no = v_student_no then
      return jsonb_build_object(
        'graduate_id', v_uid,
        'approval_status', v_existing.approval_status,
        'code', case when v_existing.approval_status = 'pending' then 'roster_not_found' end,
        'counselor_id', v_existing.counselor_id
      );
    end if;
    raise exception 'already_registered';
  end if;

  -- 다른 계정이 이미 같은 학번으로 가입
  select u.email into v_other_email
  from public.graduates g join public.users u on u.id = g.user_id
  where g.student_no = v_student_no;
  if found then
    raise exception 'already_registered' using detail = coalesce(public.mask_email(v_other_email), '');
  end if;

  select * into v_roster from public.graduate_roster where student_no = v_student_no for update;
  if found then
    if v_roster.name <> v_name
       or (length(v_birth) = 6 and to_char(v_roster.birth, 'YYMMDD') <> v_birth)
       or (length(v_birth) = 8 and to_char(v_roster.birth, 'YYYYMMDD') <> v_birth) then
      raise exception 'roster_not_found' using detail = 'identity_mismatch';
    end if;
    select d.default_counselor_id into v_counselor from public.departments d where d.dept = v_roster.dept;
    v_approval := 'approved';
    insert into public.graduates (user_id, student_no, dept, degree, grad_date, counselor_id, status, approval_status)
    values (v_uid, v_student_no, v_roster.dept, v_roster.degree, v_roster.grad_date, v_counselor, 'invited', v_approval);
    update public.graduate_roster set registered_at = now() where student_no = v_student_no;
  else
    v_approval := 'pending';
    insert into public.graduates (user_id, student_no, status, approval_status)
    values (v_uid, v_student_no, 'invited', v_approval);
  end if;

  update public.users set name = v_name where id = v_uid;

  return jsonb_build_object(
    'graduate_id', v_uid,
    'approval_status', v_approval,
    'code', case when v_approval = 'pending' then 'roster_not_found' end,
    'counselor_id', v_counselor
  );
exception
  when unique_violation then
    -- 같은 학번으로 동시에 가입한 경우
    raise exception 'already_registered';
end;
$$;

-- ───────────── save_consent (이름 임의) ─────────────
-- 온보딩 3단계 동의 저장. 필수 동의 시각(consent_at)은 처음 한 번만 기록하고, 선택 항목은 덮어쓴다.
-- 선택 항목 키: notifications(알림 수신), counselor_contact(상담사 연락), mood_share(마음 상태 공유), dept_share(학과 공유)
create function public.save_consent(p_optional jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  v_row public.graduates%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_optional is null or jsonb_typeof(p_optional) <> 'object' then
    raise exception 'invalid_input';
  end if;
  for v_key in select jsonb_object_keys(p_optional) loop
    if v_key not in ('notifications', 'counselor_contact', 'mood_share', 'dept_share')
       or jsonb_typeof(p_optional -> v_key) <> 'boolean' then
      raise exception 'invalid_input';
    end if;
  end loop;

  update public.graduates
  set consent_at = coalesce(consent_at, now()),
      consent_optional = p_optional
  where user_id = v_uid
  returning * into v_row;
  if not found then
    raise exception 'not_registered';
  end if;
  return jsonb_build_object('consent_at', v_row.consent_at, 'consent_optional', v_row.consent_optional);
end;
$$;

-- ───────────── import_roster_rows (import_roster 서버 액션의 DB 쪽) ─────────────
-- 서버 액션이 CSV(학번, 이름, 생년월일, 학과, 학위, 졸업일, 이메일)를 읽어 행 배열(jsonb)로 넘긴다.
--   [{"student_no": "...", "name": "...", "birth": "2001-03-04", "dept": "...", "degree": "bachelor", "grad_date": "2026-02-20", "email": "..."}]
-- 올바른 행은 학번 기준으로 넣거나 고치고(초대·가입 기록은 유지), 오류 행은 번호(1부터)와 코드로 돌려준다.
-- 같은 파일을 다시 올려도 결과가 같다(멱등). 관리자 또는 service_role만 부를 수 있다.
-- 오류 코드: missing_student_no, missing_name, invalid_birth, missing_dept, invalid_degree, invalid_grad_date,
--   invalid_email, duplicate_in_file
create function public.import_roster_rows(p_rows jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_idx bigint;
  v_errors jsonb := '[]'::jsonb;
  v_seen text[] := '{}';
  v_inserted int := 0;
  v_updated int := 0;
  v_student_no text;
  v_name text;
  v_dept text;
  v_degree text;
  v_email text;
  v_birth date;
  v_grad date;
  v_code text;
  v_was_insert boolean;
begin
  if not public.is_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid_input';
  end if;

  for v_item, v_idx in select e.value, e.ordinality from jsonb_array_elements(p_rows) with ordinality as e loop
    v_code := null;
    v_student_no := nullif(btrim(v_item ->> 'student_no'), '');
    v_name := nullif(btrim(v_item ->> 'name'), '');
    v_dept := nullif(btrim(v_item ->> 'dept'), '');
    v_email := nullif(lower(btrim(v_item ->> 'email')), '');
    v_degree := case lower(coalesce(nullif(btrim(v_item ->> 'degree'), ''), 'bachelor'))
      when 'bachelor' then 'bachelor' when '학사' then 'bachelor'
      when 'master' then 'master' when '석사' then 'master'
      when 'doctor' then 'doctor' when '박사' then 'doctor'
    end;
    begin
      v_birth := (v_item ->> 'birth')::date;
    exception when others then
      v_birth := null;
    end;
    begin
      v_grad := (v_item ->> 'grad_date')::date;
    exception when others then
      v_grad := null;
    end;

    if v_student_no is null then v_code := 'missing_student_no';
    elsif v_name is null then v_code := 'missing_name';
    elsif v_birth is null then v_code := 'invalid_birth';
    elsif v_dept is null then v_code := 'missing_dept';
    elsif v_degree is null then v_code := 'invalid_degree';
    elsif v_grad is null then v_code := 'invalid_grad_date';
    elsif v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_code := 'invalid_email';
    elsif v_student_no = any (v_seen) then v_code := 'duplicate_in_file';
    end if;

    if v_code is not null then
      v_errors := v_errors || jsonb_build_object('row', v_idx, 'student_no', v_student_no, 'code', v_code);
      continue;
    end if;
    v_seen := v_seen || v_student_no;

    insert into public.graduate_roster as r (student_no, name, birth, dept, degree, grad_date, email, imported_at)
    values (v_student_no, v_name, v_birth, v_dept, v_degree, v_grad, v_email, now())
    on conflict (student_no) do update
      set name = excluded.name,
          birth = excluded.birth,
          dept = excluded.dept,
          degree = excluded.degree,
          grad_date = excluded.grad_date,
          email = excluded.email,
          imported_at = excluded.imported_at
    returning (xmax = 0) into v_was_insert;

    if v_was_insert then
      v_inserted := v_inserted + 1;
    else
      v_updated := v_updated + 1;
    end if;
  end loop;

  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (
    auth.uid(), 'roster_imported', null,
    jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'errors', jsonb_array_length(v_errors))
  );

  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'errors', v_errors);
end;
$$;

revoke execute on function
  public.handle_new_auth_user(),
  public.handle_auth_user_email_change(),
  public.register_graduate(text, text, text, text),
  public.save_consent(jsonb),
  public.import_roster_rows(jsonb)
from public, anon, authenticated;

grant execute on function
  public.register_graduate(text, text, text, text),
  public.save_consent(jsonb),
  public.import_roster_rows(jsonb)
to authenticated;
