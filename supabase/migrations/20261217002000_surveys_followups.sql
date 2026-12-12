-- X4 프로그램 만족도와 효과 평가 · 취업 후 사후관리 (설계서 "프로그램 만족도와 효과 평가", "취업 후 사후관리")
--
-- 테이블
--   program_surveys   신청 1건당 1행. 종료 설문(점수·도움이 된 점·한 줄 의견·공개 동의) + 종료 3개월 뒤 체크인에 붙인 문항(outcome)
--   followups         취업 1건의 입사 1·3·6개월 적응 체크 (2문항 + 3개월 필요한 도움, 6개월 멘토 의향)
--
-- 함수 (클라이언트 = authenticated. anon에는 열지 않는다)
--   졸업생
--     my_program_survey(application_id) → jsonb                     설문 화면 상태
--     submit_program_survey(application_id, score, choices, comment, public_consent) → jsonb
--     checkin_extra_questions() → jsonb                             체크인 끝에 붙일 문항 목록 (아래 "체크인 문항 확장")
--     answer_checkin_extra(kind, target_id, answer) → jsonb          붙인 문항 답 저장
--     program_public_reviews(program_id) → jsonb                    지난 회차 만족도·공개 동의한 한 줄 후기 (로그인한 누구나)
--     my_followups() → jsonb                                         사후관리 화면 상태
--     submit_followup(followup_id, satisfaction, intent, help, mentor) → jsonb
--     set_followup_enabled(enabled) → jsonb                         사후관리 끄기·켜기
--   상담사·관리자
--     program_survey_reports(from, to) → jsonb                      회차 리포트 목록
--     program_survey_report(program_id) → jsonb                     회차 리포트
--     staff_followups(only_risk, limit) → jsonb                     사후관리 응답 목록 (담당 졸업생, 관리자는 전체)
--     stats_followup_retention(from, to) → jsonb                    취업 유지율(6개월 유지 비율)
--
-- 체크인 문항 확장 방식 (설계서 "종료 3개월 후: 다음 체크인에 문항 하나를 붙여 설문을 따로 보내지 않음")
--   submit_checkin과 validate_checkin_answers는 바꾸지 않는다(모르는 답 키를 거절한다). 대신
--   1) 체크인을 제출한 뒤 완료 화면이 checkin_extra_questions()로 붙일 문항을 받아 보여 주고,
--   2) 답은 answer_checkin_extra(kind, target_id, answer)로 따로 저장한다. 방금(survey.outcome_checkin_minutes 안) 낸
--      체크인 id를 함께 남겨 "그 체크인에 붙은 답"으로 본다. kind를 늘리면 다른 기능도 같은 방식으로 문항을 붙일 수 있다.
--   지금 kind는 program_outcome 하나다 (서류 제출·면접·취업 여부).
--
-- 사후관리 흐름
--   - 취업 확인(employments.verified_at이 채워짐) → 입사일 기준 1·3·6개월 followups 행과 알림(followup_due)을 예약한다.
--     예약 작업을 새로 만들지 않고, 알림의 scheduled_at을 그 시점으로 둬서 send_due_notifications가 보낸다.
--   - 퇴사 입력(end_date가 채워짐) → 남은 사후관리를 멈추고 예약 알림을 건너뛴다.
--   - 끄기 → 남은 사후관리를 멈춘다. 다시 켜면 응답 기한이 남은 것을 다시 예약한다.
--   - 위험 신호(만족도 followup.risk_satisfaction_max 이하 또는 "아니오") → 상담사 할 일(followup_risk).
--   - 6개월 응답(위험 신호 없음) → 사후관리 종료(취업 → 종결). 위험 신호가 있으면 상담사가 할 일을 마칠 때까지 종결을 미룬다.
--   - update_lifecycle(취업 확인 6개월 뒤 종결)이 사후관리가 끝나기 전에 종결하지 않도록, 시스템(로그인 없음)이 바꾸는
--     취업 → 종결은 사후관리가 남아 있는 동안 미룬다(graduates_followup_hold). 본인·상담사의 종결(연락 거부 등)과
--     파기(학번이 바뀜)는 막지 않는다.
--
-- 오류는 메시지에 코드만: not_authenticated, forbidden, not_registered, not_found, invalid_input, invalid_state,
--   survey_closed(설문 기간 아님), followup_closed(응답 기간 아님)
-- 알림 type: program_survey, followup_due (docs/notification-types.md)
-- 분석 이벤트: followup_answered (설계서 분석 이벤트 표)

-- ═════════════ 규칙 설정값 (설계서에 숫자가 없는 것은 임의 값) ═════════════

insert into public.settings (key, value, description) values
  ('survey.answer_days', '30'::jsonb, '종료 설문 응답 기간(일). 종료(또는 수료 기록) 뒤부터 (임의 값)'),
  ('survey.min_respondents', '5'::jsonb, '응답자가 이 수보다 적으면 만족도 평균을 숨긴다 (설계서: 5명 미만 숨김)'),
  ('survey.outcome_after_months', '3'::jsonb, '종료 몇 개월 뒤 체크인에 효과 문항을 붙이는지 (설계서: 3개월)'),
  ('survey.outcome_window_days', '90'::jsonb, '효과 문항을 묻는 기간(일). 이 기간이 지나면 더 묻지 않는다 (임의 값)'),
  ('survey.outcome_checkin_minutes', '60'::jsonb, '붙인 문항 답이 이 시간(분) 안에 낸 체크인에 붙는다 (임의 값)'),
  ('survey.connect_months', '3'::jsonb, '회차 리포트의 취업 연결률 기간: 종료 뒤 몇 개월 안 취업 (설계서: 3개월)'),
  ('survey.public_review_limit', '5'::jsonb, '신청 화면에 보이는 한 줄 후기 수 (임의 값)'),
  ('survey.report_comment_limit', '20'::jsonb, '회차 리포트에 보이는 한 줄 의견 수 (임의 값)'),
  ('followup.milestones', '[1, 3, 6]'::jsonb, '사후관리 시점: 입사 몇 개월 (설계서: 1·3·6개월)'),
  ('followup.send_time', '"10:00"'::jsonb, '사후관리 알림 시각(한국 시간) (임의 값)'),
  ('followup.answer_days', '30'::jsonb, '사후관리 응답 기간(일). 시점부터 (임의 값)'),
  ('followup.risk_satisfaction_max', '2'::jsonb, '업무 만족도가 이 값 이하이면 위험 신호 (설계서: 2 이하)'),
  ('followup.retention_months', '6'::jsonb, '취업 유지율 기준 개월 (설계서: 6개월 유지 비율)')
on conflict (key) do nothing;

-- ═════════════ 상담사 할 일 종류 추가: followup_risk(사후관리 확인) ═════════════
-- 다른 확장이 같은 check 제약에 값을 더해도 지워지지 않게, 지금 제약의 값 목록에 하나를 더해 다시 만든다.
do $$
declare
  v_name text;
  v_def text;
  v_vals text[];
begin
  select c.conname, pg_catalog.pg_get_constraintdef(c.oid) into v_name, v_def
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.counselor_tasks'::regclass and c.contype = 'c'
    and pg_catalog.pg_get_constraintdef(c.oid) like '%kind%'
  limit 1;
  if v_name is null then
    return;
  end if;
  if v_def like '%''followup_risk''%' then
    return;
  end if;
  v_vals := array(select m[1] from regexp_matches(v_def, '''([a-z_]+)''', 'g') m);
  execute format('alter table public.counselor_tasks drop constraint %I', v_name);
  execute format('alter table public.counselor_tasks add constraint %I check (kind = any (%L::text[]))',
                 v_name, v_vals || array['followup_risk']);
end;
$$;

-- ═════════════ 테이블 ═════════════

-- 프로그램 평가 (설계서 추가 테이블: program_surveys(신청 id, 점수, 선택 항목, 의견, 공개 동의))
create table public.program_surveys (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null unique references public.applications (id) on delete cascade,
  graduate_id uuid not null references public.graduates (user_id) on delete cascade, -- 추가(임의): RLS 판정
  program_id uuid not null references public.programs (id) on delete cascade, -- 추가(임의): 회차 집계
  -- 만족도 1~5
  score smallint check (score between 1 and 5),
  -- 도움이 된 점 (선택지 임의): job_understanding(직무 이해) documents(서류 준비) interview(면접 준비)
  -- practical(실무 경험) network(사람·정보 연결) confidence(자신감)
  choices text[] not null default '{}' check (
    choices <@ array['job_understanding', 'documents', 'interview', 'practical', 'network', 'confidence']::text[]
  ),
  comment text check (char_length(comment) <= 100), -- 한 줄 의견 (100자는 임의 값)
  public_consent boolean not null default false, -- 공개 동의: 한 줄 의견을 신청 화면에 보여도 되는지
  opens_at timestamptz, -- 추가(임의): 설문 시작 (종료 시각 또는 수료 기록 시각)
  closes_at timestamptz, -- 추가(임의): 설문 마감
  submitted_at timestamptz,
  -- 추가(임의): 종료 3개월 뒤 체크인에 붙인 문항 {"documents": bool, "interview": bool, "employed": bool}
  outcome jsonb,
  outcome_checkin_id uuid references public.checkins (id) on delete set null,
  outcome_answered_at timestamptz,
  outcome_skipped_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index program_surveys_program_idx on public.program_surveys (program_id) where submitted_at is not null;
create index program_surveys_graduate_idx on public.program_surveys (graduate_id);

-- 사후관리 응답 (설계서 확장 테이블 followups)
create table public.followups (
  id uuid primary key default gen_random_uuid(),
  employment_id uuid not null references public.employments (id) on delete cascade,
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  milestone smallint not null check (milestone between 1 and 24), -- 입사 몇 개월 (1·3·6)
  due_at timestamptz not null, -- 묻는 시각
  closes_at timestamptz not null, -- 응답 마감 (임의: followup.answer_days)
  satisfaction smallint check (satisfaction between 1 and 5), -- 업무 만족도
  -- 계속 다닐 생각: yes(예) / considering(고민 중) / no(아니오)
  intent text check (intent in ('yes', 'considering', 'no')),
  -- 3개월: 필요한 도움 job_change(이직 준비) / certificate(자격증) / none(없음)
  help_needed text check (help_needed in ('job_change', 'certificate', 'none')),
  mentor_interest boolean, -- 6개월: 후배에게 멘토가 될 의향
  risk boolean, -- 위험 신호 (만족도 2 이하 또는 "아니오")
  task_id uuid references public.counselor_tasks (id) on delete set null,
  answered_at timestamptz,
  cancelled_at timestamptz, -- 퇴사·끄기로 멈춤
  -- resigned(퇴사) / turned_off(본인이 끔)
  cancel_reason text check (cancel_reason in ('resigned', 'turned_off')),
  created_at timestamptz not null default now(),
  unique (employment_id, milestone)
);
create index followups_graduate_idx on public.followups (graduate_id, due_at);
create index followups_open_idx on public.followups (closes_at) where answered_at is null and cancelled_at is null;

create trigger program_surveys_set_updated_at before update on public.program_surveys
  for each row execute function public.set_updated_at();

-- RLS: 본인 것만 읽는다. 쓰기는 RPC만. 사후관리는 담당 상담사·관리자도 읽는다(위험 신호 확인).
-- 프로그램 설문은 직원이 행으로 읽지 않고 집계 RPC(program_survey_report)로만 본다.
alter table public.program_surveys enable row level security;
alter table public.followups enable row level security;
revoke all on table public.program_surveys, public.followups from anon, authenticated;
grant select on public.program_surveys, public.followups to authenticated;

create policy program_surveys_select_own on public.program_surveys
  for select to authenticated
  using (graduate_id = (select auth.uid()));

create policy followups_select_own on public.followups
  for select to authenticated
  using (graduate_id = (select auth.uid()));

create policy followups_select_staff on public.followups
  for select to authenticated
  using ((select public.is_assigned_counselor(graduate_id)) or (select public.is_admin()));

-- ═════════════ 내부 도우미 ═════════════

create function public.survey_setting_int(p_key text, p_default int)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((public.get_setting(p_key))::text::numeric::int, p_default)
$$;

-- 수료 기록 → 설문 행과 설문 알림 (설계서 "수료 처리 때 설문 링크 자동 발송").
-- 수료 → 불참으로 정정되면 아직 보내지 않은 설문 알림을 건너뛴다.
create function public.applications_program_survey()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prog public.programs%rowtype;
  v_opens timestamptz;
  v_closes timestamptz;
begin
  if new.status = 'completed' then
    select * into v_prog from public.programs where id = new.program_id;
    v_opens := greatest(now(), coalesce(v_prog.ends_at, now()));
    v_closes := v_opens + make_interval(days => public.survey_setting_int('survey.answer_days', 30));
    insert into public.program_surveys (application_id, graduate_id, program_id, opens_at, closes_at)
    values (new.id, new.graduate_id, new.program_id, v_opens, v_closes)
    on conflict (application_id) do update
      set opens_at = coalesce(public.program_surveys.opens_at, excluded.opens_at),
          closes_at = coalesce(public.program_surveys.closes_at, excluded.closes_at);
    select s.opens_at, s.closes_at into v_opens, v_closes from public.program_surveys s where s.application_id = new.id;
    perform public.enqueue_notification(
      new.graduate_id, 'program_survey', new.id::text,
      jsonb_build_object('application_id', new.id, 'program_id', v_prog.id, 'program_title', v_prog.title,
                         'closes_at', v_closes, 'expires_at', v_closes),
      v_opens, 'email'
    );
    update public.notifications
       set status = 'pending', status_reason = null, scheduled_at = greatest(now(), v_opens)
     where user_id = new.graduate_id and type = 'program_survey' and target_id = new.id::text
       and status = 'skipped' and status_reason = 'not_completed';
  elsif old.status = 'completed' then
    update public.notifications
       set status = 'skipped', status_reason = 'not_completed'
     where user_id = new.graduate_id and type = 'program_survey' and target_id = new.id::text and status = 'pending';
  end if;
  return null;
end;
$$;

create trigger applications_program_survey after update of status on public.applications
  for each row when (old.status is distinct from new.status and (new.status = 'completed' or old.status = 'completed'))
  execute function public.applications_program_survey();

-- 사후관리가 켜져 있나 (notification_prefs type 'followup_due', 행이 없으면 켜짐)
create function public.followup_enabled(p_graduate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.enabled from public.notification_prefs p where p.user_id = p_graduate_id and p.type = 'followup_due'),
    true
  )
$$;

-- 시점 시각: 입사일(없으면 확인일) + n개월, 한국 시간 followup.send_time
create function public.followup_due_at(p_start date, p_months int)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((p_start + make_interval(months => p_months))::date
          + coalesce(nullif(public.get_setting('followup.send_time') #>> '{}', '')::time, time '10:00'))
         at time zone 'Asia/Seoul'
$$;

-- 확인된 취업 1건의 사후관리를 예약한다 (멱등). 응답 기한이 이미 지난 시점은 만들지 않는다.
-- 꺼져 있으면 행은 turned_off로 멈춘 채 만들고 알림은 예약하지 않는다(다시 켜면 이어서).
-- 반환: 예약한 알림 수
create function public.schedule_followups(p_employment_id uuid)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_e public.employments%rowtype;
  v_start date;
  v_enabled boolean;
  v_answer_days int := public.survey_setting_int('followup.answer_days', 30);
  v_m int;
  v_due timestamptz;
  v_closes timestamptz;
  v_f public.followups%rowtype;
  n int := 0;
begin
  select * into v_e from public.employments where id = p_employment_id;
  if not found or v_e.verified_at is null or v_e.end_date is not null then
    return 0;
  end if;
  v_start := coalesce(v_e.start_date, (v_e.verified_at at time zone 'Asia/Seoul')::date);
  v_enabled := public.followup_enabled(v_e.graduate_id);

  for v_m in
    select x::text::int from jsonb_array_elements(coalesce(public.get_setting('followup.milestones'), '[1, 3, 6]'::jsonb)) x
    order by 1
  loop
    v_due := public.followup_due_at(v_start, v_m);
    v_closes := v_due + make_interval(days => v_answer_days);
    if v_closes <= now() then
      continue;
    end if;
    insert into public.followups (employment_id, graduate_id, milestone, due_at, closes_at, cancelled_at, cancel_reason)
    values (v_e.id, v_e.graduate_id, v_m, v_due, v_closes,
            case when v_enabled then null else now() end, case when v_enabled then null else 'turned_off' end)
    on conflict (employment_id, milestone) do nothing;
    select * into v_f from public.followups where employment_id = v_e.id and milestone = v_m;
    if v_f.answered_at is null and v_f.cancelled_at is null then
      perform public.enqueue_notification(
        v_e.graduate_id, 'followup_due', v_f.id::text,
        jsonb_build_object('followup_id', v_f.id, 'milestone', v_m, 'closes_at', v_f.closes_at, 'expires_at', v_f.closes_at),
        greatest(v_f.due_at, now()), 'email'
      );
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- 사후관리를 멈춘다: 답하지 않은 것을 cancelled로, 예약 알림은 건너뜀
create function public.cancel_followups(p_graduate_id uuid, p_employment_id uuid, p_reason text)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  n int;
begin
  with c as (
    update public.followups f
       set cancelled_at = now(), cancel_reason = p_reason
     where f.graduate_id = p_graduate_id
       and (p_employment_id is null or f.employment_id = p_employment_id)
       and f.answered_at is null and f.cancelled_at is null
    returning f.id
  )
  update public.notifications nt
     set status = 'skipped', status_reason = case when p_reason = 'turned_off' then 'pref_off' else p_reason end
    from c
   where nt.user_id = p_graduate_id and nt.type = 'followup_due' and nt.target_id = c.id::text and nt.status = 'pending';
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 취업 확인 → 예약, 퇴사 입력 → 멈춤
create function public.employments_followups()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.end_date is not null and old.end_date is null then
    perform public.cancel_followups(new.graduate_id, new.id, 'resigned');
  elsif new.verified_at is not null and old.verified_at is null and new.end_date is null then
    perform public.schedule_followups(new.id);
  end if;
  return null;
end;
$$;

create trigger employments_followups after update of verified_at, end_date on public.employments
  for each row execute function public.employments_followups();

-- 사후관리가 남아 있나: 멈추지 않은 사후관리 중 응답 기한이 남은 것, 또는 열린 사후관리 확인 할 일
create function public.followup_hold_active(p_graduate_id uuid, p_now timestamptz default now())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
      select 1
      from public.followups f
      join public.employments e on e.id = f.employment_id and e.end_date is null and e.verified_at is not null
      where f.graduate_id = p_graduate_id and f.cancelled_at is null and f.answered_at is null and f.closes_at > p_now
    )
    or exists (
      select 1 from public.counselor_tasks t
      where t.graduate_id = p_graduate_id and t.kind = 'followup_risk' and t.done_at is null
    )
$$;

-- 시스템(로그인 없음, 예약 작업 update_lifecycle)이 바꾸는 취업 → 종결을 사후관리가 끝날 때까지 미룬다.
-- 본인·상담사가 바꾸는 종결(연락 거부·진학 확인)과 파기(학번이 바뀜)는 그대로 둔다.
create function public.graduates_followup_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     and new.student_no is not distinct from old.student_no
     and public.followup_hold_active(new.user_id) then
    return null;
  end if;
  return new;
end;
$$;

create trigger graduates_followup_hold before update of status on public.graduates
  for each row when (old.status = 'employed' and new.status = 'closed')
  execute function public.graduates_followup_hold();

-- ═════════════ 프로그램 설문 (졸업생) ═════════════

-- my_program_survey(application_id): 본인 신청만. 수료하지 않은 신청이면 not_found.
-- 반환: {application_id, program_id, program_title, ends_at, opens_at, closes_at, open, submitted_at,
--        score, choices, comment, public_consent}
create function public.my_program_survey(p_application_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_app public.applications%rowtype;
  v_prog public.programs%rowtype;
  v_s public.program_surveys%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_app from public.applications where id = p_application_id;
  if not found or v_app.graduate_id <> v_uid or v_app.status <> 'completed' then
    raise exception 'not_found';
  end if;
  select * into v_prog from public.programs where id = v_app.program_id;
  select * into v_s from public.program_surveys where application_id = p_application_id;
  return jsonb_build_object(
    'application_id', v_app.id,
    'program_id', v_prog.id,
    'program_title', v_prog.title,
    'ends_at', v_prog.ends_at,
    'opens_at', v_s.opens_at,
    'closes_at', v_s.closes_at,
    'open', v_s.opens_at is not null and now() >= v_s.opens_at and now() < v_s.closes_at,
    'submitted_at', v_s.submitted_at,
    'score', v_s.score,
    'choices', to_jsonb(coalesce(v_s.choices, '{}')),
    'comment', v_s.comment,
    'public_consent', coalesce(v_s.public_consent, false)
  );
end;
$$;

-- submit_program_survey: 3문항(만족도 1~5 필수, 도움이 된 점 0개 이상, 한 줄 의견 선택) + 공개 동의.
-- 설문 기간 안에는 다시 보내면 덮어쓴다(같은 값이면 결과 같음). 기간 밖이면 survey_closed.
-- 반환: {application_id, submitted_at, score, public_consent}
create function public.submit_program_survey(
  p_application_id uuid, p_score int, p_choices text[], p_comment text, p_public_consent boolean
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_app public.applications%rowtype;
  v_s public.program_surveys%rowtype;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_choices text[] := coalesce(p_choices, '{}');
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  select * into v_app from public.applications where id = p_application_id;
  if not found or v_app.graduate_id <> v_uid or v_app.status <> 'completed' then
    raise exception 'not_found';
  end if;
  if p_score is null or p_score not between 1 and 5
     or (select count(distinct c) <> count(*) from unnest(v_choices) c)
     or not v_choices <@ array['job_understanding', 'documents', 'interview', 'practical', 'network', 'confidence']::text[]
     or char_length(v_comment) > 100 or v_comment ~ '<[a-zA-Z/!]' then
    raise exception 'invalid_input';
  end if;
  select * into v_s from public.program_surveys where application_id = p_application_id for update;
  if not found or v_s.opens_at is null or now() < v_s.opens_at or now() >= v_s.closes_at then
    raise exception 'survey_closed';
  end if;
  update public.program_surveys
     set score = p_score,
         choices = array(select distinct c from unnest(v_choices) c order by c),
         comment = v_comment,
         public_consent = coalesce(p_public_consent, false) and v_comment is not null,
         submitted_at = coalesce(submitted_at, now())
   where id = v_s.id
  returning * into v_s;
  return jsonb_build_object('application_id', v_s.application_id, 'submitted_at', v_s.submitted_at,
                            'score', v_s.score, 'public_consent', v_s.public_consent);
end;
$$;

-- ═════════════ 체크인 문항 확장 ═════════════

-- 체크인 끝에 붙일 문항. 지금은 program_outcome 하나:
--   수료한 프로그램이 끝난 지 survey.outcome_after_months(3)개월이 지났고, 묻는 기간(survey.outcome_window_days) 안이며,
--   아직 답하거나 건너뛰지 않은 것 중 가장 오래된 1개.
-- 반환: [{kind: 'program_outcome', target_id: 신청 id, program_title, ended_at}]
create function public.checkin_extra_questions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_after int := public.survey_setting_int('survey.outcome_after_months', 3);
  v_window int := public.survey_setting_int('survey.outcome_window_days', 90);
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select coalesce(jsonb_agg(q), '[]'::jsonb) into v_out
  from (
    select jsonb_build_object('kind', 'program_outcome', 'target_id', a.id, 'program_title', p.title, 'ended_at', p.ends_at) as q
    from public.applications a
    join public.programs p on p.id = a.program_id
    left join public.program_surveys s on s.application_id = a.id
    where a.graduate_id = v_uid and a.status = 'completed'
      and coalesce(p.ends_at, p.starts_at) is not null
      and now() >= coalesce(p.ends_at, p.starts_at) + make_interval(months => v_after)
      and now() < coalesce(p.ends_at, p.starts_at) + make_interval(months => v_after) + make_interval(days => v_window)
      and s.outcome_answered_at is null and s.outcome_skipped_at is null
    order by coalesce(p.ends_at, p.starts_at), a.id
    limit 1
  ) x;
  return v_out;
end;
$$;

-- 붙인 문항 답 저장. kind = 'program_outcome', target_id = 신청 id,
-- answer = {"documents": bool, "interview": bool, "employed": bool} 또는 {"skip": true}.
-- 방금(survey.outcome_checkin_minutes 안) 낸 체크인이 있어야 한다 (없으면 invalid_state). 이미 답했으면 그대로 돌려준다.
-- 반환: {kind, target_id, answered_at, skipped, checkin_id}
create function public.answer_checkin_extra(p_kind text, p_target_id uuid, p_answer jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_app public.applications%rowtype;
  v_prog public.programs%rowtype;
  v_s public.program_surveys%rowtype;
  v_checkin uuid;
  v_skip boolean;
  v_outcome jsonb;
  v_after int := public.survey_setting_int('survey.outcome_after_months', 3);
  v_window int := public.survey_setting_int('survey.outcome_window_days', 90);
  v_base timestamptz;
  k text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  if p_kind is distinct from 'program_outcome' then
    raise exception 'invalid_input' using detail = 'kind';
  end if;
  if p_answer is null or jsonb_typeof(p_answer) <> 'object' then
    raise exception 'invalid_input' using detail = 'answer';
  end if;
  select * into v_app from public.applications where id = p_target_id;
  if not found or v_app.graduate_id <> v_uid or v_app.status <> 'completed' then
    raise exception 'not_found';
  end if;

  select * into v_s from public.program_surveys where application_id = v_app.id for update;
  if found and (v_s.outcome_answered_at is not null or v_s.outcome_skipped_at is not null) then
    return jsonb_build_object('kind', p_kind, 'target_id', v_app.id, 'answered_at', v_s.outcome_answered_at,
                              'skipped', v_s.outcome_skipped_at is not null, 'checkin_id', v_s.outcome_checkin_id);
  end if;

  select * into v_prog from public.programs where id = v_app.program_id;
  v_base := coalesce(v_prog.ends_at, v_prog.starts_at);
  if v_base is null or now() < v_base + make_interval(months => v_after)
     or now() >= v_base + make_interval(months => v_after) + make_interval(days => v_window) then
    raise exception 'invalid_state';
  end if;

  select c.id into v_checkin from public.checkins c
  where c.graduate_id = v_uid
    and c.created_at > now() - make_interval(mins => public.survey_setting_int('survey.outcome_checkin_minutes', 60))
  order by c.created_at desc limit 1;
  if v_checkin is null then
    raise exception 'invalid_state' using detail = 'no_recent_checkin';
  end if;

  v_skip := coalesce(p_answer ->> 'skip', 'false') = 'true';
  if not v_skip then
    for k in select jsonb_object_keys(p_answer) loop
      if k not in ('documents', 'interview', 'employed') or jsonb_typeof(p_answer -> k) <> 'boolean' then
        raise exception 'invalid_input' using detail = k;
      end if;
    end loop;
    v_outcome := jsonb_build_object(
      'documents', coalesce((p_answer ->> 'documents')::boolean, false),
      'interview', coalesce((p_answer ->> 'interview')::boolean, false),
      'employed', coalesce((p_answer ->> 'employed')::boolean, false)
    );
  end if;

  insert into public.program_surveys (application_id, graduate_id, program_id)
  values (v_app.id, v_uid, v_app.program_id)
  on conflict (application_id) do nothing;
  update public.program_surveys
     set outcome = v_outcome,
         outcome_checkin_id = v_checkin,
         outcome_answered_at = case when v_skip then null else now() end,
         outcome_skipped_at = case when v_skip then now() end
   where application_id = v_app.id
  returning * into v_s;
  return jsonb_build_object('kind', p_kind, 'target_id', v_app.id, 'answered_at', v_s.outcome_answered_at,
                            'skipped', v_skip, 'checkin_id', v_checkin);
end;
$$;

-- ═════════════ 공개 후기 (프로그램 상세) ═════════════

-- 같은 회차 묶음(series)에서 이미 끝난 회차의 만족도와, 작성자가 공개에 동의한 한 줄 후기.
-- 응답자가 survey.min_respondents(5) 미만이면 평균을 숨긴다. 이름 등 작성자를 알 수 있는 값은 내보내지 않는다.
-- 반환: {respondents, avg_score|null, hidden, reviews: [{comment, round_title, ended_at}]}
create function public.program_public_reviews(p_program_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_series uuid;
  v_min int := public.survey_setting_int('survey.min_respondents', 5);
  v_limit int := public.survey_setting_int('survey.public_review_limit', 5);
  v_n int;
  v_avg numeric;
  v_reviews jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select coalesce(p.series_id, p.id) into v_series from public.programs p where p.id = p_program_id;
  if v_series is null then
    raise exception 'not_found';
  end if;
  select count(*), round(avg(s.score), 1) into v_n, v_avg
  from public.program_surveys s
  join public.programs p on p.id = s.program_id
  where coalesce(p.series_id, p.id) = v_series and p.status <> 'cancelled' and p.ends_at < now()
    and s.submitted_at is not null;
  select coalesce(jsonb_agg(r order by r ->> 'submitted_at' desc), '[]'::jsonb) into v_reviews
  from (
    select jsonb_build_object('comment', s.comment, 'round_title', p.title, 'ended_at', p.ends_at,
                              'submitted_at', s.submitted_at) as r
    from public.program_surveys s
    join public.programs p on p.id = s.program_id
    where coalesce(p.series_id, p.id) = v_series and p.status <> 'cancelled' and p.ends_at < now()
      and s.submitted_at is not null and s.public_consent and s.comment is not null
    order by s.submitted_at desc
    limit v_limit
  ) x;
  return jsonb_build_object(
    'respondents', v_n,
    'avg_score', case when v_n >= v_min then v_avg end,
    'hidden', v_n > 0 and v_n < v_min,
    'reviews', (select coalesce(jsonb_agg(e - 'submitted_at'), '[]'::jsonb) from jsonb_array_elements(v_reviews) e)
  );
end;
$$;

-- ═════════════ 회차 리포트 (상담사·관리자) ═════════════

-- 회차 하나 (설계서: 신청 수, 경쟁률, 출석률, 수료율, 만족도, 3개월 안 취업 연결률 + 비참여자 비교).
-- 정의 (임의):
--   신청 수 = 취소·운영 취소를 뺀 신청, 경쟁률 = 신청 수 ÷ 정원
--   확정 인원 = 확정·수료·불참, 출석률 = (확정 인원 − 불참) ÷ 확정 인원, 수료율 = 수료 ÷ (수료 + 불참) (통계 화면과 같음)
--   만족도 = 제출한 설문 평균. 응답자가 survey.min_respondents(5) 미만이면 숨김(평균·선택 항목·의견 모두)
--   취업 연결률 = 수료자 중 확인된 취업(입사일, 없으면 확인일)이 [시작일, 종료일 + survey.connect_months] 안인 비율
--   비참여자 = 종료 전에 가입한 승인된 졸업생 중 이 회차 수료자가 아니고, 시작일에 다니던 확인된 직장이 없는 사람.
--     같은 기간 안 취업 비율을 옆에 둔다 (프로그램 덕분이라고 단정하지 않는다)
--   3개월 뒤 응답 = 체크인에 붙인 문항(서류 제출·면접·취업) 응답 수와 비율
--   사람 수·비율 칸은 1~4명이면 "<5" (stats_cell, stats_rate)
create function public.program_survey_report(p_program_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_p public.programs%rowtype;
  v_min int := public.survey_setting_int('survey.min_respondents', 5);
  v_months int := public.survey_setting_int('survey.connect_months', 3);
  v_comment_limit int := public.survey_setting_int('survey.report_comment_limit', 20);
  v_start date;
  v_end date;
  v_window_end date;
  v_applied bigint;
  v_seats bigint;
  v_completed bigint;
  v_no_show bigint;
  v_resp bigint;
  v_avg numeric;
  v_choices jsonb;
  v_comments jsonb;
  v_part_emp bigint;
  v_non bigint;
  v_non_emp bigint;
  v_out_n bigint;
  v_out_doc bigint;
  v_out_int bigint;
  v_out_emp bigint;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  select * into v_p from public.programs where id = p_program_id;
  if not found then
    raise exception 'not_found';
  end if;
  v_start := (coalesce(v_p.starts_at, v_p.ends_at, v_p.apply_closes_at) at time zone 'Asia/Seoul')::date;
  v_end := (coalesce(v_p.ends_at, v_p.starts_at, v_p.apply_closes_at) at time zone 'Asia/Seoul')::date;
  v_window_end := (v_end + make_interval(months => v_months))::date;

  select
    count(*) filter (where a.status not in ('cancelled', 'op_cancelled')),
    count(*) filter (where a.status in ('confirmed', 'completed', 'no_show')),
    count(*) filter (where a.status = 'completed'),
    count(*) filter (where a.status = 'no_show')
  into v_applied, v_seats, v_completed, v_no_show
  from public.applications a where a.program_id = p_program_id;

  select count(*), round(avg(s.score), 1) into v_resp, v_avg
  from public.program_surveys s where s.program_id = p_program_id and s.submitted_at is not null;

  if v_resp >= v_min then
    select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'count', public.stats_cell(c.n)) order by c.n desc, c.code), '[]'::jsonb)
      into v_choices
    from (
      select x as code, count(*) as n
      from public.program_surveys s, unnest(s.choices) x
      where s.program_id = p_program_id and s.submitted_at is not null
      group by x
    ) c;
    select coalesce(jsonb_agg(jsonb_build_object('comment', s.comment, 'score', s.score) order by s.submitted_at desc), '[]'::jsonb)
      into v_comments
    from (
      select s.comment, s.score, s.submitted_at from public.program_surveys s
      where s.program_id = p_program_id and s.submitted_at is not null and s.comment is not null
      order by s.submitted_at desc limit v_comment_limit
    ) s;
  end if;

  -- 참여자 취업 연결
  select count(distinct a.graduate_id) into v_part_emp
  from public.applications a
  join public.employments e on e.graduate_id = a.graduate_id
  where a.program_id = p_program_id and a.status = 'completed'
    and e.verified_at is not null and e.rejected_at is null
    and coalesce(e.start_date, (e.verified_at at time zone 'Asia/Seoul')::date) between v_start and v_window_end;

  -- 비참여자
  with base as (
    select g.user_id
    from public.graduates g
    join public.users u on u.id = g.user_id and u.role = 'graduate'
    where g.approval_status = 'approved' and g.student_no not like 'purged:%'
      and g.created_at < (v_end::timestamp at time zone 'Asia/Seoul')
      and not exists (
        select 1 from public.applications a
        where a.program_id = p_program_id and a.graduate_id = g.user_id and a.status = 'completed'
      )
      and not exists (
        select 1 from public.employments e
        where e.graduate_id = g.user_id and e.verified_at is not null and e.rejected_at is null
          and coalesce(e.start_date, (e.verified_at at time zone 'Asia/Seoul')::date) < v_start
          and (e.end_date is null or e.end_date >= v_start)
      )
  )
  select count(*),
         count(*) filter (where exists (
           select 1 from public.employments e
           where e.graduate_id = b.user_id and e.verified_at is not null and e.rejected_at is null
             and coalesce(e.start_date, (e.verified_at at time zone 'Asia/Seoul')::date) between v_start and v_window_end
         ))
    into v_non, v_non_emp
  from base b;

  select count(*),
         count(*) filter (where (s.outcome ->> 'documents')::boolean),
         count(*) filter (where (s.outcome ->> 'interview')::boolean),
         count(*) filter (where (s.outcome ->> 'employed')::boolean)
    into v_out_n, v_out_doc, v_out_int, v_out_emp
  from public.program_surveys s where s.program_id = p_program_id and s.outcome_answered_at is not null;

  return jsonb_build_object(
    'program', jsonb_build_object('id', v_p.id, 'title', v_p.title, 'type', v_p.type, 'selection_type', v_p.selection_type,
                                  'capacity', v_p.capacity, 'starts_at', v_p.starts_at, 'ends_at', v_p.ends_at,
                                  'status', v_p.status),
    'applied', v_applied,
    'ratio', round(v_applied::numeric / v_p.capacity, 2),
    'seats', public.stats_cell(v_seats),
    'completed', public.stats_cell(v_completed),
    'no_show', public.stats_cell(v_no_show),
    'attendance_rate', public.stats_rate(v_seats - v_no_show, v_seats),
    'completion_rate', public.stats_rate(v_completed, v_completed + v_no_show),
    'respondents', public.stats_cell(v_resp),
    'response_rate', public.stats_rate(v_resp, v_completed),
    'satisfaction_hidden', v_resp < v_min,
    'avg_score', case when v_resp >= v_min then v_avg end,
    'choices', coalesce(v_choices, '[]'::jsonb),
    'comments', coalesce(v_comments, '[]'::jsonb),
    'connect', jsonb_build_object(
      'months', v_months,
      'window_start', v_start,
      'window_end', v_window_end,
      'complete', (now() at time zone 'Asia/Seoul')::date > v_window_end,
      'participants', public.stats_cell(v_completed),
      'participants_employed', public.stats_cell(v_part_emp),
      'participant_rate', public.stats_rate(v_part_emp, v_completed),
      'others', public.stats_cell(v_non),
      'others_employed', public.stats_cell(v_non_emp),
      'other_rate', public.stats_rate(v_non_emp, v_non)
    ),
    'outcome', jsonb_build_object(
      'answered', public.stats_cell(v_out_n),
      'documents_rate', public.stats_rate(v_out_doc, v_out_n),
      'interview_rate', public.stats_rate(v_out_int, v_out_n),
      'employed_rate', public.stats_rate(v_out_emp, v_out_n)
    ),
    'generated_at', now()
  );
end;
$$;

-- 회차 리포트 목록: 종료 시각(없으면 시작 시각)이 [from, to) 안인 프로그램 (운영 취소 제외), 최근 종료 순.
-- 반환: [{program_id, title, type, selection_type, ends_at, applied, completed, respondents, avg_score|null,
--         satisfaction_hidden, connect_complete}]
create function public.program_survey_reports(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_min int := public.survey_setting_int('survey.min_respondents', 5);
  v_months int := public.survey_setting_int('survey.connect_months', 3);
  v_out jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  if p_from is null or p_to is null or p_from >= p_to then
    raise exception 'invalid_input';
  end if;
  select coalesce(jsonb_agg(r order by (r ->> 'ends_at') desc nulls last), '[]'::jsonb) into v_out
  from (
    select jsonb_build_object(
      'program_id', p.id,
      'title', p.title,
      'type', p.type,
      'selection_type', p.selection_type,
      'ends_at', coalesce(p.ends_at, p.starts_at),
      'applied', (select count(*) from public.applications a where a.program_id = p.id
                    and a.status not in ('cancelled', 'op_cancelled')),
      'completed', public.stats_cell((select count(*) from public.applications a where a.program_id = p.id and a.status = 'completed')),
      'respondents', public.stats_cell(sv.n),
      'avg_score', case when sv.n >= v_min then sv.avg end,
      'satisfaction_hidden', sv.n < v_min,
      'connect_complete', now() >= coalesce(p.ends_at, p.starts_at) + make_interval(months => v_months)
    ) as r
    from public.programs p
    cross join lateral (
      select count(*) as n, round(avg(s.score), 1) as avg
      from public.program_surveys s where s.program_id = p.id and s.submitted_at is not null
    ) sv
    where p.status <> 'cancelled'
      and coalesce(p.ends_at, p.starts_at) >= p_from and coalesce(p.ends_at, p.starts_at) < p_to
  ) x;
  return v_out;
end;
$$;

-- ═════════════ 사후관리 (졸업생) ═════════════

-- my_followups(): {enabled, employment: {id, company, job_title, start_date}|null,
--   items: [{id, milestone, due_at, closes_at, state: upcoming|open|answered|missed|stopped, extra: help|mentor|null,
--            satisfaction, intent, help_needed, mentor_interest, answered_at}]}
create function public.my_followups()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_emp jsonb;
  v_items jsonb;
  v_final int;
  v_help_m int;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select max(x::text::int), min(x::text::int) filter (where x::text::int > 1)
    into v_final, v_help_m
  from jsonb_array_elements(coalesce(public.get_setting('followup.milestones'), '[1, 3, 6]'::jsonb)) x;
  select jsonb_build_object('id', e.id, 'company', e.company, 'job_title', e.job_title, 'start_date', e.start_date)
    into v_emp
  from public.employments e
  where e.graduate_id = v_uid and e.verified_at is not null and e.end_date is null and e.rejected_at is null
  order by e.verified_at desc limit 1;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'milestone', f.milestone, 'due_at', f.due_at, 'closes_at', f.closes_at,
      'state', case
        when f.answered_at is not null then 'answered'
        when f.cancelled_at is not null then 'stopped'
        when now() >= f.closes_at then 'missed'
        when now() < f.due_at then 'upcoming'
        else 'open' end,
      'extra', case when f.milestone = v_final then 'mentor' when f.milestone = v_help_m then 'help' end,
      'satisfaction', f.satisfaction, 'intent', f.intent, 'help_needed', f.help_needed,
      'mentor_interest', f.mentor_interest, 'answered_at', f.answered_at
    ) order by f.due_at), '[]'::jsonb)
    into v_items
  from public.followups f
  where f.graduate_id = v_uid
    and (v_emp is null or f.employment_id = (v_emp ->> 'id')::uuid);
  if v_emp is null then
    v_items := '[]'::jsonb;
  end if;
  return jsonb_build_object('enabled', public.followup_enabled(v_uid), 'employment', v_emp, 'items', v_items);
end;
$$;

-- submit_followup: 2문항(업무 만족도 1~5, 계속 다닐 생각 yes|considering|no) + 3개월 필요한 도움(job_change|certificate|none)
-- + 6개월(마지막 시점) 멘토 의향(bool). 응답 기간(due_at ~ closes_at) 안에만. 이미 답했으면 처음 답을 그대로 돌려준다.
-- 위험 신호면 상담사 할 일(followup_risk, target = 사후관리 id). 마지막 시점이고 위험 신호가 없으면 사후관리 종료(취업 → 종결).
-- 반환: {followup_id, milestone, answered_at, counselor_will_contact, next: job_change_counsel|mentor_guide|null, closed}
create function public.submit_followup(
  p_followup_id uuid, p_satisfaction int, p_intent text, p_help text default null, p_mentor boolean default null
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_f public.followups%rowtype;
  v_final int;
  v_help_m int;
  v_risk boolean;
  v_counselor uuid;
  v_task uuid;
  v_closed boolean := false;
  v_next text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  select * into v_f from public.followups where id = p_followup_id for update;
  if not found or v_f.graduate_id <> v_uid then
    raise exception 'not_found';
  end if;
  select max(x::text::int), min(x::text::int) filter (where x::text::int > 1)
    into v_final, v_help_m
  from jsonb_array_elements(coalesce(public.get_setting('followup.milestones'), '[1, 3, 6]'::jsonb)) x;

  if v_f.answered_at is null then
    if v_f.cancelled_at is not null or now() < v_f.due_at or now() >= v_f.closes_at then
      raise exception 'followup_closed';
    end if;
    if p_satisfaction is null or p_satisfaction not between 1 and 5
       or p_intent is null or p_intent not in ('yes', 'considering', 'no')
       or (v_f.milestone = v_help_m and v_f.milestone <> v_final
           and (p_help is null or p_help not in ('job_change', 'certificate', 'none')))
       or (v_f.milestone = v_final and p_mentor is null) then
      raise exception 'invalid_input';
    end if;
    v_risk := p_satisfaction <= public.survey_setting_int('followup.risk_satisfaction_max', 2) or p_intent = 'no';
    if v_risk then
      v_counselor := public.ensure_graduate_counselor(v_uid);
      insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at, target_id)
      values (v_counselor, v_uid, 'followup_risk', now(), v_f.id)
      on conflict (kind, target_id) where done_at is null and target_id is not null do nothing
      returning id into v_task;
    end if;
    update public.followups
       set satisfaction = p_satisfaction,
           intent = p_intent,
           help_needed = case when v_f.milestone = v_help_m and v_f.milestone <> v_final then p_help end,
           mentor_interest = case when v_f.milestone = v_final then p_mentor end,
           risk = v_risk,
           task_id = v_task,
           answered_at = now()
     where id = v_f.id
    returning * into v_f;
    update public.notifications
       set status = 'skipped', status_reason = 'answered'
     where user_id = v_uid and type = 'followup_due' and target_id = v_f.id::text and status = 'pending';
    perform public.log_event('followup_answered', v_uid, jsonb_build_object('milestone', v_f.milestone));

    if v_f.milestone = v_final and not v_risk then
      update public.graduates set status = 'closed' where user_id = v_uid and status = 'employed';
      v_closed := found;
    end if;
  end if;

  v_next := case
    when v_f.milestone = v_final and v_f.mentor_interest then 'mentor_guide'
    when v_f.help_needed = 'job_change' then 'job_change_counsel'
  end;
  return jsonb_build_object(
    'followup_id', v_f.id, 'milestone', v_f.milestone, 'answered_at', v_f.answered_at,
    'counselor_will_contact', coalesce(v_f.risk, false), 'next', v_next, 'closed', v_closed
  );
end;
$$;

-- set_followup_enabled(enabled): 졸업생 본인. 끄면 남은 사후관리를 멈추고 예약 알림을 건너뛴다.
-- 켜면 지금 다니는(확인된) 직장의 사후관리 중 응답 기한이 남은 것을 다시 예약한다. 같은 값을 다시 보내도 결과가 같다.
-- 반환: {enabled}
create function public.set_followup_enabled(p_enabled boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_e uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  if p_enabled is null then
    raise exception 'invalid_input';
  end if;
  insert into public.notification_prefs (user_id, type, enabled)
  values (v_uid, 'followup_due', p_enabled)
  on conflict (user_id, type) do update set enabled = excluded.enabled;

  if not p_enabled then
    perform public.cancel_followups(v_uid, null, 'turned_off');
  else
    for v_e in
      select e.id from public.employments e
      where e.graduate_id = v_uid and e.verified_at is not null and e.end_date is null and e.rejected_at is null
    loop
      update public.followups f
         set cancelled_at = null, cancel_reason = null
       where f.employment_id = v_e and f.cancel_reason = 'turned_off' and f.answered_at is null and f.closes_at > now();
      update public.notifications nt
         set status = 'pending', status_reason = null, scheduled_at = greatest(f.due_at, now())
        from public.followups f
       where f.employment_id = v_e and f.cancelled_at is null and f.answered_at is null
         and nt.user_id = v_uid and nt.type = 'followup_due' and nt.target_id = f.id::text and nt.status = 'skipped';
      perform public.schedule_followups(v_e);
    end loop;
  end if;
  return jsonb_build_object('enabled', public.followup_enabled(v_uid));
end;
$$;

-- ═════════════ 사후관리 (상담사·관리자) ═════════════

-- staff_followups(only_risk, limit): 응답한 사후관리. 상담사는 담당 졸업생만, 관리자는 전체. 위험 신호·최근 순.
-- 반환: [{followup_id, graduate_id, graduate_name, company, milestone, answered_at, satisfaction, intent,
--         help_needed, mentor_interest, risk, task_id, task_done}]
create function public.staff_followups(p_only_risk boolean default false, p_limit int default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  v_admin := public.is_admin();
  select coalesce(jsonb_agg(r), '[]'::jsonb) into v_out
  from (
    select jsonb_build_object(
      'followup_id', f.id, 'graduate_id', f.graduate_id, 'graduate_name', u.name, 'company', e.company,
      'milestone', f.milestone, 'answered_at', f.answered_at, 'satisfaction', f.satisfaction, 'intent', f.intent,
      'help_needed', f.help_needed, 'mentor_interest', f.mentor_interest, 'risk', coalesce(f.risk, false),
      'task_id', f.task_id, 'task_done', t.done_at is not null
    ) as r
    from public.followups f
    join public.graduates g on g.user_id = f.graduate_id
    join public.users u on u.id = f.graduate_id
    join public.employments e on e.id = f.employment_id
    left join public.counselor_tasks t on t.id = f.task_id
    where f.answered_at is not null
      and (v_admin or g.counselor_id = v_uid)
      and (not coalesce(p_only_risk, false) or f.risk)
    order by (coalesce(f.risk, false) and t.done_at is null) desc, f.answered_at desc
    limit greatest(1, least(coalesce(p_limit, 100), 500))
  ) x;
  return v_out;
end;
$$;

-- 취업 유지율 (설계서 "사후관리 응답은 취업 유지율 지표(6개월 유지 비율)를 계산하는 데 쓴다").
-- 정의 (임의): 확인된 취업 중 입사(없으면 확인일) + followup.retention_months(6)개월이 [from, to) 안이고 지금보다 앞선 건이 대상.
--   유지 = 그 시점까지 퇴사일이 없거나 퇴사일이 그 시점 뒤. 6개월 응답으로 계속 다닌다고 답한 수도 함께 센다.
--   시점별 응답: 기간 안에 묻는 시각이 온 사후관리 중 응답 수, 위험 신호 수.
-- 반환: {months, cohort, retained, rate, confirmed_by_followup, milestones: [{milestone, due, answered, response_rate, risk}]}
create function public.stats_followup_retention(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_months int := public.survey_setting_int('followup.retention_months', 6);
  v_cohort bigint;
  v_retained bigint;
  v_confirmed bigint;
  v_ms jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  if p_from is null or p_to is null or p_from >= p_to then
    raise exception 'invalid_input';
  end if;
  with c as (
    select e.id, e.end_date,
           (coalesce(e.start_date, (e.verified_at at time zone 'Asia/Seoul')::date) + make_interval(months => v_months))::date as mark
    from public.employments e
    where e.verified_at is not null and e.rejected_at is null
  )
  select count(*),
         count(*) filter (where c.end_date is null or c.end_date >= c.mark),
         count(*) filter (where exists (
           select 1 from public.followups f
           where f.employment_id = c.id and f.answered_at is not null and f.intent in ('yes', 'considering')
             and f.milestone = v_months
         ))
    into v_cohort, v_retained, v_confirmed
  from c
  where (c.mark::timestamp at time zone 'Asia/Seoul') >= p_from
    and (c.mark::timestamp at time zone 'Asia/Seoul') < p_to
    and (c.mark::timestamp at time zone 'Asia/Seoul') <= now();

  select coalesce(jsonb_agg(jsonb_build_object(
      'milestone', m.milestone, 'due', public.stats_cell(m.due), 'answered', public.stats_cell(m.answered),
      'response_rate', public.stats_rate(m.answered, m.due, false), 'risk', public.stats_cell(m.risk)
    ) order by m.milestone), '[]'::jsonb)
    into v_ms
  from (
    select f.milestone, count(*) as due, count(f.answered_at) as answered, count(*) filter (where f.risk) as risk
    from public.followups f
    where f.due_at >= p_from and f.due_at < p_to and f.due_at <= now()
      and (f.cancel_reason is distinct from 'turned_off')
    group by f.milestone
  ) m;

  return jsonb_build_object(
    'months', v_months,
    'cohort', public.stats_cell(v_cohort),
    'retained', public.stats_cell(v_retained),
    'rate', public.stats_rate(v_retained, v_cohort, false),
    'confirmed_by_followup', public.stats_cell(v_confirmed),
    'milestones', v_ms
  );
end;
$$;

-- ═════════════ 이미 확인된 취업의 사후관리 (이 마이그레이션 전에 확인된 것) ═════════════

do $$
declare
  v_id uuid;
begin
  for v_id in
    select e.id from public.employments e
    join public.graduates g on g.user_id = e.graduate_id and g.status = 'employed'
    where e.verified_at is not null and e.end_date is null and e.rejected_at is null
  loop
    perform public.schedule_followups(v_id);
  end loop;
end;
$$;

-- ═════════════ 함수 실행 권한 ═════════════

revoke all on function
  public.survey_setting_int(text, int),
  public.applications_program_survey(),
  public.followup_enabled(uuid),
  public.followup_due_at(date, int),
  public.schedule_followups(uuid),
  public.cancel_followups(uuid, uuid, text),
  public.employments_followups(),
  public.followup_hold_active(uuid, timestamptz),
  public.graduates_followup_hold(),
  public.my_program_survey(uuid),
  public.submit_program_survey(uuid, int, text[], text, boolean),
  public.checkin_extra_questions(),
  public.answer_checkin_extra(text, uuid, jsonb),
  public.program_public_reviews(uuid),
  public.program_survey_report(uuid),
  public.program_survey_reports(timestamptz, timestamptz),
  public.my_followups(),
  public.submit_followup(uuid, int, text, text, boolean),
  public.set_followup_enabled(boolean),
  public.staff_followups(boolean, int),
  public.stats_followup_retention(timestamptz, timestamptz)
from public, anon, authenticated;

grant execute on function
  public.my_program_survey(uuid),
  public.submit_program_survey(uuid, int, text[], text, boolean),
  public.checkin_extra_questions(),
  public.answer_checkin_extra(text, uuid, jsonb),
  public.program_public_reviews(uuid),
  public.program_survey_report(uuid),
  public.program_survey_reports(timestamptz, timestamptz),
  public.my_followups(),
  public.submit_followup(uuid, int, text, text, boolean),
  public.set_followup_enabled(boolean),
  public.staff_followups(boolean, int),
  public.stats_followup_retention(timestamptz, timestamptz)
to authenticated;
