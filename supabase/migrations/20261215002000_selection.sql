-- E12 선발·결과·출석·제한·이의 신청
--
-- 함수 (설계서 "API와 DB 함수")
--   run_selection(program_id)                     선발 점수 계산, 선발·대기·탈락 초안, 추첨 시드 기록
--   adjust_selection(application_id, status, reason)  초안 조정 (사유 필수, application_events에 draft=true로 기록)
--   publish_results(program_id)                   결과 확정·발표, confirm_due_at 설정, 선발 결과 알림
--   record_attendance(application_id, status)     수료/불참, 불참이면 penalties 추가
--   lift_penalty(penalty_id, reason)              제한 해제
--   submit_appeal(penalty_id, reason, file?)      불참 제한 이의 신청 (file은 storage 객체 경로 문자열)
--   answer_appeal(appeal_id, decision, reason)    이의 답변, 받아들이면 lift_penalty
--   penalty_appeals(status?)                      (추가) 상담사·관리자가 답할 수 있는 불참 이의 신청 목록
--
-- 설계 메모
-- - 초안은 selection_drafts에 둔다. 발표 전에는 applications.status가 submitted 그대로라서
--   졸업생(본인 신청 읽기 가능)이 발표 전에 결과를 알 수 없다. publish_results가 초안을 applications에 옮긴다.
-- - 점수(score, score_detail)는 run_selection 때 applications에 쓴다. 졸업생은 RLS로 본인 것만 읽는다
--   (권한 매트릭스 "선발 점수: 본인 항목별 구성").
-- - 선발 점수 SQL은 lib/scoring/selection.ts(selectionScore, rankApplications, draftSelection)와 같은 점수·순서를 낸다.
--   정렬: score desc, date_trunc('milliseconds', applied_at), md5(seed || ':' || application_id) collate "C".
--   "최근 N개월"은 N × 30일로 계산한다(TS 기본값 90일·180일과 같음, 임의 규칙).
-- - 추천형(referral): run_selection은 점수·순위만 계산하고 자격 충족자를 pending(후보 검토)으로 둔다.
--   상담사가 adjust_selection(…, 'selected', 추천 사유)로 후보를 고른다. 발표 때 남은 pending은 탈락.
-- - 오류는 raise exception의 메시지에 오류 코드만 넣는다.
-- - 이 파일에서 새로 정한 테이블·컬럼·함수·오류 코드·알림 type 이름은 모두 임의로 정했다.

-- ───────────────────────────── 테이블·컬럼 ─────────────────────────────

-- 추가(임의): 프로그램별 선발 실행 기록. 추첨 시드를 남긴다(설계서 "그래도 같으면 추첨 (시드 값을 기록)").
create table public.selection_runs (
  program_id uuid primary key references public.programs (id) on delete cascade,
  seed text not null,
  as_of timestamptz, -- 점수 기준 시각 (신청 마감 apply_closes_at)
  lottery_used boolean not null default false, -- 점수와 신청 시각이 모두 같은 자격 충족자가 있었는지
  run_count int not null default 0,
  run_by uuid references public.users (id) on delete set null,
  run_at timestamptz,
  published_at timestamptz,
  published_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- 추가(임의): 선발 초안. 발표 전까지 운영 상담사·관리자만 본다.
create table public.selection_drafts (
  application_id uuid primary key references public.applications (id) on delete cascade,
  program_id uuid not null references public.programs (id) on delete cascade,
  -- selected(선발) waitlisted(대기) rejected(탈락) pending(추천형 후보 검토 중)
  status text not null check (status in ('selected', 'waitlisted', 'rejected', 'pending')),
  rank int check (rank > 0), -- 자격 충족자 안의 순위. 자격 미달이면 null
  waitlist_no int check (waitlist_no > 0),
  eligible boolean not null,
  lottery_key text not null, -- md5(seed || ':' || application_id)
  adjusted boolean not null default false, -- adjust_selection으로 바꾼 행. run_selection을 다시 돌려도 유지
  adjust_reason text,
  adjusted_by uuid references public.users (id) on delete set null,
  adjusted_at timestamptz,
  updated_at timestamptz not null default now()
);
create index selection_drafts_program_idx on public.selection_drafts (program_id, status);

-- 추가(임의): adjust_selection의 초안 조정 기록이면 true. 이때 from/to_status는 초안 상태이고 신청 상태는 그대로다.
alter table public.application_events add column draft boolean not null default false;

-- 추가(임의): lift_penalty 사유
alter table public.penalties add column lift_reason text;

-- 불참 다음에 열릴 선발형 회차가 아직 없을 때 쓰는 제한 기간
insert into public.settings (key, value, description) values
  ('penalty.fallback_days', '90'::jsonb,
   '불참 제한 기간(일). 그다음 선발형 회차의 마감일을 정할 수 없을 때(예정된 선발형이 없을 때)만 쓴다') -- 임의 값
on conflict (key) do nothing;

-- 선발 점수 배점: TS 구현(SELECTION_DEFAULTS)의 분배 규칙을 settings에 더한다. 이미 있는 키는 그대로 둔다.
update public.settings
set value = '{
      "job_match_points_per_tag": 20,
      "job_match_when_no_tags": 40,
      "checkin_points": 5,
      "checkin_max": 10,
      "counseling_points": 5,
      "counseling_max": 10
    }'::jsonb || value,
    description = description || '. 직무는 태그 1개 일치마다 20(태그 없는 프로그램은 40), 참여는 체크인 1건 5점(최대 10)·참여한 상담 1건 5점(최대 10), "N개월"은 N×30일 (분배는 임의 값)'
where key = 'selection.weights';

-- ───────────────────────────── 권한(RLS) ─────────────────────────────

alter table public.selection_runs enable row level security;
alter table public.selection_drafts enable row level security;
revoke all on table public.selection_runs, public.selection_drafts from anon, authenticated;
grant select on table public.selection_runs, public.selection_drafts to authenticated;

create policy selection_runs_select_operator_admin on public.selection_runs
  for select to authenticated
  using ((select public.is_program_operator(program_id)) or (select public.is_admin()));

create policy selection_drafts_select_operator_admin on public.selection_drafts
  for select to authenticated
  using ((select public.is_program_operator(program_id)) or (select public.is_admin()));

-- 초안 조정 기록(사유 포함)은 상담사·관리자만 본다. 졸업생 타임라인에는 발표된 상태 변경만 보인다.
create policy application_events_hide_drafts on public.application_events
  as restrictive
  for select to authenticated
  using (not draft or (select public.is_staff()));

-- 불참 제한을 다룰 수 있는 사람: 관리자, 담당 상담사, 그 제한이 생긴 프로그램의 운영 상담사
create function public.can_handle_penalty(p_penalty_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.penalties pe
    left join public.applications a on a.id = pe.application_id
    where pe.id = p_penalty_id
      and (
        public.is_admin()
        or public.is_assigned_counselor(pe.graduate_id)
        or (a.program_id is not null and public.is_program_operator(a.program_id))
      )
  )
$$;

-- 불참 제한·이의 신청 테이블의 RLS는 E2 결정(본인 읽기만, TODO(결정 필요: 권한 매트릭스 빈칸))을 그대로 둔다.
-- 답할 상담사·관리자는 아래 penalty_appeals()로 자기가 다룰 수 있는 이의 신청만 읽는다.

-- ───────────────────────────── 점수 계산 도우미 (내부용) ─────────────────────────────

-- lib/scoring/common.ts monthsBetween과 같은 규칙: 달력 달 수(내림), 음수 가능
create function public.selection_months_between(p_from date, p_to date)
returns int
language sql
immutable
set search_path = ''
as $$
  select case
    when s.m > 0 and extract(day from p_to) < extract(day from p_from) then s.m - 1
    when s.m < 0 and extract(day from p_to) > extract(day from p_from) then s.m + 1
    else s.m
  end
  from (
    select ((extract(year from p_to) - extract(year from p_from)) * 12
            + (extract(month from p_to) - extract(month from p_from)))::int as m
  ) s
$$;

-- 학위 코드 → 화면 라벨 (eligibility 메시지용). 라벨이 오면 그대로 돌려준다.
create function public.selection_degree_label(p_degree text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_degree
    when 'bachelor' then '학사'
    when 'master' then '석사'
    when 'doctor' then '박사'
    else p_degree
  end
$$;

-- lib/scoring/common.ts checkEligibility와 같은 판정·메시지.
-- programs.eligibility: {"grad_years": [2025], "grad_within_months": 24, "depts": ["…"], "degrees": ["bachelor"]}
-- degrees에는 코드(bachelor) 또는 라벨(학사)을 쓸 수 있다. 졸업일이 비어 있으면 졸업 조건은 미충족으로 본다(임의 규칙).
create function public.selection_check_eligibility(
  p_dept text,
  p_degree text,
  p_grad_date date,
  p_eligibility jsonb,
  p_as_of timestamptz
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  e jsonb := coalesce(p_eligibility, '{}'::jsonb);
  v_failures text[] := '{}';
  v_messages text[] := '{}';
  v_list text[];
  v_n int;
  v_today date := (p_as_of at time zone 'Asia/Seoul')::date;
begin
  if jsonb_typeof(e -> 'grad_years') = 'array' and jsonb_array_length(e -> 'grad_years') > 0 then
    v_list := array(select jsonb_array_elements_text(e -> 'grad_years'));
    if p_grad_date is null or not (extract(year from p_grad_date)::int::text = any (v_list)) then
      v_failures := array_append(v_failures, 'grad_year');
      v_messages := array_append(v_messages, array_to_string(v_list, '·') || '년 졸업생만 가능');
    end if;
  end if;

  if jsonb_typeof(e -> 'grad_within_months') = 'number' then
    v_n := (e ->> 'grad_within_months')::int;
    if p_grad_date is null or public.selection_months_between(p_grad_date, v_today) > v_n then
      v_failures := array_append(v_failures, 'grad_within');
      v_messages := array_append(v_messages,
        '졸업 ' || case when v_n % 12 = 0 then (v_n / 12)::text || '년' else v_n::text || '개월' end || ' 이내만 가능'
      );
    end if;
  end if;

  if jsonb_typeof(e -> 'depts') = 'array' and jsonb_array_length(e -> 'depts') > 0 then
    v_list := array(select jsonb_array_elements_text(e -> 'depts'));
    if p_dept is null or not (p_dept = any (v_list)) then
      v_failures := array_append(v_failures, 'dept');
      v_messages := array_append(v_messages, array_to_string(v_list, '·') || ' 학과만 가능');
    end if;
  end if;

  if jsonb_typeof(e -> 'degrees') = 'array' and jsonb_array_length(e -> 'degrees') > 0 then
    v_list := array(select jsonb_array_elements_text(e -> 'degrees'));
    if p_degree is null
       or not (p_degree = any (v_list) or public.selection_degree_label(p_degree) = any (v_list)) then
      v_failures := array_append(v_failures, 'degree');
      v_messages := array_append(v_messages,
        array_to_string(array(select public.selection_degree_label(x) from unnest(v_list) x), '·') || ' 학위만 가능'
      );
    end if;
  end if;

  return jsonb_build_object(
    'eligible', cardinality(v_failures) = 0,
    'failures', to_jsonb(v_failures),
    'messages', to_jsonb(v_messages)
  );
end;
$$;

-- 신청 한 건의 선발 점수 (lib/scoring/selection.ts selectionScore와 같은 결과).
-- 돌려주는 값: {"score": 90, "eligible": true, "score_detail": {...ScoreDetail과 같은 모양...}}
create function public.selection_score(p_application_id uuid, p_as_of timestamptz, p_weights jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  w jsonb := coalesce(p_weights, '{}'::jsonb);
  v_job_max int := coalesce((w ->> 'job_match_max')::int, 40);
  v_per_tag int := coalesce((w ->> 'job_match_points_per_tag')::int, 20);
  v_no_tags int := coalesce((w ->> 'job_match_when_no_tags')::int, 40);
  v_elig_points int := coalesce((w ->> 'eligibility_mvp_points')::int, 20);
  v_step_months int := coalesce((w ->> 'unemployed_period_step_months')::int, 6);
  v_step_points int := coalesce((w ->> 'unemployed_period_step_points')::int, 5);
  v_unemp_max int := coalesce((w ->> 'unemployed_period_max')::int, 20);
  v_eng_days int := coalesce((w ->> 'recent_engagement_months')::int, 3) * 30;
  v_checkin_points int := coalesce((w ->> 'checkin_points')::int, 5);
  v_checkin_max int := coalesce((w ->> 'checkin_max')::int, 10);
  v_counsel_points int := coalesce((w ->> 'counseling_points')::int, 5);
  v_counsel_max int := coalesce((w ->> 'counseling_max')::int, 10);
  v_recent_points int := coalesce((w ->> 'recent_selective_penalty')::int, -10);
  v_recent_days int := coalesce((w ->> 'recent_selective_months')::int, 6) * 30;

  a public.applications;
  g public.graduates;
  p public.programs;
  v_has_checkin boolean;
  v_ck_status text;
  v_ck_jobs text[];
  v_matched text[] := '{}';
  v_job int;
  v_elig jsonb;
  v_eligible boolean;
  v_unemployed boolean;
  v_months int := 0;
  v_unemp int;
  v_from timestamptz;
  v_checkins int;
  v_counsel int;
  v_engagement int;
  v_recent_ids uuid[];
  v_recent int;
  v_total int;
begin
  select * into a from public.applications where id = p_application_id;
  if not found then
    raise exception 'not_found';
  end if;
  select * into g from public.graduates where user_id = a.graduate_id;
  select * into p from public.programs where id = a.program_id;

  select c.status, c.desired_jobs into v_ck_status, v_ck_jobs
  from public.checkins c
  where c.graduate_id = a.graduate_id
  order by c.created_at desc
  limit 1;
  v_has_checkin := found;

  -- 1. 직무 일치 (최대 40)
  if v_has_checkin then
    v_matched := array(
      select j from unnest(v_ck_jobs) with ordinality u (j, o)
      where j = any (p.job_tags)
      order by o
    );
  end if;
  v_job := case
    when cardinality(p.job_tags) = 0 then v_no_tags
    else least(v_job_max, cardinality(v_matched) * v_per_tag)
  end;

  -- 2. 자격 요건 (MVP는 자격 충족이면 20)
  v_elig := public.selection_check_eligibility(g.dept, g.degree, g.grad_date, p.eligibility, p_as_of);
  v_eligible := (v_elig ->> 'eligible')::boolean;

  -- 3. 미취업 기간 (6개월마다 +5, 최대 20). 취업·종결 상태이거나 최신 체크인이 취업이면 0
  v_unemployed := g.status not in ('employed', 'closed')
    and not (v_has_checkin and v_ck_status in ('employed', 'employed_job_changing'));
  if v_unemployed and g.grad_date is not null then
    v_months := greatest(0, public.selection_months_between(g.grad_date, (p_as_of at time zone 'Asia/Seoul')::date));
  end if;
  v_unemp := least(v_unemp_max, (v_months / v_step_months) * v_step_points);

  -- 4. 최근 3개월 체크인·참여한 상담 (각각 상한)
  v_from := p_as_of - v_eng_days * interval '24 hours';
  select count(*) into v_checkins
  from public.checkins c
  where c.graduate_id = a.graduate_id and c.created_at between v_from and p_as_of;
  select count(*) into v_counsel
  from public.counseling_sessions s
  where s.graduate_id = a.graduate_id and s.status = 'completed'
    and s.scheduled_at between v_from and p_as_of;
  v_engagement := least(v_checkin_max, v_checkins * v_checkin_points)
    + least(v_counsel_max, v_counsel * v_counsel_points);

  -- 5. 최근 6개월 안에 진행 기간이 걸친 다른 선발형 프로그램에 확정·수료 → -10 (한 번만)
  v_recent_ids := array(
    select oa.program_id
    from public.applications oa
    join public.programs op on op.id = oa.program_id
    where oa.graduate_id = a.graduate_id
      and oa.program_id <> p.id
      and op.selection_type = 'selective'
      and oa.status in ('confirmed', 'completed')
      and op.starts_at is not null
      and tstzrange(op.starts_at, coalesce(op.ends_at, op.starts_at), '[]')
          && tstzrange(p_as_of - v_recent_days * interval '24 hours', p_as_of, '[]')
    order by op.starts_at, oa.program_id
  );
  v_recent := case when cardinality(v_recent_ids) > 0 then v_recent_points else 0 end;

  v_total := v_job + case when v_eligible then v_elig_points else 0 end + v_unemp + v_engagement + v_recent;

  return jsonb_build_object(
    'score', v_total,
    'eligible', v_eligible,
    'score_detail', jsonb_build_object(
      'job_match', v_job,
      'eligibility', case when v_eligible then v_elig_points else 0 end,
      'unemployed_period', v_unemp,
      'engagement', v_engagement,
      'recent_participation', v_recent,
      'total', v_total,
      'basis', jsonb_build_object(
        'matched_tags', to_jsonb(v_matched),
        'eligible', v_eligible,
        'eligibility_messages', v_elig -> 'messages',
        'unemployed_months', v_months,
        'checkins_3m', v_checkins,
        'counseling_3m', v_counsel,
        'recent_program_ids', to_jsonb(v_recent_ids),
        'as_of', to_char(p_as_of at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
    )
  );
end;
$$;

-- 초안의 대기 순번을 다시 매긴다: 순위 순, 순위가 없으면(자격 미달을 조정으로 올린 경우) 조정한 순
create function public.selection_renumber_waitlist(p_program_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.selection_drafts
  set waitlist_no = null
  where program_id = p_program_id and status <> 'waitlisted' and waitlist_no is not null;

  update public.selection_drafts d
  set waitlist_no = n.no
  from (
    select x.application_id,
           row_number() over (order by x.rank nulls last, x.adjusted_at, x.application_id)::int as no
    from public.selection_drafts x
    where x.program_id = p_program_id and x.status = 'waitlisted'
  ) n
  where d.application_id = n.application_id
    and d.waitlist_no is distinct from n.no;
end;
$$;

-- 초안 요약 (run_selection 반환값)
create function public.selection_summary(p_program_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'program_id', p.id,
    'selection_type', p.selection_type,
    'seed', r.seed,
    'lottery_used', r.lottery_used,
    'as_of', r.as_of,
    'run_count', r.run_count,
    'published_at', r.published_at,
    'capacity', p.capacity,
    'waitlist_limit', p.waitlist_limit,
    'applicants', (select count(*) from public.selection_drafts d where d.program_id = p.id),
    'eligible', (select count(*) from public.selection_drafts d where d.program_id = p.id and d.eligible),
    'under_capacity', (select count(*) from public.selection_drafts d where d.program_id = p.id and d.eligible) < p.capacity,
    'vacancies', greatest(
      p.capacity - (select count(*) from public.selection_drafts d where d.program_id = p.id and d.status = 'selected'), 0
    ),
    'counts', jsonb_build_object(
      'selected', (select count(*) from public.selection_drafts d where d.program_id = p.id and d.status = 'selected'),
      'waitlisted', (select count(*) from public.selection_drafts d where d.program_id = p.id and d.status = 'waitlisted'),
      'rejected', (select count(*) from public.selection_drafts d where d.program_id = p.id and d.status = 'rejected'),
      'pending', (select count(*) from public.selection_drafts d where d.program_id = p.id and d.status = 'pending')
    ),
    'rows', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'application_id', d.application_id,
          'graduate_id', a.graduate_id,
          'rank', d.rank,
          'status', d.status,
          'waitlist_no', d.waitlist_no,
          'score', a.score,
          'eligible', d.eligible,
          'adjusted', d.adjusted
        )
        order by d.rank nulls last, a.score desc nulls last, d.application_id
      )
      from public.selection_drafts d
      join public.applications a on a.id = d.application_id
      where d.program_id = p.id
    ), '[]'::jsonb)
  )
  from public.programs p
  join public.selection_runs r on r.program_id = p.id
  where p.id = p_program_id
$$;

-- ───────────────────────────── RPC: 선발 ─────────────────────────────

create function public.run_selection(p_program_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prog public.programs;
  v_run public.selection_runs;
  v_seed text;
  v_weights jsonb := coalesce(public.get_setting('selection.weights'), '{}'::jsonb);
  v_s jsonb;
  r record;
  v_seats int;
  v_wl int;
  v_status text;
  v_lottery boolean;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not (public.is_program_operator(p_program_id) or public.is_admin()) then
    raise exception 'forbidden';
  end if;
  select * into v_prog from public.programs where id = p_program_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_prog.selection_type not in ('selective', 'referral') then
    raise exception 'invalid_selection_type';
  end if;
  if v_prog.status = 'cancelled' then
    raise exception 'program_cancelled';
  end if;
  if now() < v_prog.apply_closes_at then
    raise exception 'not_closed';
  end if;

  select * into v_run from public.selection_runs where program_id = p_program_id for update;
  if found and v_run.published_at is not null then
    raise exception 'already_published';
  end if;
  -- 시드는 첫 실행 때 한 번 정하고, 다시 돌려도 같은 시드를 쓴다(같은 입력이면 같은 결과)
  v_seed := coalesce(v_run.seed, replace(gen_random_uuid()::text, '-', ''));

  insert into public.selection_runs (program_id, seed, as_of, run_count, run_by, run_at)
  values (p_program_id, v_seed, v_prog.apply_closes_at, 1, auth.uid(), now())
  on conflict (program_id) do update
    set as_of = excluded.as_of,
        run_count = public.selection_runs.run_count + 1,
        run_by = excluded.run_by,
        run_at = excluded.run_at;

  -- 취소 등으로 접수 상태가 아니게 된 신청의 초안은 지운다
  delete from public.selection_drafts d
  where d.program_id = p_program_id
    and not exists (
      select 1 from public.applications a where a.id = d.application_id and a.status = 'submitted'
    );

  -- 점수 계산
  for r in
    select a.id from public.applications a
    where a.program_id = p_program_id and a.status = 'submitted'
    order by a.id
  loop
    v_s := public.selection_score(r.id, v_prog.apply_closes_at, v_weights);
    update public.applications
    set score = (v_s ->> 'score')::numeric, score_detail = v_s -> 'score_detail'
    where id = r.id;
    insert into public.selection_drafts (application_id, program_id, status, eligible, lottery_key)
    values (r.id, p_program_id, 'rejected', (v_s ->> 'eligible')::boolean, md5(v_seed || ':' || r.id::text))
    on conflict (application_id) do update
      set eligible = excluded.eligible, lottery_key = excluded.lottery_key, updated_at = now();
  end loop;

  -- 순위: 점수 → 신청 시각(ms) → 시드 추첨
  update public.selection_drafts d
  set rank = case when d.eligible then k.rn end
  from (
    select x.application_id,
           row_number() over (
             order by a.score desc, date_trunc('milliseconds', a.applied_at),
                      x.lottery_key collate "C", a.id::text collate "C"
           ) as rn
    from public.selection_drafts x
    join public.applications a on a.id = x.application_id
    where x.program_id = p_program_id and x.eligible
  ) k
  where d.application_id = k.application_id;
  update public.selection_drafts set rank = null where program_id = p_program_id and not eligible;

  select exists (
    select 1
    from public.selection_drafts x
    join public.applications a on a.id = x.application_id
    where x.program_id = p_program_id and x.eligible
    group by a.score, date_trunc('milliseconds', a.applied_at)
    having count(*) > 1
  ) into v_lottery;
  update public.selection_runs set lottery_used = v_lottery where program_id = p_program_id;

  -- 초안: 순위대로 자동 배정(lib/scoring draftSelection과 같음)한 뒤, 조정한 행만 조정 값을 유지한다.
  -- 그래서 다시 돌려도 조정 직후와 같은 초안이 나온다. 정원 초과 여부는 publish_results가 확인한다.
  v_seats := v_prog.capacity;
  v_wl := v_prog.waitlist_limit;
  for r in
    select d.application_id, d.eligible, d.adjusted
    from public.selection_drafts d
    where d.program_id = p_program_id
    order by d.rank nulls last, d.application_id
  loop
    if not r.eligible then
      v_status := 'rejected';
    elsif v_prog.selection_type = 'referral' then
      v_status := 'pending';
    elsif v_seats > 0 then
      v_status := 'selected';
      v_seats := v_seats - 1;
    elsif v_wl is null or v_wl > 0 then
      v_status := 'waitlisted';
      v_wl := v_wl - 1;
    else
      v_status := 'rejected';
    end if;
    if not r.adjusted then
      update public.selection_drafts
      set status = v_status, updated_at = now()
      where application_id = r.application_id;
    end if;
  end loop;

  perform public.selection_renumber_waitlist(p_program_id);
  return public.selection_summary(p_program_id);
end;
$$;

create function public.adjust_selection(p_application_id uuid, p_status text, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_app public.applications;
  v_draft public.selection_drafts;
  v_published timestamptz;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_changed boolean := false;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_app from public.applications where id = p_application_id;
  if not found then
    raise exception 'not_found';
  end if;
  if not (public.is_program_operator(v_app.program_id) or public.is_admin()) then
    raise exception 'forbidden';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;
  if p_status is null or p_status not in ('selected', 'waitlisted', 'rejected') then
    raise exception 'invalid_status';
  end if;

  perform 1 from public.programs where id = v_app.program_id for update;
  select published_at into v_published from public.selection_runs where program_id = v_app.program_id;
  if v_published is not null then
    raise exception 'already_published';
  end if;
  select * into v_draft from public.selection_drafts where application_id = p_application_id for update;
  if not found then
    raise exception 'not_drafted';
  end if;

  if v_draft.status <> p_status then
    update public.selection_drafts
    set status = p_status, adjusted = true, adjust_reason = v_reason,
        adjusted_by = auth.uid(), adjusted_at = now(), updated_at = now()
    where application_id = p_application_id;
    perform public.selection_renumber_waitlist(v_app.program_id);
    insert into public.application_events (application_id, from_status, to_status, actor_id, reason, draft)
    values (p_application_id, v_draft.status, p_status, auth.uid(), v_reason, true);
    v_changed := true;
  end if;

  select * into v_draft from public.selection_drafts where application_id = p_application_id;
  return jsonb_build_object(
    'application_id', p_application_id,
    'program_id', v_app.program_id,
    'status', v_draft.status,
    'waitlist_no', v_draft.waitlist_no,
    'changed', v_changed,
    'reason', v_draft.adjust_reason
  );
end;
$$;

create function public.publish_results(p_program_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prog public.programs;
  v_run public.selection_runs;
  v_due timestamptz;
  v_now timestamptz := now();
  v_selected int;
  v_eligible int;
  v_final text;
  v_notified int := 0;
  v_already boolean;
  r record;
  v_counts jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not (public.is_program_operator(p_program_id) or public.is_admin()) then
    raise exception 'forbidden';
  end if;
  select * into v_prog from public.programs where id = p_program_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  select * into v_run from public.selection_runs where program_id = p_program_id for update;
  if not found then
    raise exception 'not_drafted';
  end if;

  v_already := v_run.published_at is not null;
  if not v_already then
    -- 초안 뒤에 신청 상태가 바뀌었으면(취소 등) run_selection을 다시 돌려야 한다
    if exists (
      select 1 from public.applications a
      where a.program_id = p_program_id and a.status = 'submitted'
        and not exists (select 1 from public.selection_drafts d where d.application_id = a.id)
    ) or exists (
      select 1 from public.selection_drafts d
      join public.applications a on a.id = d.application_id
      where d.program_id = p_program_id and a.status <> 'submitted'
    ) then
      raise exception 'draft_stale';
    end if;

    select count(*) filter (where status = 'selected'), count(*) filter (where eligible)
    into v_selected, v_eligible
    from public.selection_drafts where program_id = p_program_id;
    if v_selected > v_prog.capacity then
      raise exception 'over_capacity' using detail = v_selected || ' > ' || v_prog.capacity;
    end if;
    if v_selected = 0 and v_eligible > 0 then
      raise exception 'no_selection';
    end if;

    v_due := v_now + make_interval(hours => v_prog.confirm_hours);

    for r in
      select d.*, a.graduate_id
      from public.selection_drafts d
      join public.applications a on a.id = d.application_id
      where d.program_id = p_program_id
      order by d.rank nulls last, d.application_id
    loop
      v_final := case when r.status = 'pending' then 'rejected' else r.status end;
      update public.applications
      set status = v_final,
          waitlist_no = case when v_final = 'waitlisted' then r.waitlist_no end,
          decided_at = v_now,
          confirm_due_at = case when v_final = 'selected' then v_due end
      where id = r.application_id;
      insert into public.application_events (application_id, from_status, to_status, actor_id)
      values (r.application_id, 'submitted', v_final, auth.uid());
      perform public.enqueue_notification(
        r.graduate_id,
        'selection_result',
        r.application_id::text,
        jsonb_build_object(
          'program_id', v_prog.id,
          'program_title', v_prog.title,
          'application_id', r.application_id,
          'result', v_final,
          'waitlist_no', case when v_final = 'waitlisted' then r.waitlist_no end,
          'confirm_due_at', case when v_final = 'selected' then v_due end
        )
      );
      v_notified := v_notified + 1;
    end loop;

    update public.selection_runs
    set published_at = v_now, published_by = auth.uid()
    where program_id = p_program_id
    returning * into v_run;
  end if;

  select jsonb_build_object(
    'selected', count(*) filter (where a.status = 'selected'),
    'waitlisted', count(*) filter (where a.status = 'waitlisted'),
    'rejected', count(*) filter (where a.status = 'rejected')
  ) into v_counts
  from public.selection_drafts d
  join public.applications a on a.id = d.application_id
  where d.program_id = p_program_id;

  if not v_already then
    perform public.log_audit('selection_published', p_program_id::text, jsonb_build_object('counts', v_counts));
  end if;

  return jsonb_build_object(
    'program_id', p_program_id,
    'published_at', v_run.published_at,
    'already_published', v_already,
    'confirm_due_at', v_run.published_at + make_interval(hours => v_prog.confirm_hours),
    'counts', v_counts,
    'notified', v_notified
  );
end;
$$;

-- ───────────────────────────── RPC: 출석·제한·이의 ─────────────────────────────

create function public.lift_penalty(p_penalty_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pen public.penalties;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_already boolean;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.can_handle_penalty(p_penalty_id) then
    -- 없는 제한과 권한 없는 제한을 구별하지 않는다
    raise exception 'forbidden';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;
  select * into v_pen from public.penalties where id = p_penalty_id for update;
  v_already := v_pen.lifted_at is not null;
  if not v_already then
    -- until도 지금으로 당겨서, lifted_at을 보지 않고 until만 보는 검사도 해제로 판단하게 한다
    update public.penalties
    set lifted_at = now(), lifted_by = auth.uid(), lift_reason = v_reason,
        until = least(coalesce(until, now()), now())
    where id = p_penalty_id
    returning * into v_pen;
    perform public.log_audit(
      'penalty_lifted', p_penalty_id::text,
      jsonb_build_object('reason', v_reason, 'graduate_id', v_pen.graduate_id)
    );
  end if;
  return jsonb_build_object(
    'penalty_id', p_penalty_id,
    'lifted_at', v_pen.lifted_at,
    'already_lifted', v_already
  );
end;
$$;

create function public.record_attendance(p_application_id uuid, p_status text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_app public.applications;
  v_prog public.programs;
  v_prev text;
  v_pen public.penalties;
  v_until timestamptz;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_app from public.applications where id = p_application_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not (public.is_program_operator(v_app.program_id) or public.is_admin()) then
    raise exception 'forbidden';
  end if;
  if p_status is null or p_status not in ('completed', 'no_show') then
    raise exception 'invalid_status';
  end if;
  select * into v_prog from public.programs where id = v_app.program_id;
  v_prev := v_app.status;

  if v_prev <> p_status then
    -- 확정자만 기록한다. 수료↔불참은 기록 정정으로 허용
    if v_prev not in ('confirmed', 'completed', 'no_show') then
      raise exception 'invalid_transition' using detail = v_prev || ' -> ' || p_status;
    end if;
    if v_prog.starts_at is not null and now() < v_prog.starts_at then
      raise exception 'not_started';
    end if;
    update public.applications set status = p_status where id = p_application_id;
    insert into public.application_events (application_id, from_status, to_status, actor_id)
    values (p_application_id, v_prev, p_status, auth.uid());
  end if;

  if p_status = 'no_show' then
    select * into v_pen from public.penalties
    where application_id = p_application_id and lifted_at is null
    order by created_at desc limit 1;
    if not found then
      -- 다음 1회 선발형 신청 제한: until은 그다음 선발형 회차의 마감일 (설계서 임의 값)
      select min(p.apply_closes_at) into v_until
      from public.programs p
      where p.selection_type = 'selective' and p.status <> 'cancelled'
        and p.apply_closes_at > now() and p.id <> v_app.program_id;
      v_until := coalesce(
        v_until,
        now() + make_interval(days => coalesce((public.get_setting('penalty.fallback_days'))::int, 90))
      );
      insert into public.penalties (graduate_id, reason, until, application_id)
      values (v_app.graduate_id, 'no_show', v_until, p_application_id)
      returning * into v_pen;
      perform public.enqueue_notification(
        v_app.graduate_id,
        'no_show_penalty',
        v_pen.id::text,
        jsonb_build_object(
          'program_id', v_prog.id,
          'program_title', v_prog.title,
          'penalty_id', v_pen.id,
          'until', v_until,
          'restriction', 'next_selective_once',
          'appeal_path', '/my/applications'
        )
      );
    end if;
  elsif v_prev = 'no_show' then
    -- 불참 → 수료 정정: 그 불참으로 생긴 제한을 푼다
    for v_pen in
      select * from public.penalties where application_id = p_application_id and lifted_at is null
    loop
      perform public.lift_penalty(v_pen.id, 'attendance_corrected');
    end loop;
    v_pen := null;
  end if;

  if p_status = 'completed' and v_prev <> 'completed' then
    perform public.enqueue_notification(
      v_app.graduate_id,
      'program_completed',
      p_application_id::text,
      jsonb_build_object('program_id', v_prog.id, 'program_title', v_prog.title, 'program_type', v_prog.type)
    );
  end if;

  return jsonb_build_object(
    'application_id', p_application_id,
    'program_id', v_app.program_id,
    'previous_status', v_prev,
    'status', p_status,
    'changed', v_prev <> p_status,
    'penalty', case when v_pen.id is not null
                    then jsonb_build_object('id', v_pen.id, 'until', v_pen.until) end
  );
end;
$$;

create function public.submit_appeal(p_penalty_id uuid, p_reason text, p_file text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_pen public.penalties;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_file text := nullif(btrim(coalesce(p_file, '')), '');
  v_appeal public.appeals;
  v_staff uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_pen from public.penalties where id = p_penalty_id and graduate_id = v_uid for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'invalid_input' using detail = 'reason_too_long';
  end if;
  -- 증빙 파일은 storage 객체 경로만 받는다: 본인 uid 폴더 아래 (예: '<uid>/appeal-1.pdf'), 임의 규칙
  if v_file is not null and (
    char_length(v_file) > 500
    or v_file not like v_uid::text || '/_%'
    or v_file like '%..%'
  ) then
    raise exception 'invalid_file';
  end if;
  if v_pen.lifted_at is not null then
    raise exception 'already_lifted';
  end if;
  if exists (select 1 from public.appeals where penalty_id = p_penalty_id) then
    raise exception 'appeal_exists';
  end if;

  begin
    insert into public.appeals (graduate_id, penalty_id, reason, file_url)
    values (v_uid, p_penalty_id, v_reason, v_file)
    returning * into v_appeal;
  exception when unique_violation then
    raise exception 'appeal_exists';
  end;

  -- 답할 사람(담당 상담사, 그 프로그램 운영 상담사)에게 알림
  for v_staff in
    select g.counselor_id from public.graduates g where g.user_id = v_uid and g.counselor_id is not null
    union
    select po.counselor_id
    from public.applications a
    join public.program_operators po on po.program_id = a.program_id
    where a.id = v_pen.application_id
  loop
    perform public.enqueue_notification(
      v_staff,
      'appeal_submitted',
      v_appeal.id::text,
      jsonb_build_object('appeal_id', v_appeal.id, 'penalty_id', p_penalty_id, 'graduate_id', v_uid)
    );
  end loop;

  return jsonb_build_object(
    'appeal_id', v_appeal.id,
    'penalty_id', p_penalty_id,
    'status', v_appeal.status,
    'file_url', v_appeal.file_url
  );
end;
$$;

create function public.answer_appeal(p_appeal_id uuid, p_decision text, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_appeal public.appeals;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_lifted boolean := false;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_appeal from public.appeals where id = p_appeal_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_appeal.penalty_id is null then
    -- 선발 결과 이의 신청은 확장 기능
    raise exception 'not_supported';
  end if;
  if not public.can_handle_penalty(v_appeal.penalty_id) then
    raise exception 'forbidden';
  end if;
  if p_decision is null or p_decision not in ('accepted', 'rejected') then
    raise exception 'invalid_decision';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;

  if v_appeal.status <> 'pending' then
    if v_appeal.status <> p_decision then
      raise exception 'already_answered';
    end if;
    return jsonb_build_object(
      'appeal_id', p_appeal_id,
      'penalty_id', v_appeal.penalty_id,
      'status', v_appeal.status,
      'penalty_lifted', v_appeal.status = 'accepted',
      'already_answered', true
    );
  end if;

  update public.appeals
  set status = p_decision, answered_by = auth.uid(), answer_reason = v_reason, answered_at = now()
  where id = p_appeal_id;

  if p_decision = 'accepted' then
    perform public.lift_penalty(v_appeal.penalty_id, v_reason);
    v_lifted := true;
  end if;

  perform public.enqueue_notification(
    v_appeal.graduate_id,
    'appeal_answered',
    p_appeal_id::text,
    jsonb_build_object(
      'appeal_id', p_appeal_id,
      'penalty_id', v_appeal.penalty_id,
      'decision', p_decision,
      'reason', v_reason
    )
  );

  return jsonb_build_object(
    'appeal_id', p_appeal_id,
    'penalty_id', v_appeal.penalty_id,
    'status', p_decision,
    'penalty_lifted', v_lifted,
    'already_answered', false
  );
end;
$$;

-- 상담사·관리자: 내가 답할 수 있는 불참 이의 신청 목록 (p_status가 null이면 전부)
create function public.penalty_appeals(p_status text default 'pending')
returns table (
  appeal_id uuid,
  graduate_id uuid,
  graduate_name text,
  penalty_id uuid,
  penalty_reason text,
  penalty_until timestamptz,
  penalty_lifted_at timestamptz,
  program_id uuid,
  program_title text,
  reason text,
  file_url text,
  status text,
  answer_reason text,
  answered_at timestamptz,
  created_at timestamptz
)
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
  select ap.id, ap.graduate_id, u.name, pe.id, pe.reason, pe.until, pe.lifted_at,
         pr.id, pr.title, ap.reason, ap.file_url, ap.status, ap.answer_reason, ap.answered_at, ap.created_at
  from public.appeals ap
  join public.penalties pe on pe.id = ap.penalty_id
  join public.users u on u.id = ap.graduate_id
  left join public.applications a on a.id = pe.application_id
  left join public.programs pr on pr.id = a.program_id
  where (p_status is null or ap.status = p_status)
    and public.can_handle_penalty(pe.id)
  order by ap.created_at;
end;
$$;

-- ───────────────────────────── 실행 권한 ─────────────────────────────

revoke all on function
  public.can_handle_penalty(uuid),
  public.selection_months_between(date, date),
  public.selection_degree_label(text),
  public.selection_check_eligibility(text, text, date, jsonb, timestamptz),
  public.selection_score(uuid, timestamptz, jsonb),
  public.selection_renumber_waitlist(uuid),
  public.selection_summary(uuid),
  public.run_selection(uuid),
  public.adjust_selection(uuid, text, text),
  public.publish_results(uuid),
  public.lift_penalty(uuid, text),
  public.record_attendance(uuid, text),
  public.submit_appeal(uuid, text, text),
  public.answer_appeal(uuid, text, text),
  public.penalty_appeals(text)
from public, anon, authenticated;

-- 클라이언트가 부르는 RPC (안에서 역할을 다시 확인)
grant execute on function
  public.run_selection(uuid),
  public.adjust_selection(uuid, text, text),
  public.publish_results(uuid),
  public.lift_penalty(uuid, text),
  public.record_attendance(uuid, text),
  public.submit_appeal(uuid, text, text),
  public.answer_appeal(uuid, text, text),
  public.penalty_appeals(text)
to authenticated;
