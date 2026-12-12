-- E1 DB 스키마: 설계서 "데이터 모델", "추가 테이블", MVP 확장 테이블(status_history, events, job_runs, feature_flags)
--
-- 규칙
-- - 테이블·컬럼 이름은 설계서 표를 그대로 쓴다. 설계서에 없는 컬럼은 줄 끝에 "-- 추가(임의)"로 표시한다.
-- - 상태 값은 PG enum 대신 text + check 제약으로 둔다 (값을 늘릴 때 "추가 → 배포 → 정리"가 쉽다).
--   화면 문구(한국어)와 DB 코드(영문)의 대응은 각 check 제약 위 주석에 적는다.
-- - 시각은 모두 timestamptz(UTC 저장)다.
-- - graduates의 기본 키는 user_id(= auth.users.id)다. 그래서 다른 테이블의 graduate_id는 곧 졸업생의 auth uid다.

-- ───────────────────────────── 계정 ─────────────────────────────

create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  -- graduate(졸업생) / counselor(상담사) / admin(관리자)
  role text not null default 'graduate' check (role in ('graduate', 'counselor', 'admin')),
  email text,
  name text,
  is_active boolean not null default true, -- 추가(임의): deactivate_user로 끄면 모든 권한 도우미가 false
  created_at timestamptz not null default now()
);
create index users_role_idx on public.users (role) where is_active;

-- 학과별 기본 상담사 (담당 자동 배정)
create table public.departments (
  dept text primary key,
  default_counselor_id uuid references public.users (id) on delete set null
);

-- 가입 시 대조용 명단
create table public.graduate_roster (
  student_no text primary key,
  name text not null,
  birth date not null,
  dept text not null,
  -- bachelor(학사) / master(석사) / doctor(박사)
  degree text not null default 'bachelor' check (degree in ('bachelor', 'master', 'doctor')),
  grad_date date not null,
  email text,
  imported_at timestamptz not null default now(),
  invite_count int not null default 0 check (invite_count >= 0),
  last_invited_at timestamptz,
  invite_expires_at timestamptz,
  registered_at timestamptz
);
create index graduate_roster_unregistered_idx on public.graduate_roster (last_invited_at) where registered_at is null;

create table public.graduates (
  user_id uuid primary key references public.users (id) on delete cascade,
  student_no text not null unique,
  dept text,
  degree text check (degree in ('bachelor', 'master', 'doctor')),
  grad_date date,
  phone text,
  consent_at timestamptz,
  -- 선택 동의 항목: {"notifications": bool, "counselor_contact": bool, "mood_share": bool, "dept_share": bool}
  consent_optional jsonb not null default '{}'::jsonb,
  counselor_id uuid references public.users (id) on delete set null,
  -- 라이프사이클 8개 상태
  -- invited(초대됨) active(활동 중) resting(휴식) interviewing(면접 중) lost_contact(연락 끊김)
  -- pending_employment(취업 확인 대기) employed(취업) closed(종결)
  status text not null default 'invited' check (
    status in ('invited', 'active', 'resting', 'interviewing', 'lost_contact', 'pending_employment', 'employed', 'closed')
  ),
  -- 추가(임의): 명단에 없는 가입자의 "확인 대기". approved(승인) / pending(확인 대기) / rejected(거절)
  approval_status text not null default 'approved' check (approval_status in ('approved', 'pending', 'rejected')),
  -- 추가(임의): 온보딩 4단계 연락 선호. {"channel": "email"|"phone", "frequency": "monthly"|"biweekly"|"as_needed", "quiet_hours": {...}}
  contact_prefs jsonb not null default '{"channel": "email", "frequency": "monthly"}'::jsonb,
  created_at timestamptz not null default now(), -- 추가(임의)
  updated_at timestamptz not null default now() -- 추가(임의)
);
create index graduates_counselor_idx on public.graduates (counselor_id);
create index graduates_dept_idx on public.graduates (dept);
create index graduates_status_idx on public.graduates (status);
create index graduates_pending_idx on public.graduates (created_at) where approval_status = 'pending';

-- 라이프사이클 상태 이력 (graduates.status 변경 시 트리거로 기록)
create table public.status_history (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  from_status text,
  to_status text not null,
  -- self(본인) / counselor(상담사·관리자) / system(시스템)
  actor_type text not null check (actor_type in ('self', 'counselor', 'system')),
  actor_id uuid,
  created_at timestamptz not null default now()
);
create index status_history_graduate_idx on public.status_history (graduate_id, created_at desc);

-- ───────────────────────────── 체크인·위험도 ─────────────────────────────

create table public.checkins (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  -- 체크인 1번 선택지 10개
  -- job_seeking(구직 중) exam_prep(취업 준비: 시험·자격증) public_sector_prep(공무원·공기업 준비)
  -- further_study(진학 준비) startup_freelance(창업·프리랜서) military(군 복무 중) abroad(해외 체류)
  -- resting(잠시 쉬는 중) employed(취업했어요) employed_job_changing(취업했지만 이직 준비 중)
  status text not null check (
    status in (
      'job_seeking', 'exam_prep', 'public_sector_prep', 'further_study', 'startup_freelance',
      'military', 'abroad', 'resting', 'employed', 'employed_job_changing'
    )
  ),
  -- 직무 대분류 12개 중 최대 3개 (대분류 목록은 설계서에 없어 코드 값을 강제하지 않는다)
  desired_jobs text[] not null default '{}' check (cardinality(desired_jobs) <= 3),
  -- daegu_gyeongbuk(대구·경북) capital(수도권) other(기타 지역) any(무관)
  desired_region text check (desired_region in ('daegu_gyeongbuk', 'capital', 'other', 'any')),
  -- full_time(정규직) contract(계약직) intern(인턴) any(무관)
  desired_employment_type text check (desired_employment_type in ('full_time', 'contract', 'intern', 'any')),
  -- 체크인 3번 선택지 5개: exploring(방향 탐색) documents(서류 준비) applying(지원 중)
  -- interviewing(면접 진행 중) awaiting_result(최종 결과 대기)
  stage text check (stage in ('exploring', 'documents', 'applying', 'interviewing', 'awaiting_result')),
  -- counseling(진로 상담) document_review(서류 첨삭) interview_practice(면접 연습) job_training(직무 교육)
  -- job_info(채용 정보) internship(인턴십·일경험) wellbeing(생활·심리 지원) unsure(아직 모르겠어요)
  needs text[] not null default '{}' check (
    needs <@ array['counseling', 'document_review', 'interview_practice', 'job_training', 'job_info', 'internship', 'wellbeing', 'unsure']::text[]
  ),
  mood smallint check (mood between 1 and 5),
  memo text check (char_length(memo) <= 200),
  created_at timestamptz not null default now()
);
create index checkins_graduate_idx on public.checkins (graduate_id, created_at desc);

-- 체크인 중간 저장 (졸업생당 1건)
create table public.checkin_drafts (
  graduate_id uuid primary key references public.graduates (user_id) on delete cascade,
  answers jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 현재 위험도 (졸업생당 1건, 재계산 때 덮어씀)
create table public.risk_scores (
  graduate_id uuid primary key references public.graduates (user_id) on delete cascade,
  score int not null check (score >= 0),
  -- watch(관심) / caution(주의) / urgent(긴급)
  level text not null check (level in ('watch', 'caution', 'urgent')),
  reasons jsonb not null default '[]'::jsonb,
  computed_at timestamptz not null default now()
);
create index risk_scores_level_idx on public.risk_scores (level, score desc);

-- ───────────────────────────── 프로그램·신청 ─────────────────────────────

create table public.programs (
  id uuid primary key default gen_random_uuid(),
  -- internship(인턴십) field_practice(현장실습) job_referral(채용추천) training(교육) camp(캠프)
  type text not null check (type in ('internship', 'field_practice', 'job_referral', 'training', 'camp')),
  title text not null,
  org_name text,
  job_tags text[] not null default '{}',
  -- first_come(선착순) / selective(선발형) / referral(추천형)
  selection_type text not null check (selection_type in ('first_come', 'selective', 'referral')),
  capacity int not null check (capacity > 0),
  waitlist_limit int check (waitlist_limit >= 0),
  wish_opens_at timestamptz,
  apply_opens_at timestamptz not null,
  apply_closes_at timestamptz not null,
  confirm_hours int not null default 48 check (confirm_hours > 0),
  cancel_deadline timestamptz,
  starts_at timestamptz,
  ends_at timestamptz,
  eligibility jsonb not null default '{}'::jsonb,
  description text, -- 추가(임의)
  location text, -- 추가(임의)
  -- 추가(임의): 추천 점수의 지역·고용형태 일치용. region은 checkins.desired_region 코드 + online(온라인)
  region text check (region in ('daegu_gyeongbuk', 'capital', 'other', 'online')),
  employment_type text check (employment_type in ('full_time', 'contract', 'intern')),
  -- 추가(임의): pause_program / cancel_program 용. active(운영) / paused(신청 일시 중지) / cancelled(운영 취소)
  status text not null default 'active' check (status in ('active', 'paused', 'cancelled')),
  created_by uuid default auth.uid() references public.users (id) on delete set null, -- 추가(임의)
  created_at timestamptz not null default now(), -- 추가(임의)
  updated_at timestamptz not null default now(), -- 추가(임의)
  check (apply_opens_at < apply_closes_at),
  check (starts_at is null or ends_at is null or starts_at <= ends_at)
);
create index programs_apply_opens_idx on public.programs (apply_opens_at);
create index programs_apply_closes_idx on public.programs (apply_closes_at);

-- 추가(임의): 프로그램 운영 상담사 지정 (관리자 기능 "프로그램 운영자 지정"). 설계서 데이터 모델에 자리가 없어 새로 만듦
create table public.program_operators (
  program_id uuid not null references public.programs (id) on delete cascade,
  counselor_id uuid not null references public.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (program_id, counselor_id)
);
create index program_operators_counselor_idx on public.program_operators (counselor_id);

create table public.wishlists (
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  program_id uuid not null references public.programs (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (graduate_id, program_id)
);
create index wishlists_program_idx on public.wishlists (program_id);

create table public.applications (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.programs (id) on delete cascade,
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  -- submitted(접수) selected(선발) confirmed(확정) waitlisted(대기) rejected(탈락) cancelled(취소)
  -- forfeited(포기) op_cancelled(운영 취소) completed(수료) no_show(불참)
  status text not null check (
    status in ('submitted', 'selected', 'confirmed', 'waitlisted', 'rejected', 'cancelled', 'forfeited', 'op_cancelled', 'completed', 'no_show')
  ),
  applied_at timestamptz not null default now(),
  waitlist_no int check (waitlist_no > 0),
  score numeric,
  score_detail jsonb,
  decided_at timestamptz,
  confirm_due_at timestamptz,
  confirmed_at timestamptz,
  late_cancel boolean not null default false,
  unique (program_id, graduate_id)
);
create index applications_graduate_idx on public.applications (graduate_id);
create index applications_program_status_idx on public.applications (program_id, status);
create index applications_confirm_due_idx on public.applications (confirm_due_at) where status = 'selected';

create table public.application_events (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete cascade,
  from_status text,
  to_status text not null,
  actor_id uuid,
  reason text, -- 추가(임의): adjust_selection 사유 필수
  created_at timestamptz not null default now()
);
create index application_events_application_idx on public.application_events (application_id, created_at);

create table public.penalties (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  reason text not null,
  until timestamptz,
  application_id uuid references public.applications (id) on delete set null, -- 추가(임의): 어떤 불참에서 생겼는지
  lifted_at timestamptz, -- 추가(임의): lift_penalty
  lifted_by uuid references public.users (id) on delete set null, -- 추가(임의)
  created_at timestamptz not null default now() -- 추가(임의)
);
create index penalties_graduate_idx on public.penalties (graduate_id, until);

-- 이의 신청: application_id 또는 penalty_id 중 하나
create table public.appeals (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade, -- 추가(임의): RLS 판정용
  application_id uuid references public.applications (id) on delete cascade,
  penalty_id uuid references public.penalties (id) on delete cascade,
  reason text not null,
  file_url text,
  -- pending(대기) / accepted(받아들임) / rejected(받아들이지 않음)
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  answered_by uuid references public.users (id) on delete set null,
  answer_reason text, -- 추가(임의)
  answered_at timestamptz, -- 추가(임의)
  created_at timestamptz not null default now(), -- 추가(임의)
  check (num_nonnulls(application_id, penalty_id) = 1)
);
-- appeal_exists: 제한 하나에 이의 신청 하나
create unique index appeals_penalty_uniq on public.appeals (penalty_id) where penalty_id is not null;
create index appeals_graduate_idx on public.appeals (graduate_id);

create table public.job_postings (
  id uuid primary key default gen_random_uuid(),
  company text not null,
  title text not null,
  tags text[] not null default '{}',
  region text check (region in ('daegu_gyeongbuk', 'capital', 'other', 'online')),
  deadline timestamptz,
  source_url text,
  created_at timestamptz not null default now() -- 추가(임의)
);
create index job_postings_deadline_idx on public.job_postings (deadline);

create table public.recommendations (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  -- program / job_posting
  item_type text not null check (item_type in ('program', 'job_posting')),
  item_id uuid not null,
  reason text,
  score int, -- 추가(임의): 규칙 점수
  dismissed_at timestamptz, -- 추가(임의): dismiss_recommendation
  clicked_at timestamptz,
  applied_at timestamptz,
  created_at timestamptz not null default now(), -- 추가(임의)
  unique (graduate_id, item_type, item_id)
);

-- ───────────────────────────── 상담·연락·취업 ─────────────────────────────

create table public.counseling_sessions (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  counselor_id uuid references public.users (id) on delete set null,
  scheduled_at timestamptz,
  -- in_person(대면) / phone(전화) / video(화상)
  channel text check (channel in ('in_person', 'phone', 'video')),
  -- booked(예약) completed(완료) cancelled(취소) late_cancelled(늦은 취소) no_show(노쇼)
  status text not null default 'booked' check (status in ('booked', 'completed', 'cancelled', 'late_cancelled', 'no_show')),
  -- 추가(임의): 상담 유형. career(진로) documents(서류) mock_interview(모의면접) wellbeing(마음 상태)
  kind text check (kind in ('career', 'documents', 'mock_interview', 'wellbeing')),
  question text check (char_length(question) <= 200), -- 추가(임의): book_counseling의 사전 질문
  note text,
  ai_summary jsonb,
  next_action text,
  next_due date,
  created_at timestamptz not null default now(), -- 추가(임의)
  updated_at timestamptz not null default now() -- 추가(임의)
);
create index counseling_sessions_graduate_idx on public.counseling_sessions (graduate_id, scheduled_at desc);
create index counseling_sessions_counselor_idx on public.counseling_sessions (counselor_id, scheduled_at);

create table public.counselor_slots (
  id uuid primary key default gen_random_uuid(),
  counselor_id uuid not null references public.users (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  channel text check (channel in ('in_person', 'phone', 'video')),
  booked_session_id uuid unique references public.counseling_sessions (id) on delete set null,
  check (starts_at < ends_at),
  unique (counselor_id, starts_at)
);
create index counselor_slots_open_idx on public.counselor_slots (starts_at) where booked_session_id is null;

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  counselor_id uuid references public.users (id) on delete set null,
  channel text not null check (channel in ('email', 'phone', 'sms', 'in_person', 'video', 'other')),
  -- reached(통화) / no_answer(부재) / replied(회신) / referred(연계)
  result text not null check (result in ('reached', 'no_answer', 'replied', 'referred')),
  created_at timestamptz not null default now()
);
create index contacts_graduate_idx on public.contacts (graduate_id, created_at desc);

create table public.employments (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  company text not null,
  job_title text,
  start_date date,
  proof_file_url text, -- 추가(임의): 증빙 파일(선택). 있으면 "증빙 확인"
  verified_by uuid references public.users (id) on delete set null,
  verified_at timestamptz,
  end_date date, -- 추가(임의): report_resignation
  end_reason text, -- 추가(임의)
  created_at timestamptz not null default now() -- 추가(임의)
);
create index employments_graduate_idx on public.employments (graduate_id);
create index employments_unverified_idx on public.employments (created_at) where verified_at is null;

create table public.counselor_tasks (
  id uuid primary key default gen_random_uuid(),
  counselor_id uuid not null references public.users (id) on delete cascade,
  graduate_id uuid references public.graduates (user_id) on delete cascade,
  -- next_contact(다음 연락) / employment_verify(취업 확인) / interview_result(면접 결과) / crisis_contact(위기 연락)
  kind text not null check (kind in ('next_contact', 'employment_verify', 'interview_result', 'crisis_contact')),
  due_at timestamptz,
  done_at timestamptz,
  created_at timestamptz not null default now() -- 추가(임의)
);
create index counselor_tasks_open_idx on public.counselor_tasks (counselor_id, due_at) where done_at is null;

-- ───────────────────────────── 알림 ─────────────────────────────

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  type text not null,
  target_id text, -- 대상(프로그램·신청 등) id. 리마인드처럼 회차가 있는 알림은 'reminder:2027-01' 같은 문자열을 쓴다
  -- email / in_app (alimtalk은 확장)
  channel text not null default 'email' check (channel in ('email', 'in_app', 'alimtalk')),
  -- pending(예약) / sent(발송) / failed(실패) / skipped(동의·야간·한도로 건너뜀)
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  retry_count int not null default 0 check (retry_count >= 0),
  scheduled_at timestamptz not null default now(), -- 추가(임의): send_due_notifications 대상 시각
  payload jsonb not null default '{}'::jsonb, -- 추가(임의): 템플릿 변수
  sent_at timestamptz,
  opened_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now(), -- 추가(임의)
  unique nulls not distinct (user_id, type, target_id)
);
create index notifications_due_idx on public.notifications (scheduled_at) where status = 'pending';
create index notifications_inbox_idx on public.notifications (user_id, created_at desc);

create table public.notification_prefs (
  user_id uuid not null references public.users (id) on delete cascade,
  type text not null, -- 알림 종류. 'all'은 연락 중단 전체 스위치(임의)
  enabled boolean not null default true,
  channel text not null default 'email' check (channel in ('email', 'in_app', 'alimtalk')),
  primary key (user_id, type)
);

create table public.notification_templates (
  type text primary key,
  subject text not null,
  body text not null
);

-- ───────────────────────────── 운영·시스템 ─────────────────────────────

create table public.settings (
  key text primary key,
  value jsonb not null,
  description text, -- 추가(임의): 관리자 화면 설명
  updated_by uuid references public.users (id) on delete set null,
  updated_at timestamptz not null default now() -- 추가(임의)
);

create table public.feature_flags (
  name text primary key,
  enabled boolean not null default false,
  updated_by uuid references public.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.job_runs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  processed_count int not null default 0,
  error text
);
create index job_runs_job_idx on public.job_runs (job_name, started_at desc);

-- 분석 이벤트: (이름, 졸업생 id 해시, 시각, 속성 JSON). 졸업생 id는 해시로만 남긴다
create table public.events (
  id bigint generated always as identity primary key,
  name text not null,
  graduate_hash text,
  props jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index events_name_idx on public.events (name, created_at);

-- AI 호출 기록 (보낸 본문은 저장하지 않음)
create table public.ai_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users (id) on delete set null,
  purpose text not null,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now()
);
create index ai_calls_user_day_idx on public.ai_calls (user_id, created_at);

-- 감사 로그: 추가만 가능 (수정·삭제 차단은 20261214000300_rls.sql)
-- actor_id에는 외래 키를 걸지 않는다. 계정이 지워져도 기록은 바뀌지 않아야 하기 때문이다.
create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  target_id text,
  detail jsonb not null default '{}'::jsonb, -- 추가(임의): 사유, 변경 전후 값
  created_at timestamptz not null default now()
);
create index audit_logs_target_idx on public.audit_logs (target_id, created_at desc);
create index audit_logs_actor_idx on public.audit_logs (actor_id, created_at desc);

-- ───────────────────────────── 경쟁률 뷰 ─────────────────────────────

-- 경쟁률·신청 수는 모든 역할이 읽는다(권한 매트릭스). applications·wishlists는 RLS로 본인 것만 보이므로
-- 이 뷰는 소유자 권한으로 집계한다(security_invoker = false). 개인을 알 수 있는 컬럼은 내보내지 않는다.
create view public.program_stats with (security_barrier = true) as
select
  p.id as program_id,
  coalesce(w.wish_count, 0)::int as wish_count,
  coalesce(a.applied_count, 0)::int as applied_count,
  coalesce(a.confirmed_count, 0)::int as confirmed_count,
  coalesce(a.waitlist_count, 0)::int as waitlist_count,
  p.capacity,
  round(coalesce(a.applied_count, 0)::numeric / p.capacity, 2) as ratio,
  -- 추가(임의): 오픈 전 예상 경쟁률(담기 수 ÷ 정원), 남은 자리(정원 - 선발·확정·수료·불참)
  round(coalesce(w.wish_count, 0)::numeric / p.capacity, 2) as expected_ratio,
  greatest(p.capacity - coalesce(a.seat_count, 0), 0)::int as remaining
from public.programs p
left join (
  select program_id, count(*) as wish_count
  from public.wishlists
  group by program_id
) w on w.program_id = p.id
left join (
  select
    program_id,
    count(*) filter (where status not in ('cancelled', 'op_cancelled')) as applied_count,
    count(*) filter (where status in ('confirmed', 'completed', 'no_show')) as confirmed_count,
    count(*) filter (where status = 'waitlisted') as waitlist_count,
    count(*) filter (where status in ('selected', 'confirmed', 'completed', 'no_show')) as seat_count
  from public.applications
  group by program_id
) a on a.program_id = p.id;

-- Realtime: 뷰는 구독할 수 없으므로 바탕 테이블을 발행에 넣는다.
-- 주의: postgres_changes는 구독자의 RLS를 따르므로 졸업생은 남의 신청 변경 이벤트를 받지 못한다.
-- 화면(E9)은 programs 변경 또는 주기적 재조회로 program_stats를 다시 읽는다.
alter publication supabase_realtime add table public.programs, public.applications, public.wishlists;
