-- 확장 X12 동문 멘토링 매칭 (설계서 "동문 멘토링 매칭")
--
-- 기능 스위치 'mentoring' (기본 꺼짐). 설계서 결정 항목 "멘토 모집 방식"이 아직 정해지지 않았다.
--
-- 테이블 (설계서 "추가 테이블": mentors·mentor_requests·mentor_sessions, mentor_reports는 이름 임의)
--   mentors          멘토 프로필(직무, 업종, 연차, 출신 학과, 근무 지역, 가능한 주제, 월 최대 대화 수, 회사명 공개 범위)
--                    상태: invited(팀이 초대, 프로필 전) → pending(재직 확인 대기) → approved / rejected, suspended(신고 검토 결과)
--   mentor_requests  멘티 신청(주제, 질문 3개). pending → accepted / declined / expired(7일) / cancelled / stopped(신고) / completed
--   mentor_sessions  일정(멘토가 시간 3개 제시 → 멘티 선택), 화상 링크, 양쪽 후기(3문항 별점 + 한 줄)
--   mentor_reports   신고. 접수 즉시 매칭을 멈추고 관리자가 검토한다
--
-- 규칙
--   - 멘토 자격: 이 시스템에서 취업 확인된 동문(employments.verified_at, 퇴사·반려 아님) 또는 팀이 초대한 동문.
--     재직 확인은 담당 상담사(없으면 관리자)가 승인한다. 등록 때 금지 사항(영업·금전·개인 연락처 요구) 동의를 받는다.
--   - 연락처(메일·전화)는 어느 RPC도 상대에게 돌려주지 않는다. 이름은 성만 남기고 가린다(임의).
--   - 후기는 상대에게 보이지 않는다. mentor_sessions는 관리자만 직접 읽고, 당사자는 RPC로 자기 후기 여부만 본다.
--   - 멘티 동시 신청 2건, 멘토 월 최대 대화 수, 신청 응답 7일, 대화 30분, 제시 시간 3개, 추천 가중치는 settings에서 읽는다.
--   - 만료(7일)는 예약 작업 mentoring_expire가 처리하고, 상태를 바꾸는 RPC도 시작할 때 한 번 부른다(예약 작업 등록 전에도 맞게).
--
-- 화면 RPC (authenticated, 안에서 역할·본인·기능 스위치를 다시 확인)
--   졸업생: mentoring_status, register_mentor, set_mentor_accepting, mentor_recommendations, mentor_profile,
--           request_mentor, my_mentor_requests, respond_mentor_request, cancel_mentor_request, propose_mentor_slots,
--           choose_mentor_slot, submit_mentor_review, report_mentor_match, mentor_activity_certificate
--   상담사·관리자: staff_mentoring_overview, invite_mentor, review_mentor, resolve_mentor_report(관리자)
-- 예약 작업 (service_role): mentoring_expire(now) — job_kind·invoke_job_function 등록은 합칠 때 (PR 표)
--
-- 오류 코드: not_authenticated, forbidden, not_registered, feature_disabled, not_eligible, not_found, invalid_state,
--   invalid_input(detail = 칸 이름), request_limit, mentor_full, request_expired, slot_past, review_not_open

-- ═════════════════════════════ 0. 기능 스위치·설정값 ═════════════════════════════

insert into public.feature_flags (name, enabled) values
  ('mentoring', false),
  ('job.mentoring_expire', true)
on conflict (name) do nothing;

insert into public.settings (key, value, description) values
  ('mentoring.request_days', '7'::jsonb, '멘토가 신청에 답하는 기한(일). 지나면 자동 만료 (설계서 7일)'),
  ('mentoring.max_active_requests', '2'::jsonb, '멘티 1인이 동시에 진행할 수 있는 신청 수 (설계서 2건)'),
  ('mentoring.match_weights', '{"job": 3, "dept": 2, "region": 1}'::jsonb,
   '멘토 추천 가중치: 같은 직무·같은 학과·같은 지역 (설계서 +3·+2·+1)'),
  ('mentoring.session_minutes', '30'::jsonb, '멘토링 대화 길이(분) (설계서 30분)'),
  ('mentoring.slot_count', '3'::jsonb, '멘토가 제시하는 가능한 시간 수 (설계서 3개)'),
  ('mentoring.slot_lead_hours', '24'::jsonb, '제시하는 시간은 지금부터 몇 시간 뒤부터 고를 수 있는지 (임의 값)'),
  ('mentoring.slot_window_days', '30'::jsonb, '제시하는 시간은 며칠 안이어야 하는지 (임의 값)'),
  ('mentoring.monthly_limit_max', '10'::jsonb, '멘토가 정할 수 있는 월 최대 대화 수의 상한 (임의 값)'),
  ('mentoring.recommend_limit', '20'::jsonb, '멘토 추천 목록에 보여 주는 최대 수 (임의 값)'),
  ('mentoring.video_link_template', '""'::jsonb,
   '화상 링크 형식. https://로 시작하고 {code}(대화마다 새 값)를 넣는다. {session}은 대화 id. 비어 있으면 링크를 만들지 않고 팀이 따로 안내 (임의 값)')
on conflict (key) do nothing;

-- ═════════════════════════════ 1. 테이블 ═════════════════════════════

create table public.mentors (
  user_id uuid primary key references public.graduates (user_id) on delete cascade,
  -- invited(초대됨) pending(재직 확인 대기) approved(승인) rejected(반려) suspended(활동 중단)
  status text not null default 'pending' check (status in ('invited', 'pending', 'approved', 'rejected', 'suspended')),
  -- employment(이 시스템에서 취업 확인) / invited(팀이 초대) — 추가(임의)
  source text not null check (source in ('employment', 'invited')),
  job text, -- 직무 대분류 코드 (public.code_label('job'))
  -- 업종 (임의 목록): manufacturing(제조) it(IT·통신) finance(금융) public(공공기관) education(교육)
  -- healthcare(보건·의료) media(미디어·문화) service(유통·서비스) construction(건설) other(기타)
  industry text check (industry in ('manufacturing', 'it', 'finance', 'public', 'education', 'healthcare', 'media',
                                    'service', 'construction', 'other')),
  years smallint check (years between 0 and 40), -- 연차
  dept text, -- 출신 학과 (등록할 때 graduates.dept를 옮겨 둔다)
  -- 근무 지역 (추가 임의, 매칭 "같은 지역"용): daegu_gyeongbuk(대구·경북) capital(수도권) other(기타 지역)
  region text check (region in ('daegu_gyeongbuk', 'capital', 'other')),
  -- 가능한 주제: job_intro(직무 소개) documents(서류) interview(면접) job_change(이직)
  topics text[] not null default '{}' check (topics <@ array['job_intro', 'documents', 'interview', 'job_change']::text[]),
  monthly_limit smallint not null default 2 check (monthly_limit between 1 and 50), -- 월 최대 대화 수 (기본 2는 임의)
  company_name text check (char_length(company_name) <= 100),
  company_public boolean not null default false, -- true: 회사명 공개 / false: 업종만 공개
  intro text check (char_length(intro) <= 200), -- 추가(임의): 한 줄 소개
  accepting boolean not null default true, -- 추가(임의): 멘토가 잠시 신청을 받지 않을 때 false
  rules_agreed_at timestamptz, -- 금지 사항(영업·금전·개인 연락처 요구) 동의 시각
  invited_by uuid references public.users (id) on delete set null,
  invited_at timestamptz,
  submitted_at timestamptz, -- 재직 확인 요청 시각
  reviewed_by uuid references public.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text check (char_length(review_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mentors_status_idx on public.mentors (status);

create table public.mentor_requests (
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null references public.mentors (user_id) on delete cascade,
  mentee_id uuid not null references public.graduates (user_id) on delete cascade,
  topic text not null check (topic in ('job_intro', 'documents', 'interview', 'job_change')),
  questions text[] not null check (cardinality(questions) = 3),
  -- pending(응답 대기) accepted(수락) declined(거절) expired(기한 지남) cancelled(취소) stopped(신고로 중단) completed(대화 마침)
  status text not null default 'pending' check (
    status in ('pending', 'accepted', 'declined', 'expired', 'cancelled', 'stopped', 'completed')
  ),
  expires_at timestamptz not null,
  responded_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check (mentor_id <> mentee_id)
);
-- 같은 멘토에게 진행 중인 신청은 하나 (버튼 연타 → 같은 신청을 돌려줌)
create unique index mentor_requests_open_pair_idx on public.mentor_requests (mentor_id, mentee_id)
  where status in ('pending', 'accepted');
create index mentor_requests_mentee_idx on public.mentor_requests (mentee_id, created_at desc);
create index mentor_requests_mentor_idx on public.mentor_requests (mentor_id, created_at desc);
create index mentor_requests_pending_idx on public.mentor_requests (expires_at) where status = 'pending';

create table public.mentor_sessions (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique references public.mentor_requests (id) on delete cascade,
  proposed_slots timestamptz[] not null default '{}',
  proposed_at timestamptz,
  scheduled_at timestamptz,
  video_url text,
  -- 후기 (상대에게 비공개, 관리자 집계용). 별점 3문항(1~5) + 한 줄
  mentee_ratings smallint[] check (mentee_ratings is null or (cardinality(mentee_ratings) = 3 and 1 <= all (mentee_ratings) and 5 >= all (mentee_ratings))),
  mentee_comment text check (char_length(mentee_comment) <= 100),
  mentee_reviewed_at timestamptz,
  mentor_ratings smallint[] check (mentor_ratings is null or (cardinality(mentor_ratings) = 3 and 1 <= all (mentor_ratings) and 5 >= all (mentor_ratings))),
  mentor_comment text check (char_length(mentor_comment) <= 100),
  mentor_reviewed_at timestamptz,
  stopped_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mentor_sessions_scheduled_idx on public.mentor_sessions (scheduled_at) where scheduled_at is not null;

-- 신고 (추가 테이블, 이름 임의)
create table public.mentor_reports (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.mentor_requests (id) on delete cascade,
  reporter_id uuid not null references public.users (id) on delete cascade,
  -- conversation(대화 화면) / review(후기)
  source text not null check (source in ('conversation', 'review')),
  -- sales(영업·권유) money(금전 요구) contact(개인 연락처 요구) harassment(불쾌한 말·행동) other(기타)
  reason text not null check (reason in ('sales', 'money', 'contact', 'harassment', 'other')),
  detail text check (char_length(detail) <= 500),
  -- open(검토 대기) / resolved(검토 끝)
  status text not null default 'open' check (status in ('open', 'resolved')),
  -- dismissed(조치 없음) / mentor_suspended(멘토 활동 중단)
  resolution text check (resolution in ('dismissed', 'mentor_suspended')),
  resolution_note text check (char_length(resolution_note) <= 500),
  resolved_by uuid references public.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (request_id, reporter_id)
);
create index mentor_reports_open_idx on public.mentor_reports (created_at) where status = 'open';

create trigger mentors_updated_at before update on public.mentors
  for each row execute function public.set_updated_at();
create trigger mentor_sessions_updated_at before update on public.mentor_sessions
  for each row execute function public.set_updated_at();

-- ═════════════════════════════ 2. RLS ═════════════════════════════
-- 화면은 RPC로만 읽고 쓴다. 직접 읽기는 본인 프로필·당사자 신청·관리자 확인용으로만 연다.
-- mentor_sessions(후기)와 mentor_reports는 관리자만 직접 읽는다 (후기는 상대에게 비공개).

alter table public.mentors enable row level security;
alter table public.mentor_requests enable row level security;
alter table public.mentor_sessions enable row level security;
alter table public.mentor_reports enable row level security;

revoke all on table public.mentors, public.mentor_requests, public.mentor_sessions, public.mentor_reports
  from anon, authenticated;
grant select on public.mentors, public.mentor_requests, public.mentor_sessions, public.mentor_reports to authenticated;

create policy mentors_select_own on public.mentors
  for select to authenticated using (user_id = (select auth.uid()));
create policy mentors_select_staff on public.mentors
  for select to authenticated using ((select public.is_staff()));

create policy mentor_requests_select_party on public.mentor_requests
  for select to authenticated using (mentee_id = (select auth.uid()) or mentor_id = (select auth.uid()));
create policy mentor_requests_select_admin on public.mentor_requests
  for select to authenticated using ((select public.is_admin()));

create policy mentor_sessions_select_admin on public.mentor_sessions
  for select to authenticated using ((select public.is_admin()));

create policy mentor_reports_select_admin on public.mentor_reports
  for select to authenticated using ((select public.is_admin()));

-- ═════════════════════════════ 3. 도우미 (내부용) ═════════════════════════════

create function public.mentoring_setting_int(p_key text, p_default int)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    case when jsonb_typeof(public.get_setting(p_key)) = 'number' then (public.get_setting(p_key) #>> '{}')::numeric::int end,
    p_default)
$$;

-- 한국 시간 기준 이번 달 시작 (UTC 시각)
create function public.mentoring_month_start(p_now timestamptz)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select (date_trunc('month', p_now at time zone 'Asia/Seoul')) at time zone 'Asia/Seoul'
$$;

-- 이름 가리기: 첫 글자만 남긴다 ("홍길동" → "홍**"). 상대에게 보이는 이름 (임의)
create function public.mentoring_mask_name(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name is null or btrim(p_name) = '' then null
    else left(btrim(p_name), 1) || repeat('*', greatest(char_length(btrim(p_name)) - 1, 1))
  end
$$;

-- 매칭 점수 (lib/mentoring/match.ts scoreMentor와 같은 규칙):
--   같은 직무(멘토 직무가 멘티 희망 직무에 있음) + job, 같은 학과 + dept, 같은 지역 + region (희망 지역 "무관"은 같은 지역으로 보지 않음)
create function public.mentor_match_score(
  p_mentor_job text, p_mentor_dept text, p_mentor_region text,
  p_mentee_jobs text[], p_mentee_dept text, p_mentee_region text, p_weights jsonb
)
returns int
language sql
immutable
set search_path = ''
as $$
  select
    (case when p_mentor_job is not null and p_mentor_job = any (coalesce(p_mentee_jobs, '{}'::text[]))
          then coalesce((p_weights ->> 'job')::int, 3) else 0 end)
  + (case when p_mentor_dept is not null and p_mentee_dept is not null and btrim(p_mentor_dept) <> ''
               and btrim(p_mentor_dept) = btrim(p_mentee_dept)
          then coalesce((p_weights ->> 'dept')::int, 2) else 0 end)
  + (case when p_mentor_region is not null and p_mentee_region is not null and p_mentee_region <> 'any'
               and p_mentor_region = p_mentee_region
          then coalesce((p_weights ->> 'region')::int, 1) else 0 end)
$$;

-- 화상 링크 만들기 (lib/mentoring/video-link.ts fillVideoLinkTemplate와 같은 규칙).
-- 형식이 https://로 시작하고 {code}가 있을 때만 링크를 만든다. 아니면 null (팀이 따로 안내)
create function public.mentoring_fill_video_link(p_template text, p_code text, p_session_id uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_template is null or btrim(p_template) !~ '^https://\S+$' or position('{code}' in btrim(p_template)) = 0 then null
    else replace(replace(btrim(p_template), '{code}', p_code), '{session}', p_session_id::text)
  end
$$;

-- 신청의 지금 상태 (저장된 status + 시각으로 계산)
--   pending, expired, accepted(시간 제시 전), choosing(멘티 선택 대기), scheduled(예정), done(대화 마침),
--   declined, cancelled, stopped
create function public.mentor_request_state(
  p_status text, p_expires_at timestamptz, p_slots timestamptz[], p_scheduled_at timestamptz,
  p_now timestamptz, p_minutes int
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_status = 'pending' and p_expires_at <= p_now then 'expired'
    when p_status = 'pending' then 'pending'
    when p_status = 'accepted' and p_scheduled_at is not null
         and p_scheduled_at + make_interval(mins => p_minutes) <= p_now then 'done'
    when p_status = 'accepted' and p_scheduled_at is not null then 'scheduled'
    when p_status = 'accepted' and cardinality(coalesce(p_slots, '{}'::timestamptz[])) > 0 then 'choosing'
    when p_status = 'accepted' then 'accepted'
    when p_status = 'completed' then 'done'
    else p_status
  end
$$;

-- 이번 달(한국 시간) 멘토가 쓴 대화 수: 이번 달에 들어온 신청 중 거절·만료·취소가 아닌 것
create function public.mentor_month_used(p_mentor_id uuid, p_now timestamptz)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.mentor_requests r
  where r.mentor_id = p_mentor_id
    and r.created_at >= public.mentoring_month_start(p_now)
    and r.created_at < public.mentoring_month_start(public.mentoring_month_start(p_now) + interval '40 days')
    and r.status not in ('declined', 'expired', 'cancelled')
    and not (r.status = 'pending' and r.expires_at <= p_now)
$$;

-- 멘티가 진행 중인 신청 수 (응답 대기·수락·일정 조율·대화 전)
create function public.mentee_open_count(p_mentee_id uuid, p_now timestamptz)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.mentor_requests r
  left join public.mentor_sessions s on s.request_id = r.id
  where r.mentee_id = p_mentee_id
    and public.mentor_request_state(r.status, r.expires_at, s.proposed_slots, s.scheduled_at, p_now,
                                    public.mentoring_setting_int('mentoring.session_minutes', 30))
        in ('pending', 'accepted', 'choosing', 'scheduled')
$$;

-- 멘토 자격: 'registered'(이미 mentors 행 있음) / 'employment'(취업 확인, 재직 중) / 'invited' / null
create function public.mentor_eligibility(p_uid uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.mentors m where m.user_id = p_uid and m.source = 'invited') then 'invited'
    when exists (
      select 1 from public.employments e
      where e.graduate_id = p_uid and e.verified_at is not null and e.end_date is null and e.rejected_at is null
    ) then 'employment'
    when exists (select 1 from public.mentors m where m.user_id = p_uid) then 'registered'
  end
$$;

-- 졸업생 화면 RPC 공통 확인. 반환: 졸업생 uid
create function public.mentoring_require_graduate()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_g record;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.feature_enabled('mentoring') then
    raise exception 'feature_disabled';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  select g.approval_status, g.status into v_g from public.graduates g where g.user_id = v_uid;
  if not found then
    raise exception 'not_registered';
  end if;
  if v_g.approval_status <> 'approved' or v_g.status = 'closed' then
    raise exception 'forbidden';
  end if;
  return v_uid;
end;
$$;

-- 멘토 카드 (멘티에게 보이는 값만. 연락처 없음, 이름은 가림, 회사명은 공개를 고른 경우만)
create function public.mentor_card(p_mentor_id uuid, p_now timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'mentor_id', m.user_id,
    'display_name', public.mentoring_mask_name(u.name),
    'job', m.job, 'industry', m.industry, 'years', m.years, 'dept', m.dept, 'region', m.region,
    'topics', to_jsonb(m.topics),
    'company', case when m.company_public then m.company_name end,
    'intro', m.intro,
    'monthly_limit', m.monthly_limit,
    'remaining', greatest(m.monthly_limit - public.mentor_month_used(m.user_id, p_now), 0),
    'available', m.status = 'approved' and m.accepting and u.is_active
  )
  from public.mentors m
  join public.users u on u.id = m.user_id
  where m.user_id = p_mentor_id
$$;

-- ═════════════════════════════ 4. 예약 작업: 만료·대화 마침 ═════════════════════════════

-- mentoring_expire(now): 7일 지난 응답 대기 신청 → expired(멘티 알림), 대화 시간이 끝난 일정 → completed(양쪽 후기 안내).
-- 처리한 건수를 돌려준다. 같은 시각으로 다시 불러도 바뀌는 것이 없다(멱등).
create function public.mentoring_expire(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_minutes int := public.mentoring_setting_int('mentoring.session_minutes', 30);
  r record;
  n int := 0;
begin
  for r in
    select q.id, q.mentee_id, q.mentor_id, q.topic
    from public.mentor_requests q
    where q.status = 'pending' and q.expires_at <= p_now
    for update skip locked
  loop
    update public.mentor_requests set status = 'expired', closed_at = p_now where id = r.id;
    perform public.enqueue_notification(r.mentee_id, 'mentor_request_expired', 'mentor_request:' || r.id::text,
      jsonb_build_object('request_id', r.id, 'topic', r.topic));
    n := n + 1;
  end loop;

  for r in
    select q.id, q.mentee_id, q.mentor_id, q.topic, s.scheduled_at
    from public.mentor_requests q
    join public.mentor_sessions s on s.request_id = q.id
    where q.status = 'accepted' and s.scheduled_at is not null
      and s.scheduled_at + make_interval(mins => v_minutes) <= p_now
    for update of q skip locked
  loop
    update public.mentor_requests set status = 'completed', closed_at = p_now where id = r.id;
    perform public.enqueue_notification(r.mentee_id, 'mentor_review_due', 'mentor_request:' || r.id::text,
      jsonb_build_object('request_id', r.id, 'topic', r.topic, 'role', 'mentee'));
    perform public.enqueue_notification(r.mentor_id, 'mentor_review_due', 'mentor_request:' || r.id::text,
      jsonb_build_object('request_id', r.id, 'topic', r.topic, 'role', 'mentor'));
    perform public.log_event('mentor_session_completed', r.mentee_id, jsonb_build_object('topic', r.topic));
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ═════════════════════════════ 5. 졸업생: 멘토 등록 ═════════════════════════════

-- mentoring_status(): 멘토링 화면 공통 상태.
-- 기능이 꺼져 있으면 {enabled:false}만 돌려준다(오류 아님 — 화면이 "준비 중"을 보여 준다).
-- {enabled, eligibility, employment:{company, job_title}|null, mentor: 내 프로필|null, month_used, active_requests,
--  limits:{max_active, request_days, monthly_limit_max, slot_count, session_minutes}}
create function public.mentoring_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_emp jsonb;
  v_mentor jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.feature_enabled('mentoring') then
    return jsonb_build_object('enabled', false);
  end if;
  v_uid := public.mentoring_require_graduate();

  select jsonb_build_object('company', e.company, 'job_title', e.job_title, 'verified_at', e.verified_at)
    into v_emp
  from public.employments e
  where e.graduate_id = v_uid and e.verified_at is not null and e.end_date is null and e.rejected_at is null
  order by e.verified_at desc limit 1;

  select jsonb_build_object(
      'status', m.status, 'source', m.source, 'job', m.job, 'industry', m.industry, 'years', m.years,
      'dept', m.dept, 'region', m.region, 'topics', to_jsonb(m.topics), 'monthly_limit', m.monthly_limit,
      'company_name', m.company_name, 'company_public', m.company_public, 'intro', m.intro,
      'accepting', m.accepting, 'rules_agreed_at', m.rules_agreed_at, 'submitted_at', m.submitted_at,
      'reviewed_at', m.reviewed_at, 'review_note', case when m.status = 'rejected' then m.review_note end,
      'display_name', public.mentoring_mask_name(u.name))
    into v_mentor
  from public.mentors m join public.users u on u.id = m.user_id
  where m.user_id = v_uid;

  return jsonb_build_object(
    'enabled', true,
    'eligibility', public.mentor_eligibility(v_uid),
    'employment', v_emp,
    'mentor', v_mentor,
    'month_used', case when v_mentor is not null then public.mentor_month_used(v_uid, now()) end,
    'active_requests', public.mentee_open_count(v_uid, now()),
    'dept', (select g.dept from public.graduates g where g.user_id = v_uid),
    'limits', jsonb_build_object(
      'max_active', public.mentoring_setting_int('mentoring.max_active_requests', 2),
      'request_days', public.mentoring_setting_int('mentoring.request_days', 7),
      'monthly_limit_max', public.mentoring_setting_int('mentoring.monthly_limit_max', 10),
      'slot_count', public.mentoring_setting_int('mentoring.slot_count', 3),
      'session_minutes', public.mentoring_setting_int('mentoring.session_minutes', 30),
      'slot_lead_hours', public.mentoring_setting_int('mentoring.slot_lead_hours', 24),
      'slot_window_days', public.mentoring_setting_int('mentoring.slot_window_days', 30))
  );
end;
$$;

-- register_mentor(data): 멘토 등록·프로필 수정.
-- data: {job, industry, years, region, topics[], monthly_limit, company_name, company_public, intro, agree_rules}
-- 새 등록·초대 수락·반려 뒤 다시 제출 → pending(재직 확인 대기), 담당 상담사(없으면 관리자)에게 알림.
-- 승인된 멘토가 회사명을 바꾸면 다시 확인을 받는다(임의). 같은 값으로 다시 보내면 바뀌지 않는다(멱등).
-- 반환: {status, changed, submitted}
create function public.register_mentor(p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_elig text := public.mentor_eligibility(v_uid);
  v_m public.mentors%rowtype;
  v_exists boolean;
  v_job text; v_industry text; v_years int; v_region text; v_topics text[]; v_limit int;
  v_company text; v_public boolean; v_intro text; v_dept text;
  v_max int := public.mentoring_setting_int('mentoring.monthly_limit_max', 10);
  v_next_status text;
  v_submit boolean := false;
  v_counselor uuid;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_input' using detail = 'data';
  end if;
  if v_elig is null then
    raise exception 'not_eligible';
  end if;

  v_job := nullif(btrim(p_data ->> 'job'), '');
  if v_job is null or public.code_label('job', v_job) is null then
    raise exception 'invalid_input' using detail = 'job';
  end if;
  v_industry := p_data ->> 'industry';
  if v_industry is null or v_industry not in ('manufacturing', 'it', 'finance', 'public', 'education', 'healthcare',
                                              'media', 'service', 'construction', 'other') then
    raise exception 'invalid_input' using detail = 'industry';
  end if;
  if jsonb_typeof(p_data -> 'years') <> 'number' or (p_data ->> 'years')::numeric not between 0 and 40
     or (p_data ->> 'years')::numeric <> trunc((p_data ->> 'years')::numeric) then
    raise exception 'invalid_input' using detail = 'years';
  end if;
  v_years := (p_data ->> 'years')::int;
  v_region := p_data ->> 'region';
  if v_region is null or v_region not in ('daegu_gyeongbuk', 'capital', 'other') then
    raise exception 'invalid_input' using detail = 'region';
  end if;
  if jsonb_typeof(p_data -> 'topics') <> 'array' then
    raise exception 'invalid_input' using detail = 'topics';
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into v_topics
  from jsonb_array_elements_text(p_data -> 'topics') x;
  if cardinality(v_topics) = 0 or not (v_topics <@ array['job_intro', 'documents', 'interview', 'job_change']::text[]) then
    raise exception 'invalid_input' using detail = 'topics';
  end if;
  if jsonb_typeof(p_data -> 'monthly_limit') <> 'number' or (p_data ->> 'monthly_limit')::numeric not between 1 and v_max
     or (p_data ->> 'monthly_limit')::numeric <> trunc((p_data ->> 'monthly_limit')::numeric) then
    raise exception 'invalid_input' using detail = 'monthly_limit';
  end if;
  v_limit := (p_data ->> 'monthly_limit')::int;
  v_company := nullif(btrim(coalesce(p_data ->> 'company_name', '')), '');
  if v_company is null or char_length(v_company) > 100 then
    raise exception 'invalid_input' using detail = 'company_name';
  end if;
  if jsonb_typeof(p_data -> 'company_public') <> 'boolean' then
    raise exception 'invalid_input' using detail = 'company_public';
  end if;
  v_public := (p_data ->> 'company_public')::boolean;
  v_intro := nullif(btrim(coalesce(p_data ->> 'intro', '')), '');
  if char_length(v_intro) > 200 then
    raise exception 'invalid_input' using detail = 'intro';
  end if;
  if coalesce(jsonb_typeof(p_data -> 'agree_rules') = 'boolean' and (p_data ->> 'agree_rules')::boolean, false) is not true then
    raise exception 'invalid_input' using detail = 'agree_rules';
  end if;

  select g.dept, g.counselor_id into v_dept, v_counselor from public.graduates g where g.user_id = v_uid;

  select * into v_m from public.mentors where user_id = v_uid for update;
  v_exists := found;
  if v_exists and v_m.status = 'suspended' then
    raise exception 'invalid_state' using detail = 'suspended';
  end if;

  if not v_exists or v_m.status in ('invited', 'rejected') then
    v_next_status := 'pending';
    v_submit := true;
  elsif v_m.status = 'approved' and v_m.company_name is distinct from v_company then
    v_next_status := 'pending';
    v_submit := true;
  else
    v_next_status := v_m.status;
  end if;

  if v_exists and not v_submit
     and v_m.job = v_job and v_m.industry = v_industry and v_m.years = v_years and v_m.region = v_region
     and v_m.topics = v_topics and v_m.monthly_limit = v_limit and v_m.company_name = v_company
     and v_m.company_public = v_public and v_m.intro is not distinct from v_intro and v_m.dept is not distinct from v_dept then
    return jsonb_build_object('status', v_m.status, 'changed', false, 'submitted', false);
  end if;

  if not v_exists then
    insert into public.mentors (user_id, status, source, job, industry, years, dept, region, topics, monthly_limit,
                                company_name, company_public, intro, rules_agreed_at, submitted_at)
    values (v_uid, 'pending', 'employment', v_job, v_industry, v_years, v_dept, v_region, v_topics, v_limit,
            v_company, v_public, v_intro, now(), now())
    returning * into v_m;
  else
    update public.mentors
       set status = v_next_status, job = v_job, industry = v_industry, years = v_years, dept = v_dept,
           region = v_region, topics = v_topics, monthly_limit = v_limit, company_name = v_company,
           company_public = v_public, intro = v_intro, rules_agreed_at = coalesce(rules_agreed_at, now()),
           submitted_at = case when v_submit then now() else submitted_at end,
           reviewed_by = case when v_submit then null else reviewed_by end,
           reviewed_at = case when v_submit then null else reviewed_at end,
           review_note = case when v_submit then null else review_note end
     where user_id = v_uid
     returning * into v_m;
  end if;

  if v_submit then
    if v_counselor is not null and exists (
      select 1 from public.users u where u.id = v_counselor and u.is_active and u.role = 'counselor'
    ) then
      perform public.enqueue_notification(v_counselor, 'mentor_registration_pending',
        'mentor:' || v_uid::text || ':' || extract(epoch from v_m.submitted_at)::bigint::text,
        jsonb_build_object('mentor_id', v_uid));
    else
      perform public.notify_admins('mentor_registration_pending',
        'mentor:' || v_uid::text || ':' || extract(epoch from v_m.submitted_at)::bigint::text,
        jsonb_build_object('mentor_id', v_uid));
    end if;
    perform public.log_event('mentor_registered', v_uid, jsonb_build_object('source', v_m.source, 'job', v_job));
  end if;

  return jsonb_build_object('status', v_m.status, 'changed', true, 'submitted', v_submit);
end;
$$;

-- set_mentor_accepting(accepting): 승인된 멘토가 신청 받기를 잠시 멈추거나 다시 연다. 반환: {accepting}
create function public.set_mentor_accepting(p_accepting boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_m public.mentors%rowtype;
begin
  if p_accepting is null then
    raise exception 'invalid_input' using detail = 'accepting';
  end if;
  select * into v_m from public.mentors where user_id = v_uid for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_m.status <> 'approved' then
    raise exception 'invalid_state';
  end if;
  if v_m.accepting is distinct from p_accepting then
    update public.mentors set accepting = p_accepting where user_id = v_uid;
  end if;
  return jsonb_build_object('accepting', p_accepting);
end;
$$;

-- ═════════════════════════════ 6. 졸업생: 추천·프로필·신청 ═════════════════════════════

-- mentor_recommendations(limit): 이번 달 남은 대화가 있는 멘토만, 점수(직무 +3, 학과 +2, 지역 +1) 높은 순 →
-- 남은 대화 많은 순 → 멘토 id 순. 멘티의 희망 직무·지역은 최근 체크인, 학과는 graduates.dept.
-- 반환: [{...멘토 카드, score, matches:{job, dept, region}, has_open_request}]
create function public.mentor_recommendations(p_limit int default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_weights jsonb := coalesce(public.get_setting('mentoring.match_weights'), '{"job": 3, "dept": 2, "region": 1}'::jsonb);
  v_limit int := least(greatest(coalesce(p_limit, public.mentoring_setting_int('mentoring.recommend_limit', 20)), 1), 100);
  v_dept text;
  v_jobs text[];
  v_region text;
  v_now timestamptz := now();
begin
  select g.dept into v_dept from public.graduates g where g.user_id = v_uid;
  select c.desired_jobs, c.desired_region into v_jobs, v_region
  from public.checkins c where c.graduate_id = v_uid order by c.created_at desc limit 1;

  return coalesce((
    select jsonb_agg(
             public.mentor_card(x.user_id, v_now) || jsonb_build_object(
               'score', x.score,
               'matches', jsonb_build_object(
                 'job', x.job is not null and x.job = any (coalesce(v_jobs, '{}'::text[])),
                 'dept', public.mentor_match_score(null, x.dept, null, null, v_dept, null, '{"dept": 1}') > 0,
                 'region', public.mentor_match_score(null, null, x.region, null, null, v_region, '{"region": 1}') > 0),
               'has_open_request', exists (
                 select 1 from public.mentor_requests r
                 where r.mentor_id = x.user_id and r.mentee_id = v_uid and r.status in ('pending', 'accepted')
                   and not (r.status = 'pending' and r.expires_at <= v_now)))
             order by x.score desc, x.remaining desc, x.user_id)
    from (
      select y.* from (
        select m.user_id, m.job, m.dept, m.region,
               public.mentor_match_score(m.job, m.dept, m.region, v_jobs, v_dept, v_region, v_weights) as score,
               m.monthly_limit - public.mentor_month_used(m.user_id, v_now) as remaining
        from public.mentors m
        join public.users u on u.id = m.user_id
        where m.status = 'approved' and m.accepting and u.is_active and m.user_id <> v_uid
      ) y
      where y.remaining > 0
      order by y.score desc, y.remaining desc, y.user_id
      limit v_limit
    ) x
  ), '[]'::jsonb);
end;
$$;

-- mentor_profile(mentor_id): 멘토 상세. 승인되지 않은 멘토는 not_found.
-- 반환: {mentor: 카드, open_request: {id, state}|null, can_request, blocked_reason: request_limit|mentor_full|paused|self|null,
--        active_requests, max_active}
create function public.mentor_profile(p_mentor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_card jsonb;
  v_open jsonb;
  v_active int;
  v_max int := public.mentoring_setting_int('mentoring.max_active_requests', 2);
  v_reason text;
begin
  if not exists (select 1 from public.mentors m where m.user_id = p_mentor_id and m.status = 'approved') then
    raise exception 'not_found';
  end if;
  v_card := public.mentor_card(p_mentor_id, now());
  select jsonb_build_object('id', r.id, 'status', r.status) into v_open
  from public.mentor_requests r
  where r.mentor_id = p_mentor_id and r.mentee_id = v_uid and r.status in ('pending', 'accepted')
    and not (r.status = 'pending' and r.expires_at <= now())
  limit 1;
  v_active := public.mentee_open_count(v_uid, now());
  v_reason := case
    when p_mentor_id = v_uid then 'self'
    when v_open is not null then 'already_requested'
    when not (v_card ->> 'available')::boolean then 'paused'
    when (v_card ->> 'remaining')::int <= 0 then 'mentor_full'
    when v_active >= v_max then 'request_limit'
  end;
  return jsonb_build_object('mentor', v_card, 'open_request', v_open, 'can_request', v_reason is null,
                            'blocked_reason', v_reason, 'active_requests', v_active, 'max_active', v_max);
end;
$$;

-- request_mentor(mentor_id, topic, questions[3]): 멘토링 신청.
-- - 같은 멘토에게 진행 중인 신청이 있으면 새로 만들지 않고 그 신청을 돌려준다(멱등, created=false).
-- - 멘티 동시 신청 한도(request_limit), 멘토 이번 달 남은 대화(mentor_full)를 확인한다.
-- - 멘토에게 알림(mentor_request_received). 응답 기한 = 지금 + mentoring.request_days일.
-- 반환: {request_id, status, expires_at, created}
create function public.request_mentor(p_mentor_id uuid, p_topic text, p_questions text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_m public.mentors%rowtype;
  v_r public.mentor_requests%rowtype;
  v_q text[];
  v_max int := public.mentoring_setting_int('mentoring.max_active_requests', 2);
  v_days int := public.mentoring_setting_int('mentoring.request_days', 7);
begin
  if p_mentor_id is null or p_mentor_id = v_uid then
    raise exception 'invalid_input' using detail = 'mentor';
  end if;
  if p_topic is null or p_topic not in ('job_intro', 'documents', 'interview', 'job_change') then
    raise exception 'invalid_input' using detail = 'topic';
  end if;
  select coalesce(array_agg(btrim(q) order by ord), '{}') into v_q
  from unnest(coalesce(p_questions, '{}'::text[])) with ordinality as t(q, ord);
  if cardinality(v_q) <> 3 or exists (select 1 from unnest(v_q) q where q is null or char_length(q) < 2 or char_length(q) > 200) then
    raise exception 'invalid_input' using detail = 'questions';
  end if;

  -- 같은 멘티·같은 멘토의 동시 요청을 한 줄로 세운다 (한도 판정이 겹치지 않게)
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('itda.mentee:' || v_uid::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('itda.mentor:' || p_mentor_id::text, 0));
  perform public.mentoring_expire(now());

  select * into v_m from public.mentors where user_id = p_mentor_id;
  if not found or v_m.status <> 'approved' then
    raise exception 'not_found';
  end if;

  select * into v_r from public.mentor_requests
  where mentor_id = p_mentor_id and mentee_id = v_uid and status in ('pending', 'accepted');
  if found then
    return jsonb_build_object('request_id', v_r.id, 'status', v_r.status, 'expires_at', v_r.expires_at, 'created', false);
  end if;

  if not v_m.accepting or not exists (select 1 from public.users u where u.id = p_mentor_id and u.is_active) then
    raise exception 'invalid_state' using detail = 'paused';
  end if;
  if not (p_topic = any (v_m.topics)) then
    raise exception 'invalid_input' using detail = 'topic';
  end if;
  if public.mentee_open_count(v_uid, now()) >= v_max then
    raise exception 'request_limit' using detail = v_max::text;
  end if;
  if public.mentor_month_used(p_mentor_id, now()) >= v_m.monthly_limit then
    raise exception 'mentor_full';
  end if;

  insert into public.mentor_requests (mentor_id, mentee_id, topic, questions, expires_at)
  values (p_mentor_id, v_uid, p_topic, v_q, now() + make_interval(days => v_days))
  returning * into v_r;

  perform public.enqueue_notification(p_mentor_id, 'mentor_request_received', 'mentor_request:' || v_r.id::text,
    jsonb_build_object('request_id', v_r.id, 'topic', p_topic, 'expires_at', v_r.expires_at));
  perform public.log_event('mentor_requested', v_uid, jsonb_build_object('topic', p_topic));

  return jsonb_build_object('request_id', v_r.id, 'status', v_r.status, 'expires_at', v_r.expires_at, 'created', true);
end;
$$;

-- 신청 한 건을 화면용으로 (보는 사람 기준). 상대 연락처·상대 후기는 넣지 않는다.
create function public.mentor_request_view(p_request_id uuid, p_viewer uuid, p_now timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with x as (
    select r.*, s.proposed_slots, s.proposed_at, s.scheduled_at, s.video_url, s.stopped_at,
           s.mentee_reviewed_at, s.mentor_reviewed_at,
           public.mentor_request_state(r.status, r.expires_at, s.proposed_slots, s.scheduled_at, p_now,
                                       public.mentoring_setting_int('mentoring.session_minutes', 30)) as state,
           (r.mentor_id = p_viewer) as as_mentor
    from public.mentor_requests r
    left join public.mentor_sessions s on s.request_id = r.id
    where r.id = p_request_id
  )
  select jsonb_build_object(
    'id', x.id,
    'role', case when x.as_mentor then 'mentor' else 'mentee' end,
    'state', x.state,
    'topic', x.topic,
    'questions', to_jsonb(x.questions),
    'created_at', x.created_at,
    'expires_at', x.expires_at,
    'responded_at', x.responded_at,
    'slots', coalesce(to_jsonb(x.proposed_slots), '[]'::jsonb),
    'proposed_at', x.proposed_at,
    'scheduled_at', x.scheduled_at,
    'ends_at', x.scheduled_at + make_interval(mins => public.mentoring_setting_int('mentoring.session_minutes', 30)),
    'video_url', case when x.state in ('scheduled', 'done') and x.stopped_at is null then x.video_url end,
    'my_reviewed', case when x.as_mentor then x.mentor_reviewed_at is not null else x.mentee_reviewed_at is not null end,
    'can_review', x.state = 'done' and x.stopped_at is null
                  and (case when x.as_mentor then x.mentor_reviewed_at is null else x.mentee_reviewed_at is null end),
    'reported', exists (select 1 from public.mentor_reports p where p.request_id = x.id and p.reporter_id = p_viewer),
    'mentor', case when x.as_mentor then null else public.mentor_card(x.mentor_id, p_now) end,
    'mentee', case when x.as_mentor then (
        select jsonb_build_object(
          'display_name', public.mentoring_mask_name(u.name),
          'dept', g.dept,
          'desired_jobs', coalesce((select to_jsonb(c.desired_jobs) from public.checkins c
                                    where c.graduate_id = g.user_id order by c.created_at desc limit 1), '[]'::jsonb))
        from public.graduates g join public.users u on u.id = g.user_id
        where g.user_id = x.mentee_id)
      end
  )
  from x
$$;

-- my_mentor_requests(): {as_mentee: [...], as_mentor: [...]} 최근 순 (각 100건까지)
create function public.my_mentor_requests()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_now timestamptz := now();
begin
  return jsonb_build_object(
    'as_mentee', coalesce((
      select jsonb_agg(public.mentor_request_view(r.id, v_uid, v_now) order by r.created_at desc)
      from (select id, created_at from public.mentor_requests where mentee_id = v_uid order by created_at desc limit 100) r
    ), '[]'::jsonb),
    'as_mentor', coalesce((
      select jsonb_agg(public.mentor_request_view(r.id, v_uid, v_now) order by r.created_at desc)
      from (select id, created_at from public.mentor_requests where mentor_id = v_uid order by created_at desc limit 100) r
    ), '[]'::jsonb)
  );
end;
$$;

-- 당사자 신청을 잠그고 돌려준다. 당사자가 아니면 not_found(남의 신청이 있는지 알리지 않음)
create function public.mentoring_lock_request(p_request_id uuid, p_uid uuid)
returns public.mentor_requests
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_r public.mentor_requests%rowtype;
begin
  select * into v_r from public.mentor_requests where id = p_request_id for update;
  if not found or (v_r.mentor_id <> p_uid and v_r.mentee_id <> p_uid) then
    raise exception 'not_found';
  end if;
  return v_r;
end;
$$;

-- respond_mentor_request(request_id, accept): 멘토가 수락·거절. 기한이 지났으면 request_expired.
-- 같은 답을 다시 보내면 그대로 돌려준다(멱등). 반환: {request_id, status}
create function public.respond_mentor_request(p_request_id uuid, p_accept boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_r public.mentor_requests%rowtype;
  v_want text;
begin
  if p_accept is null then
    raise exception 'invalid_input' using detail = 'accept';
  end if;
  perform public.mentoring_expire(now());
  v_r := public.mentoring_lock_request(p_request_id, v_uid);
  if v_r.mentor_id <> v_uid then
    raise exception 'forbidden';
  end if;
  v_want := case when p_accept then 'accepted' else 'declined' end;
  if v_r.status = v_want or (p_accept and v_r.status = 'completed') then
    return jsonb_build_object('request_id', v_r.id, 'status', v_r.status);
  end if;
  if v_r.status = 'expired' then
    raise exception 'request_expired';
  end if;
  if v_r.status <> 'pending' then
    raise exception 'invalid_state';
  end if;
  if p_accept and not exists (select 1 from public.mentors m where m.user_id = v_uid and m.status = 'approved') then
    raise exception 'invalid_state' using detail = 'mentor';
  end if;

  update public.mentor_requests set status = v_want, responded_at = now(),
         closed_at = case when p_accept then null else now() end
   where id = v_r.id returning * into v_r;
  if p_accept then
    insert into public.mentor_sessions (request_id) values (v_r.id) on conflict (request_id) do nothing;
  end if;
  perform public.enqueue_notification(v_r.mentee_id, 'mentor_request_answered', 'mentor_request:' || v_r.id::text,
    jsonb_build_object('request_id', v_r.id, 'topic', v_r.topic, 'accepted', p_accept));
  perform public.log_event(case when p_accept then 'mentor_request_accepted' else 'mentor_request_declined' end,
    v_r.mentee_id, jsonb_build_object('topic', v_r.topic));
  return jsonb_build_object('request_id', v_r.id, 'status', v_r.status);
end;
$$;

-- cancel_mentor_request(request_id): 당사자 누구나 대화 시작 전까지 취소. 상대에게 알림.
-- 이미 취소했으면 그대로 돌려준다(멱등). 반환: {request_id, status}
create function public.cancel_mentor_request(p_request_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_r public.mentor_requests%rowtype;
  v_s public.mentor_sessions%rowtype;
  v_other uuid;
begin
  perform public.mentoring_expire(now());
  v_r := public.mentoring_lock_request(p_request_id, v_uid);
  if v_r.status = 'cancelled' then
    return jsonb_build_object('request_id', v_r.id, 'status', v_r.status);
  end if;
  if v_r.status = 'accepted' then
    select * into v_s from public.mentor_sessions where request_id = v_r.id for update;
    if v_s.scheduled_at is not null and v_s.scheduled_at <= now() then
      raise exception 'invalid_state';
    end if;
  elsif v_r.status <> 'pending' then
    raise exception 'invalid_state';
  end if;

  update public.mentor_requests set status = 'cancelled', closed_at = now() where id = v_r.id returning * into v_r;
  update public.mentor_sessions set video_url = null where request_id = v_r.id;
  v_other := case when v_r.mentor_id = v_uid then v_r.mentee_id else v_r.mentor_id end;
  perform public.enqueue_notification(v_other, 'mentor_request_cancelled', 'mentor_request:' || v_r.id::text,
    jsonb_build_object('request_id', v_r.id, 'topic', v_r.topic));
  return jsonb_build_object('request_id', v_r.id, 'status', v_r.status);
end;
$$;

-- propose_mentor_slots(request_id, slots[]): 수락한 멘토가 가능한 시간을 제시한다 (mentoring.slot_count개, 서로 다름,
-- 지금 + slot_lead_hours 이후, slot_window_days 안). 멘티가 고르기 전까지 다시 제시할 수 있다. 같은 시간이면 그대로(멱등).
-- 반환: {request_id, slots, changed}
create function public.propose_mentor_slots(p_request_id uuid, p_slots timestamptz[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_r public.mentor_requests%rowtype;
  v_s public.mentor_sessions%rowtype;
  v_slots timestamptz[];
  v_count int := public.mentoring_setting_int('mentoring.slot_count', 3);
  v_lead int := public.mentoring_setting_int('mentoring.slot_lead_hours', 24);
  v_window int := public.mentoring_setting_int('mentoring.slot_window_days', 30);
begin
  v_r := public.mentoring_lock_request(p_request_id, v_uid);
  if v_r.mentor_id <> v_uid then
    raise exception 'forbidden';
  end if;
  if v_r.status <> 'accepted' then
    raise exception 'invalid_state';
  end if;
  select * into v_s from public.mentor_sessions where request_id = v_r.id for update;
  if v_s.scheduled_at is not null then
    raise exception 'invalid_state' using detail = 'scheduled';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}') into v_slots
  from unnest(coalesce(p_slots, '{}'::timestamptz[])) x where x is not null;
  if cardinality(v_slots) <> v_count or cardinality(coalesce(p_slots, '{}'::timestamptz[])) <> v_count then
    raise exception 'invalid_input' using detail = 'slots';
  end if;
  if exists (select 1 from unnest(v_slots) x
             where x < now() + make_interval(hours => v_lead) or x > now() + make_interval(days => v_window)) then
    raise exception 'invalid_input' using detail = 'slot_range';
  end if;

  if v_s.proposed_slots = v_slots then
    return jsonb_build_object('request_id', v_r.id, 'slots', to_jsonb(v_slots), 'changed', false);
  end if;
  update public.mentor_sessions set proposed_slots = v_slots, proposed_at = now()
   where request_id = v_r.id returning * into v_s;
  perform public.enqueue_notification(v_r.mentee_id, 'mentor_slots_proposed',
    'mentor_slots:' || v_r.id::text || ':' || extract(epoch from v_s.proposed_at)::bigint::text,
    jsonb_build_object('request_id', v_r.id, 'slots', to_jsonb(v_slots)));
  return jsonb_build_object('request_id', v_r.id, 'slots', to_jsonb(v_slots), 'changed', true);
end;
$$;

-- choose_mentor_slot(request_id, slot): 멘티가 제시된 시간 하나를 고른다 → 화상 링크 자동 발급, 양쪽에 알림.
-- 같은 시간을 다시 고르면 그대로 돌려준다(멱등). 반환: {request_id, scheduled_at, video_url}
create function public.choose_mentor_slot(p_request_id uuid, p_slot timestamptz)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_r public.mentor_requests%rowtype;
  v_s public.mentor_sessions%rowtype;
  v_template text;
begin
  v_r := public.mentoring_lock_request(p_request_id, v_uid);
  if v_r.mentee_id <> v_uid then
    raise exception 'forbidden';
  end if;
  if v_r.status <> 'accepted' then
    raise exception 'invalid_state';
  end if;
  select * into v_s from public.mentor_sessions where request_id = v_r.id for update;
  if v_s.scheduled_at is not null then
    if v_s.scheduled_at = p_slot then
      return jsonb_build_object('request_id', v_r.id, 'scheduled_at', v_s.scheduled_at, 'video_url', v_s.video_url);
    end if;
    raise exception 'invalid_state' using detail = 'scheduled';
  end if;
  if p_slot is null or not (p_slot = any (v_s.proposed_slots)) then
    raise exception 'invalid_input' using detail = 'slot';
  end if;
  if p_slot <= now() then
    raise exception 'slot_past';
  end if;

  v_template := public.get_setting('mentoring.video_link_template') #>> '{}';
  update public.mentor_sessions
     set scheduled_at = p_slot,
         video_url = public.mentoring_fill_video_link(v_template, replace(gen_random_uuid()::text, '-', ''), id)
   where request_id = v_r.id returning * into v_s;

  perform public.enqueue_notification(v_r.mentee_id, 'mentor_session_scheduled', 'mentor_request:' || v_r.id::text,
    jsonb_build_object('request_id', v_r.id, 'scheduled_at', p_slot, 'video_url', v_s.video_url, 'role', 'mentee'));
  perform public.enqueue_notification(v_r.mentor_id, 'mentor_session_scheduled', 'mentor_request:' || v_r.id::text,
    jsonb_build_object('request_id', v_r.id, 'scheduled_at', p_slot, 'video_url', v_s.video_url, 'role', 'mentor'));
  perform public.log_event('mentor_session_scheduled', v_r.mentee_id, jsonb_build_object('topic', v_r.topic));
  return jsonb_build_object('request_id', v_r.id, 'scheduled_at', v_s.scheduled_at, 'video_url', v_s.video_url);
end;
$$;

-- submit_mentor_review(request_id, ratings[3], comment): 대화가 끝난 뒤 양쪽이 각자 후기. 상대에게 보이지 않는다.
-- 이미 남겼으면 고치지 않고 그대로 돌려준다(멱등, created=false). 반환: {request_id, created}
create function public.submit_mentor_review(p_request_id uuid, p_ratings int[], p_comment text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_r public.mentor_requests%rowtype;
  v_s public.mentor_sessions%rowtype;
  v_state text;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_is_mentor boolean;
begin
  v_r := public.mentoring_lock_request(p_request_id, v_uid);
  v_is_mentor := v_r.mentor_id = v_uid;
  select * into v_s from public.mentor_sessions where request_id = v_r.id for update;
  if not found then
    raise exception 'review_not_open';
  end if;
  if (v_is_mentor and v_s.mentor_reviewed_at is not null) or (not v_is_mentor and v_s.mentee_reviewed_at is not null) then
    return jsonb_build_object('request_id', v_r.id, 'created', false);
  end if;
  v_state := public.mentor_request_state(v_r.status, v_r.expires_at, v_s.proposed_slots, v_s.scheduled_at, now(),
                                         public.mentoring_setting_int('mentoring.session_minutes', 30));
  if v_state <> 'done' or v_s.stopped_at is not null then
    raise exception 'review_not_open';
  end if;
  if p_ratings is null or cardinality(p_ratings) <> 3
     or exists (select 1 from unnest(p_ratings) x where x is null or x < 1 or x > 5) then
    raise exception 'invalid_input' using detail = 'ratings';
  end if;
  if char_length(v_comment) > 100 then
    raise exception 'invalid_input' using detail = 'comment';
  end if;

  if v_is_mentor then
    update public.mentor_sessions set mentor_ratings = p_ratings::smallint[], mentor_comment = v_comment,
           mentor_reviewed_at = now() where id = v_s.id;
  else
    update public.mentor_sessions set mentee_ratings = p_ratings::smallint[], mentee_comment = v_comment,
           mentee_reviewed_at = now() where id = v_s.id;
  end if;
  perform public.log_event('mentor_review_submitted', v_r.mentee_id,
    jsonb_build_object('side', case when v_is_mentor then 'mentor' else 'mentee' end));
  return jsonb_build_object('request_id', v_r.id, 'created', true);
end;
$$;

-- report_mentor_match(request_id, reason, detail, source): 대화 화면·후기에서 신고.
-- 접수 즉시 해당 매칭을 멈춘다(진행 중이면 stopped, 화상 링크 지움). 관리자에게 알림, 상대에게는 "잠시 멈춤" 알림.
-- 같은 사람이 같은 신청을 다시 신고하면 기존 신고를 돌려준다(멱등). 반환: {report_id, request_id, created}
create function public.report_mentor_match(p_request_id uuid, p_reason text, p_detail text default null,
                                           p_source text default 'conversation')
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_r public.mentor_requests%rowtype;
  v_id uuid;
  v_detail text := nullif(btrim(coalesce(p_detail, '')), '');
  v_other uuid;
begin
  if p_reason is null or p_reason not in ('sales', 'money', 'contact', 'harassment', 'other') then
    raise exception 'invalid_input' using detail = 'reason';
  end if;
  if p_source is null or p_source not in ('conversation', 'review') then
    raise exception 'invalid_input' using detail = 'source';
  end if;
  if char_length(v_detail) > 500 then
    raise exception 'invalid_input' using detail = 'detail';
  end if;
  v_r := public.mentoring_lock_request(p_request_id, v_uid);

  select p.id into v_id from public.mentor_reports p where p.request_id = v_r.id and p.reporter_id = v_uid;
  if found then
    return jsonb_build_object('report_id', v_id, 'request_id', v_r.id, 'created', false);
  end if;

  insert into public.mentor_reports (request_id, reporter_id, source, reason, detail)
  values (v_r.id, v_uid, p_source, p_reason, v_detail)
  returning id into v_id;

  if v_r.status in ('pending', 'accepted') then
    update public.mentor_requests set status = 'stopped', closed_at = now() where id = v_r.id;
  end if;
  update public.mentor_sessions set stopped_at = coalesce(stopped_at, now()), video_url = null where request_id = v_r.id;

  perform public.notify_admins('mentor_report_received', 'mentor_report:' || v_id::text,
    jsonb_build_object('report_id', v_id, 'request_id', v_r.id, 'reason', p_reason));
  v_other := case when v_r.mentor_id = v_uid then v_r.mentee_id else v_r.mentor_id end;
  perform public.enqueue_notification(v_other, 'mentor_match_stopped', 'mentor_request:' || v_r.id::text,
    jsonb_build_object('request_id', v_r.id, 'topic', v_r.topic));
  perform public.log_event('mentor_reported', v_r.mentee_id, jsonb_build_object('reason', p_reason, 'source', p_source));
  return jsonb_build_object('report_id', v_id, 'request_id', v_r.id, 'created', true);
end;
$$;

-- mentor_activity_certificate(year, quarter): 멘토 활동 확인서 (분기, 한국 시간 기준). 미래 분기는 invalid_input.
-- 대화를 마친 일정만 센다(신고로 멈춘 것 제외). 멘티 정보는 넣지 않는다.
-- 반환: {mentor:{name, dept, job, industry, years, company}, year, quarter, period_start, period_end,
--        sessions:[{date, topic, minutes}], count, total_minutes, certificate_no, issued_at}
create function public.mentor_activity_certificate(p_year int, p_quarter int)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.mentoring_require_graduate();
  v_start timestamptz;
  v_end timestamptz;
  v_minutes int := public.mentoring_setting_int('mentoring.session_minutes', 30);
  v_mentor jsonb;
  v_sessions jsonb;
  v_count int;
begin
  if p_year is null or p_quarter is null or p_quarter not between 1 and 4 or p_year < 2020 or p_year > 2100 then
    raise exception 'invalid_input' using detail = 'quarter';
  end if;
  v_start := make_timestamptz(p_year, (p_quarter - 1) * 3 + 1, 1, 0, 0, 0, 'Asia/Seoul');
  v_end := v_start + interval '3 months';
  if v_start > now() then
    raise exception 'invalid_input' using detail = 'quarter';
  end if;
  select jsonb_build_object('name', u.name, 'dept', m.dept, 'job', m.job, 'industry', m.industry, 'years', m.years,
                            'company', case when m.company_public then m.company_name end, 'status', m.status)
    into v_mentor
  from public.mentors m join public.users u on u.id = m.user_id
  where m.user_id = v_uid and m.status in ('approved', 'suspended');
  if v_mentor is null then
    raise exception 'not_found';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('date', s.scheduled_at, 'topic', r.topic, 'minutes', v_minutes)
                            order by s.scheduled_at), '[]'::jsonb),
         count(*)::int
    into v_sessions, v_count
  from public.mentor_requests r
  join public.mentor_sessions s on s.request_id = r.id
  where r.mentor_id = v_uid and r.status in ('accepted', 'completed') and s.stopped_at is null
    and s.scheduled_at >= v_start and s.scheduled_at < v_end
    and s.scheduled_at + make_interval(mins => v_minutes) <= now();

  return jsonb_build_object(
    'mentor', v_mentor, 'year', p_year, 'quarter', p_quarter,
    'period_start', v_start, 'period_end', v_end - interval '1 second',
    'sessions', v_sessions, 'count', v_count, 'total_minutes', v_count * v_minutes,
    'certificate_no', 'MT-' || p_year::text || 'Q' || p_quarter::text || '-'
                      || upper(substr(md5(v_uid::text || ':' || p_year::text || ':' || p_quarter::text), 1, 8)),
    'issued_at', now()
  );
end;
$$;

-- ═════════════════════════════ 7. 상담사·관리자 ═════════════════════════════

-- 이 졸업생의 멘토 재직 확인을 할 수 있는가: 관리자, 또는 담당 상담사
create function public.can_review_mentor(p_mentor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or public.is_assigned_counselor(p_mentor_id)
$$;

-- invite_mentor(student_no): 팀이 동문을 멘토로 초대한다 (상담사·관리자). 가입한 졸업생만.
-- 이미 멘토 행이 있으면 그대로 돌려준다(멱등). 반환: {mentor_id, status, created}
create function public.invite_mentor(p_student_no text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_gid uuid;
  v_m public.mentors%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  if not public.feature_enabled('mentoring') then
    raise exception 'feature_disabled';
  end if;
  if p_student_no is null or btrim(p_student_no) = '' then
    raise exception 'invalid_input' using detail = 'student_no';
  end if;
  select g.user_id into v_gid
  from public.graduates g join public.users u on u.id = g.user_id
  where g.student_no = btrim(p_student_no) and u.is_active and u.role = 'graduate';
  if v_gid is null then
    raise exception 'not_found';
  end if;
  select * into v_m from public.mentors where user_id = v_gid;
  if found then
    return jsonb_build_object('mentor_id', v_gid, 'status', v_m.status, 'created', false);
  end if;
  insert into public.mentors (user_id, status, source, invited_by, invited_at)
  values (v_gid, 'invited', 'invited', v_uid, now())
  returning * into v_m;
  perform public.enqueue_notification(v_gid, 'mentor_invited', 'mentor_invite:' || v_gid::text, '{}'::jsonb);
  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (v_uid, 'mentor_invited', v_gid::text, '{}'::jsonb);
  return jsonb_build_object('mentor_id', v_gid, 'status', v_m.status, 'created', true);
end;
$$;

-- review_mentor(mentor_id, approve, note): 재직 확인 승인·반려 (담당 상담사 또는 관리자).
--   pending → approved / rejected(사유 필수). suspended → approved(활동 재개)는 관리자만.
--   같은 결정을 다시 보내면 그대로(멱등). 반환: {mentor_id, status}
create function public.review_mentor(p_mentor_id uuid, p_approve boolean, p_note text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_m public.mentors%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_want text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_approve is null then
    raise exception 'invalid_input' using detail = 'approve';
  end if;
  if not public.is_staff() or not public.can_review_mentor(p_mentor_id) then
    raise exception 'forbidden';
  end if;
  select * into v_m from public.mentors where user_id = p_mentor_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  v_want := case when p_approve then 'approved' else 'rejected' end;
  if v_m.status = v_want then
    return jsonb_build_object('mentor_id', v_m.user_id, 'status', v_m.status);
  end if;
  if not p_approve and v_note is null then
    raise exception 'reason_required';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'invalid_input' using detail = 'note';
  end if;
  if v_m.status = 'suspended' then
    if not (p_approve and public.is_admin()) then
      raise exception 'invalid_state';
    end if;
  elsif v_m.status <> 'pending' then
    raise exception 'invalid_state';
  end if;

  update public.mentors
     set status = v_want, reviewed_by = v_uid, reviewed_at = now(), review_note = v_note,
         accepting = case when p_approve then true else accepting end
   where user_id = p_mentor_id returning * into v_m;
  perform public.enqueue_notification(p_mentor_id, 'mentor_reviewed',
    'mentor_review:' || p_mentor_id::text || ':' || extract(epoch from v_m.reviewed_at)::bigint::text,
    jsonb_build_object('approved', p_approve, 'note', v_note));
  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (v_uid, case when p_approve then 'mentor_approved' else 'mentor_rejected' end, p_mentor_id::text,
          jsonb_build_object('note', v_note));
  return jsonb_build_object('mentor_id', v_m.user_id, 'status', v_m.status);
end;
$$;

-- resolve_mentor_report(report_id, action, note): 관리자 신고 검토.
--   dismiss(조치 없음) / suspend_mentor(멘토 활동 중단: 진행 중 신청 모두 멈춤, 멘티에게 알림). 메모 필수.
--   같은 조치를 다시 보내면 그대로(멱등). 반환: {report_id, resolution}
create function public.resolve_mentor_report(p_report_id uuid, p_action text, p_note text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_p public.mentor_reports%rowtype;
  v_r public.mentor_requests%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_resolution text;
  q record;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_action is null or p_action not in ('dismiss', 'suspend_mentor') then
    raise exception 'invalid_input' using detail = 'action';
  end if;
  v_resolution := case p_action when 'dismiss' then 'dismissed' else 'mentor_suspended' end;
  select * into v_p from public.mentor_reports where id = p_report_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_p.status = 'resolved' then
    if v_p.resolution = v_resolution then
      return jsonb_build_object('report_id', v_p.id, 'resolution', v_p.resolution);
    end if;
    raise exception 'invalid_state';
  end if;
  if v_note is null then
    raise exception 'reason_required';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'invalid_input' using detail = 'note';
  end if;

  update public.mentor_reports
     set status = 'resolved', resolution = v_resolution, resolution_note = v_note, resolved_by = v_uid, resolved_at = now()
   where id = v_p.id returning * into v_p;

  if p_action = 'suspend_mentor' then
    select * into v_r from public.mentor_requests where id = v_p.request_id;
    update public.mentors set status = 'suspended', accepting = false where user_id = v_r.mentor_id;
    for q in
      select r.id, r.mentee_id, r.topic from public.mentor_requests r
      where r.mentor_id = v_r.mentor_id and r.status in ('pending', 'accepted')
      for update
    loop
      update public.mentor_requests set status = 'stopped', closed_at = now() where id = q.id;
      update public.mentor_sessions set stopped_at = coalesce(stopped_at, now()), video_url = null where request_id = q.id;
      perform public.enqueue_notification(q.mentee_id, 'mentor_match_stopped', 'mentor_request:' || q.id::text,
        jsonb_build_object('request_id', q.id, 'topic', q.topic));
    end loop;
  end if;

  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (v_uid, 'mentor_report_resolved', v_p.id::text, jsonb_build_object('resolution', v_resolution, 'note', v_note));
  return jsonb_build_object('report_id', v_p.id, 'resolution', v_p.resolution);
end;
$$;

-- staff_mentoring_overview(): /staff/mentoring 화면.
--   상담사: 담당 졸업생의 재직 확인 대기·멘토 목록. 관리자: 전체 + 신고 + 후기·신청 집계 + 화상 링크 형식.
-- 반환: {enabled, is_admin, pending:[...], mentors:[...], counts:{status: n}, reports:[...]|null, stats:{...}|null,
--        video_link_template|null}
create function public.staff_mentoring_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.is_admin();
  v_now timestamptz := now();
  v_minutes int := public.mentoring_setting_int('mentoring.session_minutes', 30);
  v_reports jsonb;
  v_stats jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;

  if v_admin then
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'request_id', p.request_id, 'source', p.source, 'reason', p.reason, 'detail', p.detail,
        'status', p.status, 'resolution', p.resolution, 'resolution_note', p.resolution_note,
        'resolved_at', p.resolved_at, 'created_at', p.created_at,
        'reporter_role', case when p.reporter_id = r.mentor_id then 'mentor' else 'mentee' end,
        'mentor_id', r.mentor_id, 'mentor_name', um.name, 'mentee_name', ue.name,
        'request_state', public.mentor_request_state(r.status, r.expires_at, s.proposed_slots, s.scheduled_at, v_now, v_minutes),
        'topic', r.topic, 'mentor_status', m.status)
      order by (p.status = 'open') desc, p.created_at desc), '[]'::jsonb)
      into v_reports
    from (select * from public.mentor_reports order by (status = 'open') desc, created_at desc limit 200) p
    join public.mentor_requests r on r.id = p.request_id
    left join public.mentor_sessions s on s.request_id = r.id
    join public.mentors m on m.user_id = r.mentor_id
    join public.users um on um.id = r.mentor_id
    join public.users ue on ue.id = r.mentee_id;

    select jsonb_build_object(
      'requests', coalesce((
        select jsonb_object_agg(st, n) from (
          select public.mentor_request_state(r.status, r.expires_at, s.proposed_slots, s.scheduled_at, v_now, v_minutes) st,
                 count(*) n
          from public.mentor_requests r left join public.mentor_sessions s on s.request_id = r.id
          group by 1) a), '{}'::jsonb),
      'requests_this_month', (select count(*) from public.mentor_requests r
                              where r.created_at >= public.mentoring_month_start(v_now)),
      'mentee_reviews', (select jsonb_build_object('count', count(*),
                                  'avg', jsonb_build_array(round(avg(s.mentee_ratings[1]), 2), round(avg(s.mentee_ratings[2]), 2),
                                                           round(avg(s.mentee_ratings[3]), 2)))
                         from public.mentor_sessions s where s.mentee_reviewed_at is not null),
      'mentor_reviews', (select jsonb_build_object('count', count(*),
                                  'avg', jsonb_build_array(round(avg(s.mentor_ratings[1]), 2), round(avg(s.mentor_ratings[2]), 2),
                                                           round(avg(s.mentor_ratings[3]), 2)))
                         from public.mentor_sessions s where s.mentor_reviewed_at is not null),
      'comments', coalesce((
        select jsonb_agg(jsonb_build_object('side', z.side, 'comment', z.comment, 'at', z.at) order by z.at desc)
        from (
          select y.side, y.comment, y.at from (
            select 'mentee' as side, s.mentee_comment as comment, s.mentee_reviewed_at as at
            from public.mentor_sessions s where s.mentee_comment is not null
            union all
            select 'mentor', s.mentor_comment, s.mentor_reviewed_at
            from public.mentor_sessions s where s.mentor_comment is not null
          ) y order by y.at desc limit 30) z), '[]'::jsonb)
    ) into v_stats;
  end if;

  return jsonb_build_object(
    'enabled', public.feature_enabled('mentoring'),
    'is_admin', v_admin,
    'pending', coalesce((
      select jsonb_agg(jsonb_build_object(
          'mentor_id', m.user_id, 'name', u.name, 'student_no', g.student_no, 'dept', m.dept, 'source', m.source,
          'job', m.job, 'industry', m.industry, 'years', m.years, 'region', m.region, 'company_name', m.company_name,
          'submitted_at', m.submitted_at,
          'employment', (select jsonb_build_object('company', e.company, 'job_title', e.job_title, 'verified_at', e.verified_at)
                         from public.employments e
                         where e.graduate_id = m.user_id and e.verified_at is not null and e.end_date is null
                           and e.rejected_at is null
                         order by e.verified_at desc limit 1))
        order by m.submitted_at)
      from public.mentors m
      join public.graduates g on g.user_id = m.user_id
      join public.users u on u.id = m.user_id
      where m.status = 'pending' and (v_admin or g.counselor_id = v_uid)
    ), '[]'::jsonb),
    'mentors', coalesce((
      select jsonb_agg(jsonb_build_object(
          'mentor_id', m.user_id, 'name', u.name, 'status', m.status, 'source', m.source, 'dept', m.dept, 'job', m.job,
          'accepting', m.accepting, 'monthly_limit', m.monthly_limit,
          'month_used', public.mentor_month_used(m.user_id, v_now), 'reviewed_at', m.reviewed_at,
          'invited_at', m.invited_at)
        order by m.status, u.name)
      from public.mentors m
      join public.graduates g on g.user_id = m.user_id
      join public.users u on u.id = m.user_id
      where m.status <> 'pending' and (v_admin or g.counselor_id = v_uid)
    ), '[]'::jsonb),
    'counts', coalesce((select jsonb_object_agg(status, n) from (
        select m.status, count(*) n from public.mentors m
        join public.graduates g on g.user_id = m.user_id
        where v_admin or g.counselor_id = v_uid group by m.status) c), '{}'::jsonb),
    'reports', v_reports,
    'stats', v_stats,
    'video_link_template', case when v_admin then public.get_setting('mentoring.video_link_template') #>> '{}' end
  );
end;
$$;

-- ═════════════════════════════ 8. 실행 권한 ═════════════════════════════
-- 새 함수는 기본으로 PUBLIC(anon 포함)에 열리므로 모두 거둔 뒤 필요한 것만 준다. anon에게는 열지 않는다.
revoke execute on function
  public.mentoring_setting_int(text, int),
  public.mentoring_month_start(timestamptz),
  public.mentoring_mask_name(text),
  public.mentor_match_score(text, text, text, text[], text, text, jsonb),
  public.mentoring_fill_video_link(text, text, uuid),
  public.mentor_request_state(text, timestamptz, timestamptz[], timestamptz, timestamptz, int),
  public.mentor_month_used(uuid, timestamptz),
  public.mentee_open_count(uuid, timestamptz),
  public.mentor_eligibility(uuid),
  public.mentoring_require_graduate(),
  public.mentor_card(uuid, timestamptz),
  public.mentoring_expire(timestamptz),
  public.mentoring_status(),
  public.register_mentor(jsonb),
  public.set_mentor_accepting(boolean),
  public.mentor_recommendations(int),
  public.mentor_profile(uuid),
  public.request_mentor(uuid, text, text[]),
  public.mentor_request_view(uuid, uuid, timestamptz),
  public.my_mentor_requests(),
  public.mentoring_lock_request(uuid, uuid),
  public.respond_mentor_request(uuid, boolean),
  public.cancel_mentor_request(uuid),
  public.propose_mentor_slots(uuid, timestamptz[]),
  public.choose_mentor_slot(uuid, timestamptz),
  public.submit_mentor_review(uuid, int[], text),
  public.report_mentor_match(uuid, text, text, text),
  public.mentor_activity_certificate(int, int),
  public.can_review_mentor(uuid),
  public.invite_mentor(text),
  public.review_mentor(uuid, boolean, text),
  public.resolve_mentor_report(uuid, text, text),
  public.staff_mentoring_overview()
from public, anon, authenticated;

-- 화면이 부르는 함수 (안에서 역할·본인·기능 스위치를 다시 확인)
grant execute on function
  public.mentoring_status(),
  public.register_mentor(jsonb),
  public.set_mentor_accepting(boolean),
  public.mentor_recommendations(int),
  public.mentor_profile(uuid),
  public.request_mentor(uuid, text, text[]),
  public.my_mentor_requests(),
  public.respond_mentor_request(uuid, boolean),
  public.cancel_mentor_request(uuid),
  public.propose_mentor_slots(uuid, timestamptz[]),
  public.choose_mentor_slot(uuid, timestamptz),
  public.submit_mentor_review(uuid, int[], text),
  public.report_mentor_match(uuid, text, text, text),
  public.mentor_activity_certificate(int, int),
  public.invite_mentor(text),
  public.review_mentor(uuid, boolean, text),
  public.resolve_mentor_report(uuid, text, text),
  public.staff_mentoring_overview()
to authenticated;

-- 예약 작업 (service_role, pg_cron)
grant execute on function public.mentoring_expire(timestamptz) to service_role;
