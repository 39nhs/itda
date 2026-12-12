-- 상담사 운영·관리자 화면(선발 관리, 프로그램·공고 관리, 통계, 시스템)에 필요한 DB 함수
--
-- 클라이언트 RPC (안에서 역할을 다시 확인한다)
--   관리자: set_program_operators(program_id, counselor_ids)   프로그램 운영 상담사 지정(목록으로 맞춤)
--           admin_job_runs(job_name?, failed_only?, limit?)      예약 작업 이력 읽기
--           admin_feature_flags()                                기능 스위치 목록
--           set_feature_flag(name, enabled)                      기능 스위치 켜고 끄기 (감사 로그는 feature_flags 트리거)
--           roster_invite_status(query?, status?, limit?)        명단·초대 기록 (이메일 가림, 열람 감사 로그)
--           request_invites(student_nos)                         초대 메일 "발송 예약" (실제 발송은 예약 작업 send_invites)
--   다시 만듦: invite_targets(student_nos) / record_invites_sent(student_nos) — 발송 예약을 반영 (인자·반환은 그대로)
--           export_report_rows(type, from, to, reason)           보고서 내보내기 행 (사유 필수, 감사 로그)
--   상담사·관리자: stats_overview(from, to)                       통계 화면 집계 (5명 미만 칸은 "<5")
--
-- 규칙
-- - 오류는 raise exception의 메시지에 오류 코드만 넣는다 (다른 마이그레이션과 같음).
--   not_authenticated, forbidden, invalid_input, not_found, reason_required
-- - 함수·테이블·오류 코드·감사 로그 action 이름은 모두 임의로 정했다.
-- - 통계의 정의(체크인 응답률, 상담 전환율 등)는 설계서에 계산식이 없어 아래 주석대로 임의로 정했다.
-- - 5명 미만 가리기(설계서 "학과별 리포트와 취업통계 대응"): 사람 수 칸이 1~4면 "<5", 비율은 분모나 분자가 1~4면 "<5".
--   0은 그대로 보인다(아무도 없다는 사실은 개인을 드러내지 않음, 임의 규칙).

-- ═════════════ 초대 발송 예약 ═════════════

-- 추가(임의): 관리자가 화면에서 고른 초대 대상("발송 예약"). 예약 작업 send_invites가 부르는 invite_targets()가
-- 예약된 학번을 일정과 상관없이 함께 돌려주고, record_invites_sent가 보낸 학번의 예약을 처리됨(processed_at)으로 바꾼다.
-- (아래에서 두 함수를 같은 인자·반환 모양으로 다시 만든다.)
create table public.invite_send_requests (
  id bigint generated always as identity primary key,
  student_no text not null references public.graduate_roster (student_no) on delete cascade,
  requested_by uuid references public.users (id) on delete set null,
  requested_at timestamptz not null default now(),
  processed_at timestamptz
);
-- 같은 학번은 처리 전 예약이 하나만 (다시 눌러도 늘지 않음)
create unique index invite_send_requests_pending_uniq on public.invite_send_requests (student_no) where processed_at is null;

alter table public.invite_send_requests enable row level security;
revoke all on table public.invite_send_requests from anon, authenticated;
-- 정책 없음: 읽기·쓰기는 아래 security definer 함수와 service_role(발송기)만

-- ═════════════ 프로그램 운영 상담사 지정 ═════════════

-- 운영 상담사 목록을 p_counselor_ids로 맞춘다. 빈 배열이면 모두 해제. 같은 목록을 다시 보내면 바뀌지 않는다(멱등).
-- 반환: {"program_id", "counselor_ids": [...], "added": [...], "removed": [...]}
create function public.set_program_operators(p_program_id uuid, p_counselor_ids uuid[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_added uuid[];
  v_removed uuid[];
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_counselor_ids is null then
    raise exception 'invalid_input';
  end if;
  perform 1 from public.programs where id = p_program_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into v_ids from unnest(p_counselor_ids) x where x is not null;
  if exists (
    select 1 from unnest(v_ids) x
    where not exists (select 1 from public.users u where u.id = x and u.role = 'counselor' and u.is_active)
  ) then
    raise exception 'invalid_input' using detail = 'counselor';
  end if;

  with del as (
    delete from public.program_operators po
    where po.program_id = p_program_id and not (po.counselor_id = any (v_ids))
    returning po.counselor_id
  )
  select coalesce(array_agg(counselor_id order by counselor_id), '{}') into v_removed from del;

  with ins as (
    insert into public.program_operators (program_id, counselor_id)
    select p_program_id, x from unnest(v_ids) x
    on conflict (program_id, counselor_id) do nothing
    returning counselor_id
  )
  select coalesce(array_agg(counselor_id order by counselor_id), '{}') into v_added from ins;

  if cardinality(v_added) > 0 or cardinality(v_removed) > 0 then
    perform public.log_audit('program_operators_set', p_program_id::text,
      jsonb_build_object('added', to_jsonb(v_added), 'removed', to_jsonb(v_removed)));
  end if;
  return jsonb_build_object('program_id', p_program_id, 'counselor_ids', to_jsonb(v_ids),
                            'added', to_jsonb(v_added), 'removed', to_jsonb(v_removed));
end;
$$;

-- ═════════════ 시스템 메뉴 ═════════════

-- 예약 작업 이력 (최근 순). p_failed_only면 오류가 있는 실행만. triggered_by는 다시 실행한 관리자(예약 실행이면 null)
create function public.admin_job_runs(p_job_name text default null, p_failed_only boolean default false, p_limit int default 100)
returns table (
  id uuid,
  job_name text,
  started_at timestamptz,
  finished_at timestamptz,
  processed_count int,
  error text,
  triggered_by uuid,
  triggered_by_name text,
  detail jsonb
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
  select j.id, j.job_name, j.started_at, j.finished_at, j.processed_count, j.error, j.triggered_by, u.name, j.detail
  from public.job_runs j
  left join public.users u on u.id = j.triggered_by
  where (nullif(btrim(coalesce(p_job_name, '')), '') is null or j.job_name = btrim(p_job_name))
    and (not coalesce(p_failed_only, false) or j.error is not null)
  order by j.started_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

create function public.admin_feature_flags()
returns table (name text, enabled boolean, updated_by uuid, updated_by_name text, updated_at timestamptz)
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
  select f.name, f.enabled, f.updated_by, u.name, f.updated_at
  from public.feature_flags f
  left join public.users u on u.id = f.updated_by
  order by f.name;
end;
$$;

-- 있는 스위치만 바꾼다(새 이름은 마이그레이션으로 추가). 값이 같으면 바꾸지 않는다.
-- 감사 로그는 feature_flags_audit 트리거가 남긴다(action = feature_flags_update, 변경 전후 값).
create function public.set_feature_flag(p_name text, p_enabled boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_f public.feature_flags%rowtype;
  v_changed boolean := false;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_enabled is null then
    raise exception 'invalid_input';
  end if;
  select * into v_f from public.feature_flags where name = p_name for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_f.enabled <> p_enabled then
    update public.feature_flags set enabled = p_enabled where name = p_name returning * into v_f;
    v_changed := true;
  end if;
  return jsonb_build_object('name', v_f.name, 'enabled', v_f.enabled, 'changed', v_changed, 'updated_at', v_f.updated_at);
end;
$$;

-- ═════════════ 운영 탭: 명단·초대 ═════════════

-- 명단과 초대 기록. p_status: 'unregistered'(미가입) | 'registered'(가입) | null(전체). 이메일은 가린다.
-- 열람은 감사 로그(roster_viewed, 건수만)에 남긴다.
create function public.roster_invite_status(p_query text default null, p_status text default null, p_limit int default 200)
returns table (
  student_no text,
  name text,
  dept text,
  email_masked text,
  invite_count int,
  last_invited_at timestamptz,
  invite_expires_at timestamptz,
  registered_at timestamptz,
  invite_requested_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
  v_n int;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_status is not null and p_status not in ('unregistered', 'registered') then
    raise exception 'invalid_input';
  end if;
  return query
  select r.student_no, r.name, r.dept, public.mask_email(r.email), r.invite_count, r.last_invited_at,
         r.invite_expires_at, r.registered_at,
         (select q.requested_at from public.invite_send_requests q
           where q.student_no = r.student_no and q.processed_at is null)
  from public.graduate_roster r
  where (v_q is null or r.student_no ilike '%' || v_q || '%' or r.name ilike '%' || v_q || '%' or r.dept ilike '%' || v_q || '%')
    and (p_status is null
         or (p_status = 'registered' and r.registered_at is not null)
         or (p_status = 'unregistered' and r.registered_at is null))
  order by r.dept, r.student_no
  limit least(greatest(coalesce(p_limit, 200), 1), 1000);

  get diagnostics v_n = row_count;
  perform public.log_audit('roster_viewed', null, jsonb_build_object('count', v_n, 'query', v_q, 'status', p_status));
end;
$$;

-- 초대 메일 발송 예약. 미가입·이메일 있는 학번만 예약하고, 이미 처리 전 예약이 있으면 건너뛴다(멱등).
-- 반환: {"requested": n, "skipped": [학번...]}
create function public.request_invites(p_student_nos text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_done text[];
  v_skipped text[];
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_student_nos is null or cardinality(p_student_nos) = 0 or cardinality(p_student_nos) > 5000 then
    raise exception 'invalid_input';
  end if;

  with ins as (
    insert into public.invite_send_requests (student_no, requested_by)
    select r.student_no, auth.uid()
    from public.graduate_roster r
    where r.student_no = any (p_student_nos)
      and r.registered_at is null
      and r.email is not null
      and not exists (select 1 from public.graduates g where g.student_no = r.student_no)
    on conflict (student_no) where processed_at is null do nothing
    returning student_no
  )
  select coalesce(array_agg(student_no order by student_no), '{}') into v_done from ins;

  select coalesce(array_agg(distinct s order by s), '{}') into v_skipped
  from unnest(p_student_nos) s
  where not (s = any (v_done));

  if cardinality(v_done) > 0 then
    perform public.log_audit('invites_requested', null, jsonb_build_object('count', cardinality(v_done)));
  end if;
  return jsonb_build_object('requested', cardinality(v_done), 'skipped', to_jsonb(v_skipped));
end;
$$;

-- invite_targets: 20261215004000과 같고, 인자 없이 부르면(예약 작업) "발송 예약"된 학번도 일정과 상관없이 넣는다.
-- 단, 예약돼 있어도 최대 회차(1 + invite.resend_days 길이)를 넘겨 보내지는 않는다.
create or replace function public.invite_targets(p_student_nos text[] default null)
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
        or (
          r.invite_count < v_max
          and exists (select 1 from public.invite_send_requests q where q.student_no = r.student_no and q.processed_at is null)
        )
    end
  order by r.dept, r.student_no;

  get diagnostics v_n = row_count;
  perform public.log_audit('invite_targets_viewed', null, jsonb_build_object('count', v_n));
end;
$$;

-- record_invites_sent: 20261215004000과 같고, 기록한 학번(오늘 이미 기록돼 건너뛴 학번 포함)의 발송 예약을 처리됨으로 바꾼다.
create or replace function public.record_invites_sent(p_student_nos text[])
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

  update public.invite_send_requests q
  set processed_at = now()
  where q.processed_at is null and q.student_no = any (p_student_nos);

  select coalesce(array_agg(distinct s order by s), '{}') into v_skipped
  from unnest(p_student_nos) s
  where not (v_rounds ? s);

  return jsonb_build_object('recorded', (select count(*) from jsonb_object_keys(v_rounds)), 'rounds', v_rounds,
                            'skipped', to_jsonb(v_skipped));
end;
$$;

-- ═════════════ 통계 ═════════════

-- 사람 수 칸: 1~4면 "<5"
create function public.stats_cell(p_n bigint)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_n is null then 'null'::jsonb
    when p_n between 1 and 4 then to_jsonb('<5'::text)
    else to_jsonb(p_n)
  end
$$;

-- 비율(%, 소수 첫째 자리): 분모가 0이면 null, 분모(그리고 p_mask_numerator면 분자)가 1~4면 "<5"
create function public.stats_rate(p_num bigint, p_den bigint, p_mask_numerator boolean default true)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_den is null or p_den = 0 then 'null'::jsonb
    when p_den between 1 and 4 then to_jsonb('<5'::text)
    when p_mask_numerator and p_num between 1 and 4 then to_jsonb('<5'::text)
    else to_jsonb(round(coalesce(p_num, 0)::numeric * 100 / p_den, 1))
  end
$$;

-- 통계 화면 집계 (상담사·관리자). 기간은 [p_from, p_to).
-- 정의 (임의):
-- - 학과별 "미취업 수": 승인된 졸업생 중 상태가 취업·종결이 아닌 사람
-- - 체크인 응답률: 미취업 졸업생 중 기간 안에 체크인을 1번 이상 낸 비율
-- - 상담 전환율: 기간 안에 체크인한 졸업생 중 첫 체크인 뒤 30일 안에 상담을 예약한 비율
-- - 취업 확인: 기간 안에 상담사가 확인(verified_at)한 취업 건수
-- - 프로그램: 신청 오픈이 기간 안인 프로그램. 경쟁률 = 신청 수 ÷ 정원(공개 정보라 가리지 않음),
--   수료율 = 수료 ÷ (수료 + 불참)
-- - 성과지표(설계서 "성과지표" 표): events·applications·notifications로 계산. props.demo = true 이벤트는 뺀다.
create function public.stats_overview(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_depts jsonb;
  v_programs jsonb;
  v_monthly jsonb;
  v_kpis jsonb;
  v_med numeric;
  v_med_n bigint;
  v_started bigint;
  v_completed bigint;
  v_over bigint;
  v_urgent bigint;
  v_contacted bigint;
  v_selected bigint;
  v_confirmed bigint;
  v_reminded bigint;
  v_rechecked bigint;
  v_emp bigint;
begin
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  if p_from is null or p_to is null or p_from >= p_to or p_to - p_from > interval '3 years' then
    raise exception 'invalid_input';
  end if;

  -- 학과별
  with g as (
    select g.user_id, g.dept, g.status
    from public.graduates g
    where g.approval_status = 'approved' and g.dept is not null
  ),
  ck as (
    select c.graduate_id, min(c.created_at) as first_at
    from public.checkins c
    where c.created_at >= p_from and c.created_at < p_to
    group by c.graduate_id
  ),
  conv as (
    select ck.graduate_id
    from ck
    where exists (
      select 1 from public.counseling_sessions s
      where s.graduate_id = ck.graduate_id
        and s.created_at >= ck.first_at and s.created_at < ck.first_at + interval '30 days'
    )
  ),
  emp as (
    select e.graduate_id, count(*) as n
    from public.employments e
    where e.verified_at >= p_from and e.verified_at < p_to
    group by e.graduate_id
  ),
  d as (
    select
      g.dept,
      count(*) as graduates,
      count(*) filter (where g.status not in ('employed', 'closed')) as not_employed,
      count(*) filter (where g.status not in ('employed', 'closed') and ck.graduate_id is not null) as responded,
      count(ck.graduate_id) as checked_in,
      count(conv.graduate_id) as converted,
      coalesce(sum(emp.n), 0)::bigint as employment_confirmed
    from g
    left join ck on ck.graduate_id = g.user_id
    left join conv on conv.graduate_id = g.user_id
    left join emp on emp.graduate_id = g.user_id
    group by g.dept
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'dept', d.dept,
      'graduates', public.stats_cell(d.graduates),
      'not_employed', public.stats_cell(d.not_employed),
      'checkin_responded', public.stats_cell(d.responded),
      'checkin_rate', public.stats_rate(d.responded, d.not_employed),
      'checked_in', public.stats_cell(d.checked_in),
      'counseling_converted', public.stats_cell(d.converted),
      'counseling_rate', public.stats_rate(d.converted, d.checked_in),
      'employment_confirmed', public.stats_cell(d.employment_confirmed)
    ) order by d.dept), '[]'::jsonb)
  into v_depts
  from d;

  -- 프로그램별
  with a as (
    select
      ap.program_id,
      count(*) filter (where ap.status not in ('cancelled', 'op_cancelled')) as applied,
      count(*) filter (where ap.status in ('confirmed', 'completed', 'no_show')) as confirmed,
      count(*) filter (where ap.status = 'completed') as completed,
      count(*) filter (where ap.status = 'no_show') as no_show
    from public.applications ap
    group by ap.program_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'program_id', p.id,
      'title', p.title,
      'type', p.type,
      'selection_type', p.selection_type,
      'status', p.status,
      'apply_opens_at', p.apply_opens_at,
      'capacity', p.capacity,
      'applied', coalesce(a.applied, 0),
      'ratio', round(coalesce(a.applied, 0)::numeric / p.capacity, 2),
      'confirmed', public.stats_cell(coalesce(a.confirmed, 0)),
      'completed', public.stats_cell(coalesce(a.completed, 0)),
      'no_show', public.stats_cell(coalesce(a.no_show, 0)),
      'completion_rate', public.stats_rate(coalesce(a.completed, 0), coalesce(a.completed, 0) + coalesce(a.no_show, 0))
    ) order by p.apply_opens_at, p.id), '[]'::jsonb)
  into v_programs
  from public.programs p
  left join a on a.program_id = p.id
  where p.apply_opens_at >= p_from and p.apply_opens_at < p_to;

  -- 월별 취업 확인 수 (한국 시간 기준 달)
  select coalesce(jsonb_agg(jsonb_build_object('month', m.month, 'count', m.n) order by m.month), '[]'::jsonb)
  into v_monthly
  from (
    select to_char(e.verified_at at time zone 'Asia/Seoul', 'YYYY-MM') as month, count(*) as n
    from public.employments e
    where e.verified_at >= p_from and e.verified_at < p_to
    group by 1
  ) m;

  -- 성과지표
  select percentile_cont(0.5) within group (order by (ev.props ->> 'elapsed_seconds')::numeric), count(*)
  into v_med, v_med_n
  from public.events ev
  where ev.name = 'checkin_completed' and ev.created_at >= p_from and ev.created_at < p_to
    and jsonb_typeof(ev.props -> 'elapsed_seconds') = 'number'
    and coalesce(ev.props ->> 'demo', 'false') <> 'true';

  with s as (
    select distinct ev.graduate_hash from public.events ev
    where ev.name = 'checkin_started' and ev.created_at >= p_from and ev.created_at < p_to
      and ev.graduate_hash is not null and coalesce(ev.props ->> 'demo', 'false') <> 'true'
  )
  select count(*), count(*) filter (where exists (
    select 1 from public.events c
    where c.name = 'checkin_completed' and c.graduate_hash = s.graduate_hash
      and c.created_at >= p_from and c.created_at < p_to
  ))
  into v_started, v_completed
  from s;

  select coalesce(sum(greatest(x.seats - x.capacity, 0)), 0)
  into v_over
  from (
    select p.capacity, count(ap.id) filter (where ap.status in ('selected', 'confirmed', 'completed', 'no_show')) as seats
    from public.programs p
    left join public.applications ap on ap.program_id = p.id
    where p.apply_opens_at >= p_from and p.apply_opens_at < p_to
    group by p.id, p.capacity
  ) x;

  with u as (
    select ev.graduate_hash, ev.created_at from public.events ev
    where ev.name = 'risk_level_changed' and ev.props ->> 'to' = 'urgent'
      and ev.created_at >= p_from and ev.created_at < p_to
      and ev.graduate_hash is not null and coalesce(ev.props ->> 'demo', 'false') <> 'true'
  )
  select count(*), count(*) filter (where exists (
    select 1 from public.events c
    where c.name = 'counselor_contacted' and c.graduate_hash = u.graduate_hash
      and c.created_at >= u.created_at and c.created_at < u.created_at + interval '7 days'
  ))
  into v_urgent, v_contacted
  from u;

  with sel as (
    select distinct e.application_id
    from public.application_events e
    where e.to_status = 'selected' and not e.draft
      and e.created_at >= p_from and e.created_at < p_to
  )
  select count(*), count(*) filter (where ap.confirmed_at is not null)
  into v_selected, v_confirmed
  from sel
  join public.applications ap on ap.id = sel.application_id;

  with r as (
    select n.user_id, min(n.sent_at) as sent_at
    from public.notifications n
    where n.type like 'checkin_reminder%' and n.status = 'sent'
      and n.sent_at >= p_from and n.sent_at < p_to
    group by n.user_id
  )
  select count(*), count(*) filter (where exists (
    select 1 from public.checkins c
    where c.graduate_id = r.user_id and c.created_at >= r.sent_at and c.created_at < r.sent_at + interval '30 days'
  ))
  into v_reminded, v_rechecked
  from r;

  select count(*) into v_emp
  from public.employments e
  where e.verified_at >= p_from and e.verified_at < p_to;

  v_kpis := jsonb_build_object(
    'checkin_seconds_median', case when v_med_n >= 5 then to_jsonb(round(v_med)) when v_med_n > 0 then to_jsonb('<5'::text) else 'null'::jsonb end,
    'checkin_seconds_n', v_med_n,
    'checkin_completion_rate', public.stats_rate(v_completed, v_started, false),
    'checkin_started', v_started,
    'checkin_completed', v_completed,
    'overbooked_seats', v_over,
    'urgent_response_rate', public.stats_rate(v_contacted, v_urgent, false),
    'urgent_total', v_urgent,
    'urgent_contacted', v_contacted,
    'confirm_rate', public.stats_rate(v_confirmed, v_selected, false),
    'selected_total', v_selected,
    'confirmed_total', v_confirmed,
    'recheckin_rate', public.stats_rate(v_rechecked, v_reminded, false),
    'reminded_total', v_reminded,
    'rechecked_total', v_rechecked,
    'employment_confirmed', v_emp
  );

  return jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'generated_at', now(),
    'departments', v_depts,
    'programs', v_programs,
    'monthly_employment', v_monthly,
    'kpis', v_kpis
  );
end;
$$;

-- 보고서 내보내기 (관리자만, 사유 필수). 행을 돌려주고 같은 트랜잭션에서 감사 로그(report_exported)를 남긴다.
-- p_type: 'departments'(학과별 현황, 5명 미만 가림) | 'programs'(프로그램별 신청·수료) | 'employments'(취업 확인 목록, 학번 포함)
-- 반환: {"type", "from", "to", "exported_at", "exported_by", "exported_by_name", "reason", "columns": [...], "rows": [{...}]}
create function public.export_report_rows(p_type text, p_from timestamptz, p_to timestamptz, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_stats jsonb;
  v_rows jsonb;
  v_columns jsonb;
  v_name text;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;
  if char_length(v_reason) > 500 or p_type is null or p_type not in ('departments', 'programs', 'employments') then
    raise exception 'invalid_input';
  end if;
  if p_from is null or p_to is null or p_from >= p_to or p_to - p_from > interval '3 years' then
    raise exception 'invalid_input';
  end if;

  if p_type in ('departments', 'programs') then
    v_stats := public.stats_overview(p_from, p_to);
  end if;

  if p_type = 'departments' then
    v_columns := '["dept", "graduates", "not_employed", "checkin_responded", "checkin_rate", "checked_in", "counseling_converted", "counseling_rate", "employment_confirmed"]'::jsonb;
    v_rows := v_stats -> 'departments';
  elsif p_type = 'programs' then
    v_columns := '["title", "type", "selection_type", "status", "apply_opens_at", "capacity", "applied", "ratio", "confirmed", "completed", "no_show", "completion_rate"]'::jsonb;
    v_rows := v_stats -> 'programs';
  else
    v_columns := '["student_no", "name", "dept", "company", "job_title", "start_date", "verified_at", "verified_by_name", "has_proof"]'::jsonb;
    select coalesce(jsonb_agg(jsonb_build_object(
        'student_no', g.student_no,
        'name', u.name,
        'dept', g.dept,
        'company', e.company,
        'job_title', e.job_title,
        'start_date', e.start_date,
        'verified_at', e.verified_at,
        'verified_by_name', vu.name,
        'has_proof', e.proof_file_url is not null
      ) order by e.verified_at, e.id), '[]'::jsonb)
    into v_rows
    from public.employments e
    join public.graduates g on g.user_id = e.graduate_id
    left join public.users u on u.id = e.graduate_id
    left join public.users vu on vu.id = e.verified_by
    where e.verified_at >= p_from and e.verified_at < p_to;
  end if;

  select u.name into v_name from public.users u where u.id = auth.uid();
  perform public.log_audit('report_exported', p_type, jsonb_build_object(
    'reason', v_reason, 'from', p_from, 'to', p_to, 'rows', jsonb_array_length(v_rows)));

  return jsonb_build_object(
    'type', p_type,
    'from', p_from,
    'to', p_to,
    'exported_at', now(),
    'exported_by', auth.uid(),
    'exported_by_name', v_name,
    'reason', v_reason,
    'columns', v_columns,
    'rows', v_rows
  );
end;
$$;

-- ═════════════ 함수 실행 권한 ═════════════

revoke all on function
  public.set_program_operators(uuid, uuid[]),
  public.admin_job_runs(text, boolean, int),
  public.admin_feature_flags(),
  public.set_feature_flag(text, boolean),
  public.roster_invite_status(text, text, int),
  public.request_invites(text[]),
  public.stats_cell(bigint),
  public.stats_rate(bigint, bigint, boolean),
  public.stats_overview(timestamptz, timestamptz),
  public.export_report_rows(text, timestamptz, timestamptz, text)
from public, anon, authenticated;

grant execute on function
  public.set_program_operators(uuid, uuid[]),
  public.admin_job_runs(text, boolean, int),
  public.admin_feature_flags(),
  public.set_feature_flag(text, boolean),
  public.roster_invite_status(text, text, int),
  public.request_invites(text[]),
  public.stats_overview(timestamptz, timestamptz),
  public.export_report_rows(text, timestamptz, timestamptz, text)
to authenticated;
