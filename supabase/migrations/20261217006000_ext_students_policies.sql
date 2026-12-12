-- 확장 X3 재학생 연계 · X8 외부 지원사업 연계 (설계서 "재학생(4학년) 단계 연계", "외부 지원사업 연계")
--
-- X3 재학생 연계 (기능 스위치 'students', 기본 꺼짐 — 설계서 결정 항목 "4학년 재학생도 가입 대상에 넣을지"가 미정)
--   - graduate_roster.roster_kind: 명단 구분 칸 (graduate 졸업생 / student 재학생). 같은 학번으로 다시 올리면 구분만 바뀐다.
--   - graduates.status에 'pre_graduate'(예비 졸업생)를 더한다. 라이프사이클의 "초대됨" 앞 상태.
--   - 재학생 명단으로 가입하면(register_graduate) 트리거가 상태를 예비 졸업생으로 바꾸고 담당 배정을 미룬다.
--   - submit_career_check(outcome): 졸업 1개월 전 진로 확인 체크인. 취업 확정 → 취업 등록 화면, 미확정 → 담당 상담사 배정.
--   - students_lifecycle(now): 예약 작업. 진로 확인 요청 알림, 학위수여일 계정 전환(활동 중 + 30일 리마인드 시작),
--     졸업 후 환영 메일과 추천 프로그램 3개.
--   - my_pre_graduate_status(): 졸업생 화면(홈 카드·진로 확인 화면)용 읽기.
--   - import_roster_with_kind(rows): 명단 업로드. import_roster_rows를 감싸 구분 칸을 받는다.
-- X8 외부 지원사업 연계
--   - policies 테이블(제도, 소관, 자가진단 질문, 안내 방식, 지역, 마지막 확인 날짜, 공식 링크).
--     자격 요건·금액은 관리자가 공고를 보고 details에 데이터로만 넣는다. 이 파일과 시드에는 행을 넣지 않는다.
--   - upsert_policy(data), mark_policy_checked(id): 관리자 등록·수정·확인 완료.
--   - policies_review_check(now): 예약 작업. 마지막 확인 뒤 90일이 지나면 관리자에게 갱신 알림.
--
-- 다른 파일의 함수를 바꾸는 곳 (create or replace, 앞 내용을 그대로 두고 더하기만 함)
--   is_valid_status_transition: 예비 졸업생 → 활동 중(학위수여일 전환), 취업 확인 대기 → 예비 졸업생(반려)
--   compute_next_checkin_at: 전환한 날을 마지막 체크인처럼 본다(재학생 때 체크인으로 바로 리마인드가 가지 않게)
--   job_kind, invoke_job_function: 새 예약 작업 2개
--
-- 오류 코드: not_authenticated, forbidden, not_registered, feature_disabled, not_pre_graduate, not_open,
--   invalid_input(detail = 칸 이름), not_found

-- ═════════════════════════════ 0. 기능 스위치·설정값 ═════════════════════════════

insert into public.feature_flags (name, enabled) values
  ('students', false),
  ('job.students_lifecycle', true),
  ('job.policies_review_check', true)
on conflict (name) do nothing;

insert into public.settings (key, value, description) values
  ('students.career_check_months', '1'::jsonb,
   '학위수여일 몇 개월 전에 진로 확인 체크인을 요청하는지 (설계서 "졸업 1개월 전")'),
  ('students.welcome_recommendations', '3'::jsonb,
   '졸업 후 첫 달 환영 메일에 넣는 추천 프로그램 수 (설계서 "추천 프로그램 3개")'),
  ('students.assign_contact_days', '7'::jsonb,
   '진로 미확정 재학생을 배정한 뒤 상담사 "다음 연락" 할 일 기한(일) (임의 값)'),
  ('students.counseling_center', '{"name": "교내 학생상담센터", "phone": null, "url": null}'::jsonb,
   '재학생 기간 마음 상태 도움 안내에서 먼저 보여 주는 교내 학생상담센터. TODO(결정 필요) 부서명·연락처 확인 (임의 값)'),
  ('policies.review_days', '90'::jsonb,
   '외부 지원사업 마지막 확인 뒤 며칠이 지나면 관리자에게 갱신 알림 (설계서 90일)')
on conflict (key) do nothing;

-- 기능 스위치 읽기 (행이 없으면 꺼짐)
create function public.feature_enabled(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select f.enabled from public.feature_flags f where f.name = p_name), false)
$$;

-- ═════════════════════════════ 1. 스키마 ═════════════════════════════

-- 명단 구분 칸 (추가 임의): graduate(졸업생) / student(재학생 4학년)
alter table public.graduate_roster
  add column roster_kind text not null default 'graduate' check (roster_kind in ('graduate', 'student'));

-- 라이프사이클에 예비 졸업생(pre_graduate)을 더한다 (설계서: "초대됨" 앞에 "예비 졸업생" 상태가 하나 더 생긴다)
alter table public.graduates drop constraint graduates_status_check;
alter table public.graduates add constraint graduates_status_check check (
  status in ('pre_graduate', 'invited', 'active', 'resting', 'interviewing', 'lost_contact', 'pending_employment', 'employed', 'closed')
);

-- 재학생 단계 기록 (추가 테이블, 이름 임의). 졸업생당 1행.
create table public.pre_graduate_checks (
  graduate_id uuid primary key references public.graduates (user_id) on delete cascade,
  requested_at timestamptz, -- 진로 확인 요청 알림을 예약한 시각
  -- employed(취업 확정) / undecided(아직 정하는 중)
  outcome text check (outcome in ('employed', 'undecided')),
  answered_at timestamptz,
  converted_at timestamptz, -- 학위수여일 계정 전환 시각
  welcomed_at timestamptz, -- 환영 메일 예약 시각
  updated_at timestamptz not null default now()
);

alter table public.pre_graduate_checks enable row level security;
revoke all on table public.pre_graduate_checks from anon, authenticated;
grant select on public.pre_graduate_checks to authenticated;
create policy pre_graduate_checks_select_self on public.pre_graduate_checks
  for select to authenticated using (graduate_id = (select auth.uid()));
create policy pre_graduate_checks_select_staff on public.pre_graduate_checks
  for select to authenticated
  using ((select public.is_admin()) or (select public.is_assigned_counselor(graduate_id)));

-- 외부 지원사업 (설계서 "외부 지원사업 연계" 표). 행은 관리자가 화면에서 넣는다.
create table public.policies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100), -- 제도
  agency text not null check (char_length(agency) between 1 and 100), -- 소관
  -- 자가진단 질문 [{"text": "...", "expect": "yes"|"no"}] 최대 5개 (개수는 임의 값)
  questions jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) <= 5),
  -- 안내 방식: counselor_referral(상담사가 확인 후 고용센터 연결) / recommend_badge(추천 카드에 "훈련비 지원 가능" 표시)
  --   resting_priority(체크인 "쉬는 중" 응답자에게 우선 안내) / region_list(지역 필터로 목록 표시)
  guide_mode text not null check (guide_mode in ('counselor_referral', 'recommend_badge', 'resting_priority', 'region_list')),
  -- 지역 (빈 배열 = 전국). 코드는 체크인 희망 지역과 같다 (daegu_gyeongbuk, capital, other). 임의
  regions text[] not null default '{}' check (regions <@ array['daegu_gyeongbuk', 'capital', 'other']::text[]),
  details text check (char_length(details) <= 2000), -- 추가(임의): 지원 내용·자격 요건 요약. 공고를 보고 관리자가 입력
  last_checked_at date not null, -- 마지막 확인 날짜 (한국 날짜)
  official_url text not null check (official_url ~ '^https?://[^\s]+$' and char_length(official_url) <= 500), -- 공식 링크
  active boolean not null default true, -- 추가(임의): 끄면 졸업생 화면에서 숨김
  review_notified_at timestamptz, -- 추가(임의): 갱신 알림을 보낸 시각 (확인 완료하면 비움)
  updated_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index policies_active_idx on public.policies (guide_mode) where active;

alter table public.policies enable row level security;
revoke all on table public.policies from anon, authenticated;
grant select on public.policies to authenticated;
-- 로그인한 사람은 켜진 제도를 읽는다. 관리자는 꺼진 것도 읽는다. 쓰기는 RPC(upsert_policy)로만.
create policy policies_select_active on public.policies
  for select to authenticated using (active or (select public.is_admin()));

-- ═════════════════════════════ 2. 라이프사이클 (다른 파일 함수 갱신) ═════════════════════════════

-- 20261215003000_graduate_backend.sql과 같고 두 칸을 더한다.
--   예비 졸업생 → 활동 중 (학위수여일 계정 전환)
--   취업 확인 대기 → 예비 졸업생 (재학 중 취업 등록을 상담사가 반려)
-- 예비 졸업생 → 종결·취업 확인 대기는 앞 규칙("어느 상태든")이 이미 허용한다.
create or replace function public.is_valid_status_transition(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_from is not distinct from p_to
    or p_from is null
    or p_to = 'closed'
    or p_to = 'pending_employment'
    or (p_from, p_to) in (
      ('invited', 'active'),
      ('active', 'resting'), ('active', 'interviewing'), ('active', 'lost_contact'),
      ('resting', 'active'),
      ('interviewing', 'active'),
      ('lost_contact', 'active'),
      ('pending_employment', 'employed'), ('pending_employment', 'invited'), ('pending_employment', 'active'),
      ('pending_employment', 'resting'), ('pending_employment', 'interviewing'), ('pending_employment', 'lost_contact'),
      ('employed', 'active'),
      ('closed', 'active'),
      -- X3 재학생 연계
      ('pre_graduate', 'active'),
      ('pending_employment', 'pre_graduate')
    )
$$;

-- 20261215003000_graduate_backend.sql과 같고, 기준 시각에 "예비 졸업생 → 활동 중" 전환 시각을 더한다.
-- (전환한 날부터 30일 리마인드가 시작되게. 재학생 때 체크인을 기준으로 하면 전환 직후 바로 리마인드가 간다)
create or replace function public.compute_next_checkin_at(p_graduate_id uuid, p_status text)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_base timestamptz;
  v_checkin_status text;
  v_converted timestamptz;
begin
  if p_status not in ('active', 'resting', 'interviewing', 'lost_contact') then
    return null;
  end if;
  select c.created_at, c.status into v_base, v_checkin_status
  from public.checkins c where c.graduate_id = p_graduate_id
  order by c.created_at desc limit 1;
  select max(h.created_at) into v_converted
  from public.status_history h
  where h.graduate_id = p_graduate_id and h.from_status = 'pre_graduate' and h.to_status = 'active';
  if v_converted is not null and (v_base is null or v_converted > v_base) then
    v_base := v_converted;
    v_checkin_status := null;
  end if;
  if v_base is null then
    select coalesce(g.consent_at, g.created_at) into v_base from public.graduates g where g.user_id = p_graduate_id;
  end if;
  return v_base + make_interval(days => public.checkin_cycle_days(p_status, v_checkin_status));
end;
$$;

-- ═════════════════════════════ 3. 재학생 가입·명단 ═════════════════════════════

-- 재학생 명단으로 가입하면(register_graduate가 '초대됨'으로 넣음) 예비 졸업생으로 바꾸고 담당 배정을 미룬다
-- (담당은 졸업 1개월 전 진로 확인에서 미확정이면 배정). 학위수여일이 이미 지났으면 그대로 졸업생으로 둔다.
-- 기능 스위치가 꺼져 있으면 재학생 명단으로는 가입할 수 없다 (roster_not_found, detail = students_disabled).
create function public.graduates_pre_graduate_on_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'invited' and exists (
    select 1 from public.graduate_roster r where r.student_no = new.student_no and r.roster_kind = 'student'
  ) then
    if not public.feature_enabled('students') then
      raise exception 'roster_not_found' using detail = 'students_disabled';
    end if;
    if new.grad_date is null or new.grad_date > (now() at time zone 'Asia/Seoul')::date then
      new.status := 'pre_graduate';
      new.counselor_id := null;
    end if;
  end if;
  return new;
end;
$$;

create trigger graduates_pre_graduate_on_insert before insert on public.graduates
  for each row execute function public.graduates_pre_graduate_on_insert();

-- 명단을 같은 학번으로 다시 올리면(재학생 → 졸업생 명단) 예비 졸업생 계정의 학과·학위·학위수여일을 맞춘다.
-- 계정은 학번으로 하나만 있으므로(graduates.student_no 유니크) 중복 계정이 생기지 않는다.
create function public.graduate_roster_sync_pre_graduate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.graduates g
  set dept = new.dept, degree = new.degree, grad_date = new.grad_date
  where g.student_no = new.student_no
    and g.status = 'pre_graduate'
    and (g.dept, g.degree, g.grad_date) is distinct from (new.dept, new.degree, new.grad_date);
  return null;
end;
$$;

create trigger graduate_roster_sync_pre_graduate after update of dept, degree, grad_date on public.graduate_roster
  for each row execute function public.graduate_roster_sync_pre_graduate();

-- 명단 업로드 (import_roster 서버 액션). import_roster_rows와 같은 행 배열에 roster_kind(구분) 칸을 더 받는다.
--   roster_kind: 'graduate'|'졸업생'|빈 값 → graduate, 'student'|'재학생' → student
--   재학생 행은 기능 스위치 'students'가 켜져 있어야 한다 (아니면 오류 행 students_disabled).
-- 오류 행 번호는 넘긴 배열 기준(1부터)이다. 반환은 import_roster_rows와 같다: {inserted, updated, errors}
create function public.import_roster_with_kind(p_rows jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_idx bigint;
  v_kind text;
  v_raw text;
  v_enabled boolean := public.feature_enabled('students');
  v_pass jsonb := '[]'::jsonb;
  v_map bigint[] := '{}';
  v_kinds text[] := '{}';
  v_errors jsonb := '[]'::jsonb;
  v_res jsonb;
  v_err jsonb;
  v_failed bigint[] := '{}';
  i int;
begin
  if not public.is_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid_input';
  end if;

  for v_item, v_idx in select e.value, e.ordinality from jsonb_array_elements(p_rows) with ordinality as e loop
    v_raw := lower(btrim(coalesce(v_item ->> 'roster_kind', '')));
    v_kind := case
      when v_raw in ('', 'graduate', '졸업생', '졸업') then 'graduate'
      when v_raw in ('student', '재학생', '재학') then 'student'
    end;
    if v_kind is null then
      v_errors := v_errors || jsonb_build_object('row', v_idx, 'student_no', nullif(btrim(v_item ->> 'student_no'), ''), 'code', 'invalid_roster_kind');
      continue;
    end if;
    if v_kind = 'student' and not v_enabled then
      v_errors := v_errors || jsonb_build_object('row', v_idx, 'student_no', nullif(btrim(v_item ->> 'student_no'), ''), 'code', 'students_disabled');
      continue;
    end if;
    v_pass := v_pass || jsonb_build_array(v_item - 'roster_kind');
    v_map := v_map || v_idx;
    v_kinds := v_kinds || v_kind;
  end loop;

  v_res := public.import_roster_rows(v_pass);

  for v_err in select value from jsonb_array_elements(coalesce(v_res -> 'errors', '[]'::jsonb)) loop
    v_failed := v_failed || (v_err ->> 'row')::bigint;
    v_errors := v_errors || jsonb_set(v_err, '{row}', to_jsonb(v_map[(v_err ->> 'row')::int]));
  end loop;

  for i in 1 .. coalesce(array_length(v_map, 1), 0) loop
    if not (i::bigint = any (v_failed)) then
      update public.graduate_roster r
      set roster_kind = v_kinds[i]
      where r.student_no = btrim(v_pass -> (i - 1) ->> 'student_no')
        and r.roster_kind is distinct from v_kinds[i];
    end if;
  end loop;

  select coalesce(jsonb_agg(e order by (e ->> 'row')::bigint), '[]'::jsonb) into v_errors
  from jsonb_array_elements(v_errors) e;

  return jsonb_build_object(
    'inserted', coalesce((v_res ->> 'inserted')::int, 0),
    'updated', coalesce((v_res ->> 'updated')::int, 0),
    'errors', v_errors,
    'students', (select count(*) from unnest(v_kinds) k where k = 'student')
  );
end;
$$;

-- ═════════════════════════════ 4. 재학생 화면 RPC ═════════════════════════════

-- 진로 확인 체크인을 할 수 있는 날짜인가 (학위수여일 N개월 전부터)
create function public.career_check_open(p_grad_date date, p_now timestamptz default now())
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_grad_date is not null
    and (p_now at time zone 'Asia/Seoul')::date
        >= (p_grad_date - make_interval(months => coalesce((public.get_setting('students.career_check_months'))::text::int, 1)))::date
$$;

-- 졸업생 화면용: 재학생 연계 상태. 예비 졸업생이 아니면 {pre_graduate: false}
create function public.my_pre_graduate_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  g public.graduates%rowtype;
  c public.pre_graduate_checks%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into g from public.graduates where user_id = v_uid;
  if not found then
    raise exception 'not_registered';
  end if;
  select * into c from public.pre_graduate_checks where graduate_id = v_uid;
  return jsonb_build_object(
    'enabled', public.feature_enabled('students'),
    'pre_graduate', g.status = 'pre_graduate',
    'status', g.status,
    'grad_date', g.grad_date,
    'career_check_open', public.career_check_open(g.grad_date),
    'career_check_opens_on', (g.grad_date - make_interval(months => coalesce((public.get_setting('students.career_check_months'))::text::int, 1)))::date,
    'outcome', c.outcome,
    'answered_at', c.answered_at,
    'counseling_center', public.get_setting('students.counseling_center')
  );
end;
$$;

-- 졸업 1개월 전 진로 확인 체크인 (설계서 "재학생(4학년) 단계 연계" 표).
--   employed(취업 확정) → next_step = report_employment (취업 등록 화면으로)
--   undecided(미확정) → 담당 상담사 배정(학과 기본 상담사) + "다음 연락" 할 일 + 담당(없으면 관리자)에게 알림
-- 같은 답을 다시 보내도 결과가 같다(멱등). 답을 바꾸면 새 답으로 처리하되, 이미 배정한 담당은 그대로 둔다.
create function public.submit_career_check(p_outcome text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  v_prev text;
  v_counselor uuid;
  v_days int := coalesce((public.get_setting('students.assign_contact_days'))::text::int, 7);
begin
  g := public.require_graduate_self();
  if not public.feature_enabled('students') then
    raise exception 'feature_disabled' using detail = 'students';
  end if;
  if g.status <> 'pre_graduate' then
    raise exception 'not_pre_graduate';
  end if;
  if p_outcome is null or p_outcome not in ('employed', 'undecided') then
    raise exception 'invalid_input' using detail = 'outcome';
  end if;
  if not public.career_check_open(g.grad_date) then
    raise exception 'not_open';
  end if;

  select outcome into v_prev from public.pre_graduate_checks where graduate_id = g.user_id for update;
  insert into public.pre_graduate_checks as pc (graduate_id, outcome, answered_at, updated_at)
  values (g.user_id, p_outcome, now(), now())
  on conflict (graduate_id) do update
    set outcome = excluded.outcome,
        answered_at = case when pc.outcome is distinct from excluded.outcome then excluded.answered_at else pc.answered_at end,
        updated_at = excluded.updated_at;

  if p_outcome = 'undecided' then
    v_counselor := public.ensure_graduate_counselor(g.user_id);
    if v_prev is distinct from 'undecided' then
      perform public.add_counselor_task(g.user_id, 'next_contact', now() + make_interval(days => v_days));
      perform public.notify_graduate_staff(
        g.user_id, 'pre_graduate_assigned', 'pre_graduate:' || g.user_id::text,
        jsonb_build_object('graduate_id', g.user_id, 'grad_date', g.grad_date, 'dept', g.dept)
      );
      perform public.log_event('pre_graduate_career_check', g.user_id, jsonb_build_object('outcome', p_outcome));
    end if;
  elsif v_prev is distinct from 'employed' then
    perform public.log_event('pre_graduate_career_check', g.user_id, jsonb_build_object('outcome', p_outcome));
  end if;

  select counselor_id into v_counselor from public.graduates where user_id = g.user_id;
  return jsonb_build_object(
    'outcome', p_outcome,
    'next_step', case when p_outcome = 'employed' then 'report_employment' else 'counseling' end,
    'counselor_assigned', v_counselor is not null
  );
end;
$$;

-- ═════════════════════════════ 5. 예약 작업: 재학생 단계 ═════════════════════════════

-- 예약 작업 students_lifecycle (매일 03:40 KST, 임의 값). 반환 {processed, career_check_requested, converted, welcomed}
--  1) [기능 스위치 students가 켜졌을 때] 학위수여일 N개월 전이 된 예비 졸업생에게 진로 확인 요청 알림 (한 번만)
--  2) 학위수여일이 된 예비 졸업생을 활동 중으로 바꾸고(같은 계정, 다시 가입할 필요 없음) 30일 리마인드를 시작한다.
--     담당 상담사가 없으면 학과 기본 상담사를 배정하고 추천을 새로 계산한다.
--     (스위치를 끈 뒤에도 이미 가입한 예비 졸업생이 갇히지 않도록 이 단계는 스위치와 상관없이 돈다)
--  3) 전환한 계정에 환영 메일과 추천 프로그램 3개 (한 번만)
create function public.students_lifecycle(p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (p_now at time zone 'Asia/Seoul')::date;
  v_limit int := coalesce((public.get_setting('students.welcome_recommendations'))::text::int, 3);
  r record;
  v_requested int := 0;
  v_converted int := 0;
  v_welcomed int := 0;
  v_recs jsonb;
begin
  -- 1) 진로 확인 요청
  if public.feature_enabled('students') then
    for r in
      select g.user_id, g.grad_date
      from public.graduates g
      left join public.pre_graduate_checks pc on pc.graduate_id = g.user_id
      where g.status = 'pre_graduate'
        and g.grad_date > v_today
        and public.career_check_open(g.grad_date, p_now)
        and pc.requested_at is null
        and pc.outcome is null
    loop
      perform public.enqueue_notification(
        r.user_id, 'pre_graduate_career_check', 'career_check:' || r.user_id::text,
        jsonb_build_object('grad_date', r.grad_date), p_now, 'email'
      );
      insert into public.pre_graduate_checks as pc (graduate_id, requested_at, updated_at)
      values (r.user_id, p_now, p_now)
      on conflict (graduate_id) do update set requested_at = excluded.requested_at, updated_at = excluded.updated_at;
      v_requested := v_requested + 1;
    end loop;
  end if;

  -- 2) 학위수여일 계정 전환
  for r in
    select g.user_id from public.graduates g
    where g.status = 'pre_graduate' and g.grad_date is not null and g.grad_date <= v_today
    for update
  loop
    update public.graduates set status = 'active' where user_id = r.user_id and status = 'pre_graduate';
    -- 전환 이력(status_history)이 생긴 뒤 다시 계산해야 전환한 날이 기준이 된다
    update public.graduates set next_checkin_at = public.compute_next_checkin_at(r.user_id, 'active')
    where user_id = r.user_id;
    perform public.ensure_graduate_counselor(r.user_id);
    insert into public.pre_graduate_checks as pc (graduate_id, converted_at, updated_at)
    values (r.user_id, p_now, p_now)
    on conflict (graduate_id) do update set converted_at = coalesce(pc.converted_at, excluded.converted_at), updated_at = excluded.updated_at;
    perform public.refresh_recommendations_at(r.user_id, p_now);
    perform public.log_event('pre_graduate_converted', r.user_id, '{}'::jsonb);
    v_converted := v_converted + 1;
  end loop;

  -- 3) 환영 메일 + 추천 프로그램
  for r in
    select pc.graduate_id from public.pre_graduate_checks pc
    join public.graduates g on g.user_id = pc.graduate_id
    where pc.converted_at is not null and pc.welcomed_at is null and g.status <> 'closed'
  loop
    select coalesce(jsonb_agg(jsonb_build_object('program_id', x.id, 'title', x.title) order by x.rank), '[]'::jsonb)
      into v_recs
    from (
      select p.id, p.title, rec.rank
      from public.recommendations rec
      join public.programs p on p.id = rec.item_id
      where rec.graduate_id = r.graduate_id and rec.item_type = 'program'
        and rec.rank is not null and rec.dismissed_at is null
      order by rec.rank
      limit v_limit
    ) x;
    perform public.enqueue_notification(
      r.graduate_id, 'graduate_welcome', 'welcome:' || r.graduate_id::text,
      jsonb_build_object('programs', v_recs), p_now, 'email'
    );
    update public.pre_graduate_checks set welcomed_at = p_now, updated_at = p_now where graduate_id = r.graduate_id;
    v_welcomed := v_welcomed + 1;
  end loop;

  return jsonb_build_object(
    'processed', v_requested + v_converted + v_welcomed,
    'career_check_requested', v_requested,
    'converted', v_converted,
    'welcomed', v_welcomed
  );
end;
$$;

-- ═════════════════════════════ 6. 외부 지원사업 RPC ═════════════════════════════

-- 제도 등록·수정 (관리자). p_data: {id?, name, agency, questions[], guide_mode, regions[], details?, last_checked_at,
--   official_url, active?}. id가 있고 행이 없으면 그 id로 만든다(폼이 미리 만든 id → 두 번 보내도 한 행).
-- 오류: invalid_input(detail = 칸 이름)
create function public.upsert_policy(p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_data ->> 'name', ''));
  v_agency text := btrim(coalesce(p_data ->> 'agency', ''));
  v_mode text := p_data ->> 'guide_mode';
  v_url text := btrim(coalesce(p_data ->> 'official_url', ''));
  v_details text := nullif(btrim(coalesce(p_data ->> 'details', '')), '');
  v_questions jsonb := coalesce(p_data -> 'questions', '[]'::jsonb);
  v_regions text[];
  v_checked date;
  v_active boolean := coalesce((p_data ->> 'active')::boolean, true);
  q jsonb;
  v_clean jsonb := '[]'::jsonb;
  v_row public.policies%rowtype;
  v_existed boolean;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_input';
  end if;
  begin
    v_id := nullif(p_data ->> 'id', '')::uuid;
  exception when others then
    raise exception 'invalid_input' using detail = 'id';
  end;
  if char_length(v_name) not between 1 and 100 then raise exception 'invalid_input' using detail = 'name'; end if;
  if char_length(v_agency) not between 1 and 100 then raise exception 'invalid_input' using detail = 'agency'; end if;
  if v_mode is null or v_mode not in ('counselor_referral', 'recommend_badge', 'resting_priority', 'region_list') then
    raise exception 'invalid_input' using detail = 'guide_mode';
  end if;
  if v_url !~ '^https?://[^\s]+$' or char_length(v_url) > 500 then
    raise exception 'invalid_input' using detail = 'official_url';
  end if;
  if v_details is not null and char_length(v_details) > 2000 then
    raise exception 'invalid_input' using detail = 'details';
  end if;
  begin
    v_checked := (p_data ->> 'last_checked_at')::date;
  exception when others then
    v_checked := null;
  end;
  if v_checked is null or v_checked > (now() at time zone 'Asia/Seoul')::date then
    raise exception 'invalid_input' using detail = 'last_checked_at';
  end if;
  if jsonb_typeof(v_questions) <> 'array' or jsonb_array_length(v_questions) > 5 then
    raise exception 'invalid_input' using detail = 'questions';
  end if;
  for q in select value from jsonb_array_elements(v_questions) loop
    if jsonb_typeof(q) <> 'object'
       or char_length(btrim(coalesce(q ->> 'text', ''))) not between 1 and 200
       or coalesce(q ->> 'expect', '') not in ('yes', 'no') then
      raise exception 'invalid_input' using detail = 'questions';
    end if;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object('text', btrim(q ->> 'text'), 'expect', q ->> 'expect'));
  end loop;
  if p_data ? 'regions' and jsonb_typeof(p_data -> 'regions') <> 'array' then
    raise exception 'invalid_input' using detail = 'regions';
  end if;
  v_regions := coalesce(array(select distinct jsonb_array_elements_text(coalesce(p_data -> 'regions', '[]'::jsonb)) order by 1), '{}');
  if not (v_regions <@ array['daegu_gyeongbuk', 'capital', 'other']::text[]) then
    raise exception 'invalid_input' using detail = 'regions';
  end if;

  v_existed := v_id is not null and exists (select 1 from public.policies where id = v_id);
  if v_existed then
    update public.policies p
    set name = v_name, agency = v_agency, questions = v_clean, guide_mode = v_mode, regions = v_regions,
        details = v_details, official_url = v_url, active = v_active,
        review_notified_at = case when v_checked > p.last_checked_at then null else p.review_notified_at end,
        last_checked_at = v_checked,
        updated_by = auth.uid(), updated_at = now()
    where p.id = v_id
    returning * into v_row;
  else
    insert into public.policies (id, name, agency, questions, guide_mode, regions, details, last_checked_at, official_url, active, updated_by)
    values (coalesce(v_id, gen_random_uuid()), v_name, v_agency, v_clean, v_mode, v_regions, v_details, v_checked, v_url, v_active, auth.uid())
    returning * into v_row;
  end if;

  perform public.log_audit(case when v_existed then 'policy_updated' else 'policy_created' end, v_row.id::text,
    jsonb_build_object('name', v_row.name, 'active', v_row.active));
  return to_jsonb(v_row);
end;
$$;

-- 확인 완료 (관리자): 마지막 확인 날짜를 오늘(한국 날짜)로. 같은 날 다시 눌러도 결과가 같다.
create function public.mark_policy_checked(p_policy_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.policies%rowtype;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  update public.policies p
  set last_checked_at = v_today,
      review_notified_at = null,
      updated_by = auth.uid(),
      updated_at = case when p.last_checked_at = v_today then p.updated_at else now() end
  where p.id = p_policy_id
  returning * into v_row;
  if not found then
    raise exception 'not_found';
  end if;
  perform public.log_audit('policy_checked', v_row.id::text, jsonb_build_object('last_checked_at', v_row.last_checked_at));
  return to_jsonb(v_row);
end;
$$;

-- 예약 작업 policies_review_check (매일 09:10 KST, 임의 값). 켜진 제도 중 마지막 확인 뒤 policies.review_days(90일)가
-- 지난 것을 관리자 전원에게 알린다. 확인 날짜 하나에 한 번만(target에 날짜를 넣음). 반환: 알린 제도 수
create function public.policies_review_check(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_days int := coalesce((public.get_setting('policies.review_days'))::text::int, 90);
  v_today date := (p_now at time zone 'Asia/Seoul')::date;
  r record;
  n int := 0;
begin
  for r in
    select p.id, p.name, p.agency, p.last_checked_at
    from public.policies p
    where p.active
      and p.last_checked_at + v_days <= v_today
      and p.review_notified_at is null
    for update
  loop
    perform public.notify_admins(
      'policy_review_due',
      'policy_review:' || r.id::text || ':' || r.last_checked_at::text,
      jsonb_build_object('policy_id', r.id, 'policy_name', r.name, 'agency', r.agency,
                         'last_checked_at', r.last_checked_at, 'review_days', v_days)
    );
    update public.policies set review_notified_at = p_now where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ═════════════════════════════ 7. 예약 작업 틀 (20261215005000_notify_jobs.sql 함수 갱신) ═════════════════════════════

-- 같은 목록에 X3 students_lifecycle, X8 policies_review_check(둘 다 sql)를 더한다. lib/jobs/registry.ts와 같이 고친다.
create or replace function public.job_kind(p_job_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_job_name in ('expire_confirmations', 'recompute_risk', 'purge_expired_data', 'update_lifecycle', 'crisis_followup_check',
                        'extend_counselor_slots', 'students_lifecycle', 'policies_review_check')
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

-- ═════════════════════════════ 8. 실행 권한 ═════════════════════════════
-- 새 함수는 기본으로 PUBLIC에 열리므로 모두 거둔 뒤 필요한 것만 준다. anon에게는 열지 않는다.
revoke execute on function
  public.feature_enabled(text),
  public.graduates_pre_graduate_on_insert(),
  public.graduate_roster_sync_pre_graduate(),
  public.import_roster_with_kind(jsonb),
  public.career_check_open(date, timestamptz),
  public.my_pre_graduate_status(),
  public.submit_career_check(text),
  public.students_lifecycle(timestamptz),
  public.upsert_policy(jsonb),
  public.mark_policy_checked(uuid),
  public.policies_review_check(timestamptz)
from public, anon, authenticated;

-- 화면이 부르는 함수 (안에서 본인·역할·기능 스위치를 다시 확인)
grant execute on function
  public.import_roster_with_kind(jsonb),
  public.my_pre_graduate_status(),
  public.submit_career_check(text),
  public.upsert_policy(jsonb),
  public.mark_policy_checked(uuid)
to authenticated;

-- 서버(service_role)·예약 작업
grant execute on function
  public.feature_enabled(text),
  public.import_roster_with_kind(jsonb),
  public.career_check_open(date, timestamptz),
  public.students_lifecycle(timestamptz),
  public.policies_review_check(timestamptz)
to service_role;
