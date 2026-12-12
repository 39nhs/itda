-- X5 학과별 리포트와 교수 뷰 (설계서 "학과별 리포트와 취업통계 대응", 사용자 표 "학과 교수·조교", 권한 매트릭스 확장)
--
-- 이 파일에 있는 것
--   1. 역할 professor(학과 교수·조교): users.role check 제약 교체, 교수의 학과 매핑 professor_departments,
--      도우미 is_professor / is_professor_of, 관리자 RPC upsert_professor / list_professors
--   2. 학과 리포트 dept_reports: 매월 1일 monthly_report 작업이 generate_dept_reports로 지난달 리포트를 만들고
--      교수·관리자에게 알림(dept_report)을 예약한다. 열람은 get_dept_report.
--   3. 추천 요청 job_recommendation_requests: 학과가 졸업생에게 추천하고 싶은 공고를 입력하고(submit_job_recommendation),
--      관리자가 검토해 승인하면 job_postings에 들어간다(review_job_recommendation).
--   4. 취업통계 대응 CSV 행 employment_stats_rows (관리자만, 다운로드 기록은 서버 액션이 record_export로 남긴다)
--
-- 권한 원칙 (docs/permissions-professor.md)
--   - 교수는 개인을 알아볼 수 없는 학과 집계만 본다. graduates·checkins·employments 같은 개인 행 테이블에는
--     정책을 더하지 않는다(기존 정책은 모두 본인·담당 상담사·관리자 기준이라 교수에게는 0행).
--   - 리포트의 사람 수 칸은 1~4명이면 "<5"로 가린다(stats_cell, stats_rate 재사용). 관리자 리포트도 같다.
--   - 상담 항목은 관리자만 본다: dept_reports.admin_data 컬럼은 authenticated에게 열지 않고 get_dept_report가 관리자에게만 붙인다.
--
-- 오류는 메시지에 코드만 넣는다: not_authenticated, forbidden, not_found, invalid_input, invalid_state, reason_required

-- ═════════════ 1. 교수 역할 ═════════════

-- users.role check 제약에 'professor'를 더한다. 다른 확장 작업이 먼저 값을 더했을 수 있으므로
-- 지금 제약의 값 목록을 읽어 그대로 두고 'professor'만 더한다 (값 추가라 "추가 → 배포 → 정리"의 한 번 배포로 끝난다).
do $$
declare
  v_con text;
  v_def text;
  v_vals text[];
begin
  select c.conname, pg_catalog.pg_get_constraintdef(c.oid)
    into v_con, v_def
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.users'::regclass
     and c.contype = 'c'
     and pg_catalog.pg_get_constraintdef(c.oid) like '%role%'
   order by c.conname
   limit 1;

  select coalesce(array_agg(distinct m.x[1]), '{}')
    into v_vals
    from regexp_matches(coalesce(v_def, ''), '''([a-z_]+)''', 'g') as m(x);
  v_vals := array(
    select distinct v from unnest(v_vals || array['graduate', 'counselor', 'admin', 'professor']) v order by v
  );

  if v_con is not null then
    execute format('alter table public.users drop constraint %I', v_con);
  end if;
  execute format(
    'alter table public.users add constraint users_role_check check (role in (%s))',
    (select string_agg(quote_literal(v), ', ') from unnest(v_vals) v)
  );
end;
$$;

comment on column public.users.role is
  'graduate(졸업생) / counselor(상담사) / admin(관리자) / professor(학과 교수·조교, X5) 등. 값 목록은 users_role_check';

-- 교수의 학과 매핑 (이름은 임의). dept는 graduates.dept와 같은 문자열이다(departments 행이 없어도 된다).
create table public.professor_departments (
  professor_id uuid not null references public.users (id) on delete cascade,
  dept text not null check (char_length(btrim(dept)) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (professor_id, dept)
);
create index professor_departments_dept_idx on public.professor_departments (dept);

create function public.is_professor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.current_user_role() = 'professor', false)
$$;

-- 현재 사용자가 이 학과에 매핑된 교수인가
create function public.is_professor_of(p_dept text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.professor_departments pd
    where pd.professor_id = auth.uid() and pd.dept = p_dept
  ) and public.is_professor()
$$;

alter table public.professor_departments enable row level security;
revoke all on table public.professor_departments from anon, authenticated;
grant select on table public.professor_departments to authenticated;

create policy professor_departments_select_self on public.professor_departments
  for select to authenticated
  using (professor_id = (select auth.uid()) and (select public.is_professor()));

create policy professor_departments_select_admin on public.professor_departments
  for select to authenticated
  using ((select public.is_admin()));

-- upsert_professor(user_id, depts): 계정을 교수로 바꾸고(비활성이면 다시 켬) 학과 매핑을 이 목록으로 맞춘다. 관리자만.
-- 관리자·상담사·졸업생(graduates 행이 있는 계정)은 바꾸지 않는다(invalid_state). 같은 목록이면 바뀌는 것이 없다(멱등).
-- 계정 초대(auth 사용자 만들기)는 상담사 초대와 같이 서버가 하고, 여기서는 이미 있는 계정을 받는다.
-- 반환: {"user_id", "role": "professor", "depts": [...], "changed": bool}
create function public.upsert_professor(p_user_id uuid, p_depts text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_u public.users%rowtype;
  v_depts text[];
  v_old text[];
  v_changed boolean;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_u from public.users where id = p_user_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_u.role in ('admin', 'counselor') or exists (select 1 from public.graduates g where g.user_id = p_user_id) then
    raise exception 'invalid_state';
  end if;
  select coalesce(array_agg(distinct d order by d), '{}') into v_depts
  from (select nullif(btrim(x), '') d from unnest(coalesce(p_depts, '{}')) x) s
  where d is not null;
  if exists (select 1 from unnest(v_depts) d where char_length(d) > 100) or cardinality(v_depts) > 20 then
    raise exception 'invalid_input';
  end if;

  select coalesce(array_agg(pd.dept order by pd.dept), '{}') into v_old
  from public.professor_departments pd where pd.professor_id = p_user_id;
  v_changed := v_u.role <> 'professor' or not v_u.is_active or v_old <> v_depts;

  if v_changed then
    update public.users set role = 'professor', is_active = true where id = p_user_id;
    delete from public.professor_departments where professor_id = p_user_id and not (dept = any (v_depts));
    insert into public.professor_departments (professor_id, dept)
    select p_user_id, d from unnest(v_depts) d
    on conflict do nothing;
    perform public.log_audit('professor_upserted', p_user_id::text,
      jsonb_build_object('depts', to_jsonb(v_depts), 'before', to_jsonb(v_old), 'role_before', v_u.role));
  end if;
  return jsonb_build_object('user_id', p_user_id, 'role', 'professor', 'depts', to_jsonb(v_depts), 'changed', v_changed);
end;
$$;

-- 교수 계정 목록 (관리자). 반환: [{"user_id", "name", "email", "is_active", "depts": [...]}]
create function public.list_professors()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'user_id', u.id,
        'name', u.name,
        'email', u.email,
        'is_active', u.is_active,
        'depts', coalesce((
          select jsonb_agg(pd.dept order by pd.dept)
          from public.professor_departments pd where pd.professor_id = u.id
        ), '[]'::jsonb)
      ) order by u.name nulls last, u.email)
    from public.users u
    where u.role = 'professor'
  ), '[]'::jsonb);
end;
$$;

-- ═════════════ 2. 학과 리포트 ═════════════

-- 매월 1일 만드는 지난달 학과 리포트 (학과·달마다 1건, 다시 만들면 덮어씀).
-- data: 학과·관리자가 보는 항목(학과 요약, 상태 분포, 프로그램 참여, 취업 확인). 이미 5명 미만을 가린 값만 넣는다.
-- admin_data: 관리자만 보는 항목(상담). authenticated에게 컬럼 권한을 주지 않는다.
create table public.dept_reports (
  id uuid primary key default gen_random_uuid(),
  dept text not null,
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'), -- 한국 시간 기준 달 'YYYY-MM'
  data jsonb not null,
  admin_data jsonb not null default '{}'::jsonb,
  generated_at timestamptz not null default now(),
  unique (dept, month)
);
create index dept_reports_month_idx on public.dept_reports (month desc);

alter table public.dept_reports enable row level security;
revoke all on table public.dept_reports from anon, authenticated;
grant select (id, dept, month, data, generated_at) on table public.dept_reports to authenticated;

create policy dept_reports_select_admin on public.dept_reports
  for select to authenticated
  using ((select public.is_admin()));

create policy dept_reports_select_professor on public.dept_reports
  for select to authenticated
  using ((select public.is_professor_of(dept)));

-- 시각 p_at 직전의 라이프사이클 상태 (status_history 기준, 이력이 없으면 그 시각 전에 만든 행의 지금 상태). 그 시각에 없던 졸업생은 null
create function public.dept_report_status_at(p_graduate_id uuid, p_created_at timestamptz, p_status text, p_at timestamptz)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select h.to_status from public.status_history h
      where h.graduate_id = p_graduate_id and h.created_at < p_at
      order by h.created_at desc limit 1),
    case when p_created_at < p_at then p_status end
  )
$$;

-- 학과 하나의 리포트 숫자 [p_start, p_end). 반환: {"data": {...}, "admin_data": {...}}
-- 정의 (임의):
-- - 미취업 졸업생 수: 승인된 졸업생 중 달 마지막 시점 상태가 취업·종결이 아닌 사람. 지난달 대비 변화는 달 시작 시점과의 차이
--   (두 값 중 하나라도 1~4명이면 변화도 "<5")
-- - 체크인 응답률: 미취업 졸업생 중 그 달에 체크인을 1번 이상 낸 비율
-- - 상태 분포: 달 마지막 시점 상태별 인원
-- - 프로그램 참여: 그 달에 신청한 수(취소 제외), 그 달에 선발·수료로 바뀐 수(application_events, 초안 제외),
--   인기 프로그램 3개는 그 달 신청 수 순
-- - 상담(관리자만): 그 달에 완료한 상담 건수, 상담한 졸업생 중 첫 상담 뒤 30일 안에 프로그램을 신청한 비율
-- - 취업 확인: 그 달에 상담사가 확인한 취업 건수. 6개월 유지 비율은 사후관리 표(followups, X4)가 있을 때만 계산하고
--   없으면 null. 계산할 때는 입사 6개월째가 그 달인 확인된 취업 중 6개월 전에 퇴사(end_date)하지 않은 비율
-- 임시 테이블(pg_temp.dept_report_grads)을 쓰므로 volatile이다.
create function public.dept_report_build(p_dept text, p_start timestamptz, p_end timestamptz)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_month text := to_char(p_start at time zone 'Asia/Seoul', 'YYYY-MM');
  v_start_date date := (p_start at time zone 'Asia/Seoul')::date;
  v_end_date date := (p_end at time zone 'Asia/Seoul')::date;
  v_total bigint;
  v_ne_end bigint;
  v_ne_start bigint;
  v_responded bigint;
  v_dist jsonb;
  v_applied bigint;
  v_selected bigint;
  v_completed bigint;
  v_top jsonb;
  v_sessions bigint;
  v_counseled bigint;
  v_applied_30 bigint;
  v_confirmed bigint;
  v_has_followups boolean := pg_catalog.to_regclass('public.followups') is not null;
  v_cohort bigint;
  v_retained bigint;
  v_change jsonb;
begin
  create temp table if not exists pg_temp.dept_report_grads (
    user_id uuid primary key,
    status_end text,
    status_start text
  ) on commit drop;
  truncate pg_temp.dept_report_grads;

  insert into pg_temp.dept_report_grads (user_id, status_end, status_start)
  select g.user_id,
         public.dept_report_status_at(g.user_id, g.created_at, g.status, p_end),
         public.dept_report_status_at(g.user_id, g.created_at, g.status, p_start)
  from public.graduates g
  where g.approval_status = 'approved' and g.dept = p_dept;

  select
    count(*) filter (where status_end is not null),
    count(*) filter (where status_end is not null and status_end not in ('employed', 'closed')),
    count(*) filter (where status_start is not null and status_start not in ('employed', 'closed')),
    count(*) filter (where status_end is not null and status_end not in ('employed', 'closed') and exists (
      select 1 from public.checkins c
      where c.graduate_id = x.user_id and c.created_at >= p_start and c.created_at < p_end
    ))
  into v_total, v_ne_end, v_ne_start, v_responded
  from pg_temp.dept_report_grads x;

  v_change := case
    when v_ne_end between 1 and 4 or v_ne_start between 1 and 4 then to_jsonb('<5'::text)
    else to_jsonb(v_ne_end - v_ne_start)
  end;

  select jsonb_object_agg(s.status, public.stats_cell(coalesce(n.cnt, 0)) order by s.ord)
  into v_dist
  from unnest(array['invited', 'active', 'resting', 'interviewing', 'lost_contact', 'pending_employment', 'employed', 'closed'])
       with ordinality as s(status, ord)
  left join (
    select status_end, count(*) as cnt from pg_temp.dept_report_grads where status_end is not null group by status_end
  ) n on n.status_end = s.status;

  -- 프로그램 참여
  select count(*) into v_applied
  from public.applications a
  join pg_temp.dept_report_grads x on x.user_id = a.graduate_id
  where a.applied_at >= p_start and a.applied_at < p_end and a.status not in ('cancelled', 'op_cancelled');

  select
    count(distinct e.application_id) filter (where e.to_status = 'selected'),
    count(distinct e.application_id) filter (where e.to_status = 'completed')
  into v_selected, v_completed
  from public.application_events e
  join public.applications a on a.id = e.application_id
  join pg_temp.dept_report_grads x on x.user_id = a.graduate_id
  where e.created_at >= p_start and e.created_at < p_end and not e.draft;

  select coalesce(jsonb_agg(jsonb_build_object(
      'program_id', t.program_id, 'title', t.title, 'applicants', public.stats_cell(t.n)
    ) order by t.n desc, t.title), '[]'::jsonb)
  into v_top
  from (
    select p.id as program_id, p.title, count(*) as n
    from public.applications a
    join pg_temp.dept_report_grads x on x.user_id = a.graduate_id
    join public.programs p on p.id = a.program_id
    where a.applied_at >= p_start and a.applied_at < p_end and a.status not in ('cancelled', 'op_cancelled')
    group by p.id, p.title
    order by count(*) desc, p.title
    limit 3
  ) t;

  -- 상담 (관리자만)
  with s as (
    select cs.graduate_id, coalesce(cs.scheduled_at, cs.created_at) as at
    from public.counseling_sessions cs
    join pg_temp.dept_report_grads x on x.user_id = cs.graduate_id
    where cs.status = 'completed'
      and coalesce(cs.scheduled_at, cs.created_at) >= p_start and coalesce(cs.scheduled_at, cs.created_at) < p_end
  ),
  firsts as (
    select graduate_id, min(at) as first_at from s group by graduate_id
  )
  select
    (select count(*) from s),
    (select count(*) from firsts),
    (select count(*) from firsts f where exists (
      select 1 from public.applications a
      where a.graduate_id = f.graduate_id and a.applied_at >= f.first_at and a.applied_at < f.first_at + interval '30 days'
    ))
  into v_sessions, v_counseled, v_applied_30;

  -- 취업 확인
  select count(*) into v_confirmed
  from public.employments e
  join pg_temp.dept_report_grads x on x.user_id = e.graduate_id
  where e.verified_at >= p_start and e.verified_at < p_end;

  if v_has_followups then
    select
      count(*),
      count(*) filter (where e.end_date is null or e.end_date >= (e.start_date + interval '6 months')::date)
    into v_cohort, v_retained
    from public.employments e
    join pg_temp.dept_report_grads x on x.user_id = e.graduate_id
    where e.verified_at is not null and e.start_date is not null
      and (e.start_date + interval '6 months')::date >= v_start_date
      and (e.start_date + interval '6 months')::date < v_end_date;
  end if;

  return jsonb_build_object(
    'data', jsonb_build_object(
      'dept', p_dept,
      'month', v_month,
      'summary', jsonb_build_object(
        'graduates', public.stats_cell(v_total),
        'not_employed', public.stats_cell(v_ne_end),
        'not_employed_prev', public.stats_cell(v_ne_start),
        'not_employed_change', v_change,
        'checkin_responded', public.stats_cell(v_responded),
        'checkin_rate', public.stats_rate(v_responded, v_ne_end)
      ),
      'status_distribution', coalesce(v_dist, '{}'::jsonb),
      'programs', jsonb_build_object(
        'applied', public.stats_cell(v_applied),
        'selected', public.stats_cell(v_selected),
        'completed', public.stats_cell(v_completed),
        'top', v_top
      ),
      'employment', jsonb_build_object(
        'confirmed', public.stats_cell(v_confirmed),
        'retention_available', v_has_followups,
        'retention_6m', case when v_has_followups then public.stats_rate(v_retained, v_cohort) else 'null'::jsonb end,
        'retention_cohort', case when v_has_followups then public.stats_cell(v_cohort) else 'null'::jsonb end
      )
    ),
    'admin_data', jsonb_build_object(
      'counseling', jsonb_build_object(
        'sessions', public.stats_cell(v_sessions),
        'counseled', public.stats_cell(v_counseled),
        'applied_within_30d', public.stats_cell(v_applied_30),
        'apply_rate_30d', public.stats_rate(v_applied_30, v_counseled)
      )
    )
  );
end;
$$;

-- 지난달(p_now가 속한 달의 앞달, 한국 시간) 학과 리포트를 모든 학과에 대해 만든다 (monthly_report 작업, 매월 1일).
-- 학과: 승인된 졸업생의 학과 + 교수가 매핑된 학과. 같은 (학과, 달)은 덮어쓴다(멱등).
-- p_notify면 알림 dept_report를 예약한다: 그 학과 교수마다 target 'dept_report:<학과>:<YYYY-MM>',
-- 관리자마다 target 'dept_report:<YYYY-MM>' (같은 target은 한 번만 예약되므로 다시 돌려도 두 번 가지 않는다).
-- 서버(service_role)와 관리자(다시 만들기)만. 반환: {"month", "reports", "notified", "processed"}
create function public.generate_dept_reports(p_now timestamptz default now(), p_notify boolean default true)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_local timestamp := date_trunc('month', coalesce(p_now, now()) at time zone 'Asia/Seoul');
  v_start timestamptz := (v_local - interval '1 month') at time zone 'Asia/Seoul';
  v_end timestamptz := v_local at time zone 'Asia/Seoul';
  v_month text := to_char(v_local - interval '1 month', 'YYYY-MM');
  v_dept text;
  v_built jsonb;
  v_reports int := 0;
  v_notified int := 0;
  v_prof uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  for v_dept in
    select d from (
      select g.dept as d from public.graduates g where g.approval_status = 'approved' and g.dept is not null
      union
      select pd.dept from public.professor_departments pd
    ) s
    order by d
  loop
    v_built := public.dept_report_build(v_dept, v_start, v_end);
    insert into public.dept_reports (dept, month, data, admin_data, generated_at)
    values (v_dept, v_month, v_built -> 'data', v_built -> 'admin_data', now())
    on conflict (dept, month) do update
      set data = excluded.data, admin_data = excluded.admin_data, generated_at = excluded.generated_at;
    v_reports := v_reports + 1;

    if p_notify then
      for v_prof in
        select pd.professor_id
        from public.professor_departments pd
        join public.users u on u.id = pd.professor_id
        where pd.dept = v_dept and u.role = 'professor' and u.is_active
      loop
        perform public.enqueue_notification(v_prof, 'dept_report', 'dept_report:' || v_dept || ':' || v_month,
          jsonb_build_object('dept', v_dept, 'month', v_month));
        v_notified := v_notified + 1;
      end loop;
    end if;
  end loop;

  if p_notify and v_reports > 0 then
    v_notified := v_notified + public.notify_admins('dept_report', 'dept_report:' || v_month,
      jsonb_build_object('month', v_month, 'dept_count', v_reports));
  end if;

  return jsonb_build_object('month', v_month, 'reports', v_reports, 'notified', v_notified, 'processed', v_reports);
end;
$$;

-- 학과 리포트 열람. 관리자는 모든 학과(상담 항목 포함), 교수는 매핑된 학과만(상담 항목 없음).
-- p_month: 'YYYY-MM'. 반환: data(+ 관리자면 "counseling") + {"generated_at"}. 없으면 null
-- 오류: not_authenticated, forbidden, invalid_input
create function public.get_dept_report(p_dept text, p_month text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin boolean := public.is_admin();
  r public.dept_reports%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if p_dept is null or p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_input';
  end if;
  if not v_admin and not public.is_professor_of(p_dept) then
    raise exception 'forbidden';
  end if;
  select * into r from public.dept_reports where dept = p_dept and month = p_month;
  if not found then
    return null;
  end if;
  return r.data
    || jsonb_build_object('generated_at', r.generated_at)
    || case when v_admin then jsonb_build_object('counseling', r.admin_data -> 'counseling') else '{}'::jsonb end;
end;
$$;

-- ═════════════ 3. 추천 요청 ═════════════

-- 학과가 졸업생에게 추천하고 싶은 공고 (이름은 임의). 관리자가 승인하면 job_postings에 들어가고 job_posting_id가 채워진다.
create table public.job_recommendation_requests (
  id uuid primary key default gen_random_uuid(),
  dept text not null,
  requested_by uuid references public.users (id) on delete set null,
  company text not null check (char_length(company) between 1 and 100),
  title text not null check (char_length(title) between 1 and 100),
  tags text[] not null default '{}' check (cardinality(tags) <= 10),
  region text check (region in ('daegu_gyeongbuk', 'capital', 'other', 'online')),
  deadline timestamptz,
  source_url text check (source_url ~ '^https?://' and char_length(source_url) <= 500),
  note text check (char_length(note) <= 500), -- 추천 이유·대상 (개인 이름은 쓰지 않게 화면에서 안내)
  -- pending(검토 대기) / approved(승인, 공고 등록) / rejected(반려)
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references public.users (id) on delete set null,
  reviewed_at timestamptz,
  review_reason text check (char_length(review_reason) <= 500),
  job_posting_id uuid references public.job_postings (id) on delete set null,
  created_at timestamptz not null default now()
);
create index job_recommendation_requests_status_idx on public.job_recommendation_requests (status, created_at desc);
create index job_recommendation_requests_dept_idx on public.job_recommendation_requests (dept, created_at desc);

alter table public.job_recommendation_requests enable row level security;
revoke all on table public.job_recommendation_requests from anon, authenticated;
grant select on table public.job_recommendation_requests to authenticated;

create policy job_recommendation_requests_select_admin on public.job_recommendation_requests
  for select to authenticated
  using ((select public.is_admin()));

create policy job_recommendation_requests_select_professor on public.job_recommendation_requests
  for select to authenticated
  using ((select public.is_professor_of(dept)));

create function public.job_recommendation_json(r public.job_recommendation_requests)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(r)
$$;

-- 추천 요청 입력 (그 학과에 매핑된 교수만).
-- p_data: {"company", "title", "tags": [...], "region", "deadline"(ISO), "source_url", "note"}
-- 같은 사람이 같은 학과에 같은 회사·공고명·링크로 검토 대기 중인 요청이 있으면 새로 만들지 않고 그것을 돌려준다(멱등).
-- 반환: 요청 행 + {"duplicate": bool}. 오류: not_authenticated, forbidden, invalid_input(detail: 칸 이름)
create function public.submit_job_recommendation(p_dept text, p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_company text := btrim(coalesce(p_data ->> 'company', ''));
  v_title text := btrim(coalesce(p_data ->> 'title', ''));
  v_url text := nullif(btrim(coalesce(p_data ->> 'source_url', '')), '');
  v_note text := nullif(btrim(coalesce(p_data ->> 'note', '')), '');
  v_region text := nullif(btrim(coalesce(p_data ->> 'region', '')), '');
  v_tags text[];
  v_deadline timestamptz;
  r public.job_recommendation_requests%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_professor_of(p_dept) then
    raise exception 'forbidden';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_input';
  end if;
  if v_company = '' or char_length(v_company) > 100 or public.staff_text_has_html(v_company) then
    raise exception 'invalid_input' using detail = 'company';
  end if;
  if v_title = '' or char_length(v_title) > 100 or public.staff_text_has_html(v_title) then
    raise exception 'invalid_input' using detail = 'title';
  end if;
  if v_url is not null and (v_url !~ '^https?://[^\s<>"]+$' or char_length(v_url) > 500) then
    raise exception 'invalid_input' using detail = 'source_url';
  end if;
  if v_note is not null and (char_length(v_note) > 500 or public.staff_text_has_html(v_note)) then
    raise exception 'invalid_input' using detail = 'note';
  end if;
  if v_region is not null and v_region not in ('daegu_gyeongbuk', 'capital', 'other', 'online') then
    raise exception 'invalid_input' using detail = 'region';
  end if;
  if p_data ? 'tags' and jsonb_typeof(p_data -> 'tags') = 'array' then
    select coalesce(array_agg(distinct t order by t), '{}') into v_tags
    from (select nullif(btrim(x), '') t from jsonb_array_elements_text(p_data -> 'tags') x) s
    where t is not null;
  else
    v_tags := '{}';
  end if;
  if cardinality(v_tags) > 10 or exists (select 1 from unnest(v_tags) t where char_length(t) > 30 or public.staff_text_has_html(t)) then
    raise exception 'invalid_input' using detail = 'tags';
  end if;
  begin
    v_deadline := nullif(btrim(coalesce(p_data ->> 'deadline', '')), '')::timestamptz;
  exception when others then
    raise exception 'invalid_input' using detail = 'deadline';
  end;

  select * into r from public.job_recommendation_requests q
  where q.requested_by = auth.uid() and q.dept = p_dept and q.status = 'pending'
    and lower(q.company) = lower(v_company) and lower(q.title) = lower(v_title)
    and coalesce(q.source_url, '') = coalesce(v_url, '')
  order by q.created_at
  limit 1;
  if found then
    return public.job_recommendation_json(r) || jsonb_build_object('duplicate', true);
  end if;

  insert into public.job_recommendation_requests (dept, requested_by, company, title, tags, region, deadline, source_url, note)
  values (p_dept, auth.uid(), v_company, v_title, v_tags, v_region, v_deadline, v_url, v_note)
  returning * into r;
  return public.job_recommendation_json(r) || jsonb_build_object('duplicate', false);
end;
$$;

-- 추천 요청 검토 (관리자). p_decision: 'approved'(job_postings에 등록) | 'rejected'(사유 필수).
-- 이미 같은 결정이면 그대로 돌려준다(멱등). 다른 결정이 이미 났으면 invalid_state.
-- 반환: 요청 행. 오류: forbidden, not_found, invalid_input, invalid_state, reason_required
create function public.review_job_recommendation(p_id uuid, p_decision text, p_reason text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  r public.job_recommendation_requests%rowtype;
  v_posting uuid;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'invalid_input';
  end if;
  if v_reason is not null and (char_length(v_reason) > 500 or public.staff_text_has_html(v_reason)) then
    raise exception 'invalid_input';
  end if;
  select * into r from public.job_recommendation_requests where id = p_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if r.status = p_decision then
    return public.job_recommendation_json(r);
  end if;
  if r.status <> 'pending' then
    raise exception 'invalid_state';
  end if;
  if p_decision = 'rejected' and v_reason is null then
    raise exception 'reason_required';
  end if;

  if p_decision = 'approved' then
    insert into public.job_postings (company, title, tags, region, deadline, source_url)
    values (r.company, r.title, r.tags, r.region, r.deadline, r.source_url)
    returning id into v_posting;
  end if;

  update public.job_recommendation_requests
  set status = p_decision, reviewed_by = auth.uid(), reviewed_at = now(), review_reason = v_reason,
      job_posting_id = v_posting
  where id = p_id
  returning * into r;

  perform public.log_audit('job_recommendation_reviewed', p_id::text,
    jsonb_build_object('decision', p_decision, 'dept', r.dept, 'job_posting_id', v_posting));
  return public.job_recommendation_json(r);
end;
$$;

-- ═════════════ 4. 취업통계 대응 CSV ═════════════

-- 상담사가 확인한 취업 정보 (관리자만). 학번을 포함하므로 서버 액션은 이 행을 받은 뒤 record_export로
-- 감사 로그를 남기고 파일 머리에 내보낸 사람·시각을 넣는다 (lib/security/export.ts).
-- 기간은 확인 시각(verified_at) [p_from, p_to), 3년 이하.
-- verify_method: 'proof'(증빙 확인) | 'counselor'(본인 등록 + 상담사 확인) — 설계서 "취업 확인 기준"
-- 반환: [{"student_no", "company", "job_title", "start_date", "verify_method", "verified_at", "end_date"}]
create function public.employment_stats_rows(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_from is null or p_to is null or p_from >= p_to or p_to - p_from > interval '3 years' then
    raise exception 'invalid_input';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'student_no', g.student_no,
        'company', e.company,
        'job_title', e.job_title,
        'start_date', e.start_date,
        'verify_method', case when e.proof_file_url is not null then 'proof' else 'counselor' end,
        'verified_at', e.verified_at,
        'end_date', e.end_date
      ) order by e.verified_at, e.id)
    from public.employments e
    join public.graduates g on g.user_id = e.graduate_id
    where e.verified_at >= p_from and e.verified_at < p_to
      and g.student_no not like 'purged:%'
  ), '[]'::jsonb);
end;
$$;

-- ═════════════ 함수 실행 권한 ═════════════

revoke all on function
  public.is_professor(),
  public.is_professor_of(text),
  public.upsert_professor(uuid, text[]),
  public.list_professors(),
  public.dept_report_status_at(uuid, timestamptz, text, timestamptz),
  public.dept_report_build(text, timestamptz, timestamptz),
  public.generate_dept_reports(timestamptz, boolean),
  public.get_dept_report(text, text),
  public.job_recommendation_json(public.job_recommendation_requests),
  public.submit_job_recommendation(text, jsonb),
  public.review_job_recommendation(uuid, text, text),
  public.employment_stats_rows(timestamptz, timestamptz)
from public, anon, authenticated;

-- RLS 정책이 부르는 도우미
grant execute on function public.is_professor(), public.is_professor_of(text) to authenticated, service_role;

grant execute on function
  public.upsert_professor(uuid, text[]),
  public.list_professors(),
  public.generate_dept_reports(timestamptz, boolean),
  public.get_dept_report(text, text),
  public.submit_job_recommendation(text, jsonb),
  public.review_job_recommendation(uuid, text, text),
  public.employment_stats_rows(timestamptz, timestamptz)
to authenticated;

grant execute on function public.generate_dept_reports(timestamptz, boolean) to service_role;
