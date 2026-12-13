-- 확장 X6 서류 첨삭 · 모의면접 (설계서 "이력서·자기소개서 관리와 첨삭", "모의면접")
--
-- 테이블 (설계서 "추가 테이블": resumes·essays·review_requests. 나머지 이름은 임의)
--   resumes              이력서 버전 (졸업생당 최대 documents.resume_max_versions = 3)
--   essays               자기소개서 문항·답변 (문항당 documents.essay_answer_max_chars = 2000자)
--   review_requests      상담사 첨삭 신청·회신 (동시 1건, 월 3건)
--   application_resumes  (임의) 프로그램 신청서에 붙인 이력서 버전과 그때의 사본
--   interview_questions  (임의) 모의면접 질문 은행 (공통 30, 직무별 10씩 시드)
--   mock_interviews      (임의) AI 텍스트 모의면접 기록 (본인만, 상담사 공유는 본인 선택)
--   programs.resume_required        (추가 임의) 서류형 프로그램 표시. 켜져 있으면 신청 때 이력서 첨부 필수
--   counseling_sessions.interview_eval (추가 임의) 상담사 모의면접 평가표 (태도·내용·전달 각 1~5점, 코멘트)
--
-- 화면이 부르는 함수 (인자 → 반환, 오류 코드). 모두 security definer + search_path ''이고 안에서 역할을 다시 확인한다.
--   졸업생
--     documents_overview() → {resume_count, resume_max, essay_answer_max, ai_check_limit, ai_check_used,
--                              review_monthly_limit, review_month_count, review_concurrent_limit, review_open_count,
--                              review_due_max_days, review_reply_business_days}
--     save_resume(id, data, expected_version) → 행 jsonb.            같은 id면 고친다(멱등). 오류: resume_limit(detail=최대),
--                                                                   version_conflict, invalid_input(detail=칸)
--     delete_resume(id) → {id, deleted}.                             없으면 deleted=false (멱등)
--     set_resume_file(id, path) → 행 jsonb.                          path는 proofs 버킷 <uid>/resumes/<id>.pdf 또는 null
--     save_essay(id, data) → 행 jsonb.                               오류: invalid_input(detail=answer_too_long 등), essay_limit
--     delete_essay(id) → {id, deleted}
--     begin_ai_use('document_check') → {call_id, used, limit, remaining}. 오류: daily_limit(detail=한도), feature_disabled
--     finish_ai_use(call_id, tokens_in, tokens_out, sent) → {id, kept}. sent=false면 기록을 지워 한도를 돌려준다
--     request_review(id, doc_type, doc_id, due_date, note) → 행 jsonb. 같은 id면 그대로 돌려준다(멱등).
--                                                                   오류: review_open_exists, review_monthly_limit(detail=한도),
--                                                                   invalid_input(detail=due_date 등), not_found
--     cancel_review(id) → 행 jsonb.                                  대기·배정 상태만. 회신 뒤에는 invalid_state
--     attach_resume(program_id, resume_id|null) → {program_id, resume_id}. 오류: closed, not_found
--     start_mock_interview(id, job_tag, company_type) → 행 jsonb.   같은 id면 그대로(멱등). 오류: daily_limit(detail=한도),
--                                                                   no_questions
--     save_mock_interview_answers(id, answers, submit) → 행 jsonb.  피드백이 나온 뒤에는 invalid_state
--     begin_interview_feedback(id) → {call_id, attempts, max_attempts}. 오류: not_submitted, feedback_attempts(detail=한도)
--     save_mock_interview_feedback(id, call_id, feedback) → 행 jsonb. call_id가 begin_interview_feedback 값과 같아야 한다
--     share_mock_interview(id, shared) → 행 jsonb
--     interview_overview() → {today_count, daily_limit, answer_max_chars, feedback_attempts, ai_enabled,
--                              counselor_month_count, counselor_monthly_limit, status,
--                              counselor_sessions: [{id, scheduled_at, status, eval}]}
--   상담사·관리자
--     review_queue(scope) → [..]. scope 'open'(대기·배정, 마감일 가까운 순) | 'replied'(최근 회신 50건)
--     review_detail(id) → jsonb (사본·회신·졸업생 이름·학과·회신 가능 여부)
--     claim_review(id) → 행 jsonb. 담당 졸업생의 대기 신청을 자기에게 배정 (멱등)
--     assign_review(id, counselor_id|null) → 행 jsonb. 관리자만
--     reply_review(id, reply) → 행 jsonb. 문단별 코멘트·총평, 졸업생 알림 review_replied. 이미 회신했으면 그대로(멱등)
--     shared_mock_interviews() → [..] 담당 졸업생이 공유한 AI 모의면접
--     save_mock_interview_eval(session_id, attitude, content, delivery, comment) → {session_id, interview_eval}
--     set_program_resume_required(program_id, required) → {id, resume_required}. 관리자만
--     upsert_interview_question(id, category, text, active, sort) → 행 jsonb. 관리자만 (멱등)
--   예약 작업 (service_role, 등록은 코디네이터가 함 — PR 표)
--     review_deadline_check(now) → int. 마감 2일 전(documents.review_unassigned_alert_days)까지 미배정이면 관리자 알림
--
-- 트리거
--   counseling_sessions: 모의면접 유형 예약을 한 달(KST, 예약 시각 기준) interview.counselor_monthly_limit(2)회로 막는다.
--     book_counseling은 그대로 두고, 넘으면 invalid_state(detail = mock_interview_limit)
--   applications: 서류형 프로그램(resume_required)은 이력서를 붙이지 않으면 resume_required. 붙였으면 사본을 지금 내용으로 맞춘다.
--
-- 다른 파일의 함수는 다시 만들지 않는다 (job_kind, invoke_job_function, book_counseling, apply_to_program 그대로).

-- ═════════════════════════════ 0. 설정값·기능 스위치 ═════════════════════════════

insert into public.settings (key, value, description) values
  ('documents.resume_max_versions', '3'::jsonb, '이력서 최대 버전 수 (설계서 "최대 3개")'),
  ('documents.essay_answer_max_chars', '2000'::jsonb, '자기소개서 문항당 최대 글자 수 (설계서 "문항당 최대 2,000자")'),
  ('documents.essay_max_count', '30'::jsonb, '졸업생당 자기소개서 문항 최대 개수 (임의 값)'),
  ('documents.ai_check_daily_limit', '5'::jsonb, 'AI 1차 점검 하루 횟수 (설계서 "하루 5회", KST 날짜 기준)'),
  ('documents.review_concurrent_limit', '1'::jsonb, '상담사 첨삭 동시 신청 수 (설계서 "동시에 1건")'),
  ('documents.review_monthly_limit', '3'::jsonb, '상담사 첨삭 월 신청 수 (설계서 "월 3건", KST 달 기준. 배정 전 취소는 세지 않음 — 임의)'),
  ('documents.review_reply_business_days', '3'::jsonb, '첨삭 회신 목표 영업일 (설계서 "영업일 3일 안". 공휴일은 아직 고려하지 않음)'),
  ('documents.review_unassigned_alert_days', '2'::jsonb, '마감 며칠 전까지 미배정이면 관리자에게 알리는지 (설계서 "마감 2일 전")'),
  ('documents.review_due_max_days', '60'::jsonb, '첨삭 마감일로 고를 수 있는 가장 먼 날 (오늘부터 일 수, 임의 값)'),
  ('interview.ai_daily_limit', '3'::jsonb, 'AI 텍스트 모의면접 하루 횟수 (설계서 "하루 3회", KST 날짜 기준)'),
  ('interview.question_count', '5'::jsonb, 'AI 모의면접 질문 수 (설계서 "질문 5개")'),
  ('interview.job_question_count', '2'::jsonb, '질문 5개 중 직무별 질문 수. 나머지는 공통 질문 (임의 값)'),
  ('interview.answer_max_chars', '1500'::jsonb, 'AI 모의면접 답변 하나의 최대 글자 수 (임의 값)'),
  ('interview.feedback_attempts', '2'::jsonb, '면접 한 번에 AI 피드백을 다시 받을 수 있는 횟수 (실패 대비, 임의 값)'),
  ('interview.counselor_monthly_limit', '2'::jsonb, '상담사 모의면접 월 예약 수 (설계서 "월 2회", KST 달·예약 시각 기준)')
on conflict (key) do nothing;

insert into public.feature_flags (name, enabled) values
  ('documents_ai', true), -- AI 1차 점검·모의면접 피드백 (끄면 규칙 점검만, 임의)
  ('job.review_deadline_check', true)
on conflict (name) do nothing;

-- ═════════════════════════════ 1. 스키마 ═════════════════════════════

-- 이력서 버전. content 모양 (lib/documents/resume.ts가 검사):
--   {"basic": {"name", "email", "phone", "address"}, "summary", "education": [{"school", "major", "degree", "period", "status"}],
--    "experiences": [{"org", "role", "period", "description"}], "certificates": [{"name", "issuer", "date"}],
--    "languages": [{"test", "score", "date"}]}
create table public.resumes (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  title text not null check (char_length(title) between 1 and 50), -- 추가(임의): 버전 이름 (예: 마케팅 지원용)
  job_tag text check (job_tag ~ '^[a-z_]{1,40}$'), -- 추가(임의): 직무별 버전 (직무 대분류 코드)
  version int not null default 1 check (version > 0), -- 버전 (저장할 때마다 1씩, 동시 수정 확인용)
  content jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object'), -- 내용 JSON
  file_path text check (file_path is null or char_length(file_path) <= 200), -- 추가(임의): 올린 PDF (proofs 버킷 경로)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now() -- 수정일
);
create index resumes_graduate_idx on public.resumes (graduate_id, updated_at desc);

-- 자기소개서 (회사·문항 유형별)
create table public.essays (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  company text check (char_length(company) <= 100), -- 회사 (비우면 "공통")
  -- 추가(임의): 문항 유형 motivation(지원 동기) growth(성장 과정) strength(성격 장단점) experience(경험·역량)
  --   aspiration(입사 후 포부) other(기타)
  question_type text not null default 'other' check (question_type in ('motivation', 'growth', 'strength', 'experience', 'aspiration', 'other')),
  question text not null check (char_length(question) between 1 and 500), -- 문항
  answer text not null default '' check (char_length(answer) <= 10000), -- 답변 (글자 수 한도는 settings, RPC가 검사)
  version int not null default 1 check (version > 0), -- 추가(임의)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index essays_graduate_idx on public.essays (graduate_id, updated_at desc);

-- 첨삭 신청 (문서, 상태, 담당 상담사, 마감일, 회신)
create table public.review_requests (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  -- resume(이력서) / essay(자기소개서)
  doc_type text not null check (doc_type in ('resume', 'essay')),
  resume_id uuid references public.resumes (id) on delete set null,
  essay_id uuid references public.essays (id) on delete set null,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'), -- 추가(임의): 신청 때 문서 사본 (이후 수정과 무관하게 첨삭)
  -- pending(배정 대기) assigned(배정됨) replied(회신) cancelled(취소)
  status text not null default 'pending' check (status in ('pending', 'assigned', 'replied', 'cancelled')),
  counselor_id uuid references public.users (id) on delete set null, -- 담당 상담사
  due_date date not null, -- 마감일 (한국 날짜, 졸업생 입력)
  note text check (char_length(note) <= 300), -- 추가(임의): 요청 메모
  -- 회신: {"summary": 총평, "comments": [{"paragraph": 문단 번호(0부터), "comment": 코멘트}]}
  reply jsonb check (reply is null or jsonb_typeof(reply) = 'object'),
  assigned_at timestamptz,
  replied_at timestamptz,
  cancelled_at timestamptz,
  unassigned_alerted_at timestamptz, -- 추가(임의): 미배정 관리자 알림을 보낸 시각
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(resume_id, essay_id) <= 1)
);
create index review_requests_graduate_idx on public.review_requests (graduate_id, created_at desc);
create index review_requests_open_idx on public.review_requests (due_date, created_at) where status in ('pending', 'assigned');
create index review_requests_counselor_idx on public.review_requests (counselor_id, status);

-- 서류형 프로그램 표시 (추가 임의: 설계서 "서류형 프로그램만 필수"의 판정 칸)
alter table public.programs add column resume_required boolean not null default false;

-- 신청서에 붙인 이력서 (임의). 신청 전에 고르고, 신청하는 순간 사본을 그때 내용으로 맞춘다.
create table public.application_resumes (
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  program_id uuid not null references public.programs (id) on delete cascade,
  resume_id uuid references public.resumes (id) on delete set null,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  attached_at timestamptz not null default now(),
  primary key (graduate_id, program_id)
);
create index application_resumes_program_idx on public.application_resumes (program_id);

-- 질문 은행 (임의). category: 'common'(공통) 또는 직무 대분류 코드 (맞춤 추천의 직무 태그와 같음)
create table public.interview_questions (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category = 'common' or category ~ '^[a-z_]{1,40}$'),
  text text not null check (char_length(text) between 5 and 300),
  active boolean not null default true,
  sort int not null default 0,
  updated_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index interview_questions_category_idx on public.interview_questions (category, sort) where active;

-- AI 텍스트 모의면접 (임의)
create table public.mock_interviews (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  job_tag text check (job_tag ~ '^[a-z_]{1,40}$'), -- 직무 (null = 공통 질문만)
  -- 회사 유형 (임의): large(대기업) mid_small(중견·중소기업) public(공공기관·공기업) startup(스타트업) foreign(외국계) any(정하지 않음)
  company_type text not null default 'any' check (company_type in ('large', 'mid_small', 'public', 'startup', 'foreign', 'any')),
  questions jsonb not null check (jsonb_typeof(questions) = 'array'), -- [{"id", "text", "category"}] 질문 당시 사본
  answers jsonb not null default '[]'::jsonb check (jsonb_typeof(answers) = 'array'), -- 문자열 배열 (질문 순서)
  -- in_progress(답변 중) submitted(답변 제출, 피드백 대기) feedback_ready(피드백 완료)
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted', 'feedback_ready')),
  feedback jsonb check (feedback is null or jsonb_typeof(feedback) = 'object'),
  feedback_call_id uuid, -- 진행 중인 AI 피드백 호출 (ai_calls.id). 저장할 때 같은 값이어야 한다
  feedback_attempts int not null default 0 check (feedback_attempts >= 0),
  shared_with_counselor boolean not null default false,
  shared_at timestamptz,
  submitted_at timestamptz,
  feedback_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mock_interviews_graduate_idx on public.mock_interviews (graduate_id, created_at desc);

-- 상담사 모의면접 평가표 (추가 임의): {"attitude": 1~5, "content": 1~5, "delivery": 1~5, "comment", "saved_at", "saved_by"}
alter table public.counseling_sessions
  add column interview_eval jsonb check (interview_eval is null or jsonb_typeof(interview_eval) = 'object');

-- ═════════════════════════════ 2. RLS ═════════════════════════════
-- 읽기는 정책으로, 쓰기는 모두 RPC로만 한다.

alter table public.resumes enable row level security;
alter table public.essays enable row level security;
alter table public.review_requests enable row level security;
alter table public.application_resumes enable row level security;
alter table public.interview_questions enable row level security;
alter table public.mock_interviews enable row level security;

revoke all on table public.resumes, public.essays, public.review_requests, public.application_resumes,
  public.interview_questions, public.mock_interviews from anon, authenticated;
grant select on table public.resumes, public.essays, public.review_requests, public.application_resumes,
  public.interview_questions, public.mock_interviews to authenticated;

-- 이력서: 본인, 담당 상담사(첨삭·상담 준비), 관리자
create policy resumes_select_self on public.resumes
  for select to authenticated using (graduate_id = (select auth.uid()));
create policy resumes_select_staff on public.resumes
  for select to authenticated
  using ((select public.is_admin()) or (select public.is_assigned_counselor(graduate_id)));

-- 자기소개서: 본인, 담당 상담사, 관리자
create policy essays_select_self on public.essays
  for select to authenticated using (graduate_id = (select auth.uid()));
create policy essays_select_staff on public.essays
  for select to authenticated
  using ((select public.is_admin()) or (select public.is_assigned_counselor(graduate_id)));

-- 첨삭 신청: 본인, 맡은 상담사, 담당 상담사, 관리자
create policy review_requests_select_self on public.review_requests
  for select to authenticated using (graduate_id = (select auth.uid()));
create policy review_requests_select_staff on public.review_requests
  for select to authenticated
  using (
    (select public.is_admin())
    or counselor_id = (select auth.uid())
    or (select public.is_assigned_counselor(graduate_id))
  );

-- 신청서 첨부: 본인, 관리자, 그 프로그램 운영 상담사, 담당 상담사
create policy application_resumes_select_self on public.application_resumes
  for select to authenticated using (graduate_id = (select auth.uid()));
create policy application_resumes_select_staff on public.application_resumes
  for select to authenticated
  using (
    (select public.is_admin())
    or (select public.is_program_operator(program_id))
    or (select public.is_assigned_counselor(graduate_id))
  );

-- 질문 은행: 상담사·관리자는 모두, 졸업생은 켜진 것만 (질문은 공개해도 되는 일반 문장)
create policy interview_questions_select on public.interview_questions
  for select to authenticated using (active or (select public.is_staff()));

-- AI 모의면접: 본인만. 본인이 공유하면 담당 상담사도 (관리자는 아님 — 설계서 "본인만 열람, 상담사 공유는 본인 선택")
create policy mock_interviews_select_self on public.mock_interviews
  for select to authenticated using (graduate_id = (select auth.uid()));
create policy mock_interviews_select_shared on public.mock_interviews
  for select to authenticated
  using (shared_with_counselor and (select public.is_assigned_counselor(graduate_id)));

-- ═════════════════════════════ 3. 공통 도우미 ═════════════════════════════

-- 한국 날짜 기준 오늘 0시(UTC 시각)
create function public.documents_kst_day_start(p_now timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((p_now at time zone 'Asia/Seoul')::date)::timestamp at time zone 'Asia/Seoul'
$$;

-- 한국 달력 기준 이번 달 1일 0시(UTC 시각)
create function public.documents_kst_month_start(p_now timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select (date_trunc('month', (p_now at time zone 'Asia/Seoul')::date::timestamp)) at time zone 'Asia/Seoul'
$$;

-- 졸업생 본인 확인 + 행 잠금 (한도 검사를 한 줄로 세운다). 졸업생이 아니면 forbidden, 행이 없으면 not_registered
create function public.documents_lock_self()
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  perform 1 from public.graduates g where g.user_id = v_uid for update;
  if not found then
    raise exception 'not_registered';
  end if;
  return v_uid;
end;
$$;

-- 문자열 칸 읽기 (앞뒤 공백 제거, 빈 값은 null)
create function public.documents_text(p_data jsonb, p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(btrim(coalesce(p_data ->> p_key, '')), '')
$$;

-- ═════════════════════════════ 4. 이력서 ═════════════════════════════

-- 이력서 행 → 화면용 jsonb
create function public.resume_json(p_row public.resumes)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_row.id, 'graduate_id', p_row.graduate_id, 'title', p_row.title, 'job_tag', p_row.job_tag,
    'version', p_row.version, 'content', p_row.content, 'file_path', p_row.file_path,
    'created_at', p_row.created_at, 'updated_at', p_row.updated_at
  )
$$;

-- save_resume(id, data, expected_version): data = {"title", "job_tag", "content"}.
-- 새 id면 만들고(최대 개수 검사), 있는 id면 고친다. expected_version을 주면 현재 버전과 같을 때만 고친다(version_conflict).
-- 같은 내용으로 다시 보내면 버전을 올리지 않는다(멱등).
create function public.save_resume(p_id uuid, p_data jsonb, p_expected_version int default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_row public.resumes%rowtype;
  v_title text := public.documents_text(p_data, 'title');
  v_job text := public.documents_text(p_data, 'job_tag');
  v_content jsonb := coalesce(p_data -> 'content', '{}'::jsonb);
  v_max int := public.staff_setting_int('documents.resume_max_versions', 3);
  v_count int;
begin
  v_uid := public.documents_lock_self();
  if p_id is null or p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_input' using detail = 'data';
  end if;
  if v_title is null or char_length(v_title) > 50 or public.staff_text_has_html(v_title) then
    raise exception 'invalid_input' using detail = 'title';
  end if;
  if v_job is not null and public.code_label('job', v_job) is null then
    raise exception 'invalid_input' using detail = 'job_tag';
  end if;
  if jsonb_typeof(v_content) <> 'object' or octet_length(v_content::text) > 40000
     or public.staff_text_has_html(v_content::text) then
    raise exception 'invalid_input' using detail = 'content';
  end if;

  select * into v_row from public.resumes where id = p_id for update;
  if found then
    if v_row.graduate_id <> v_uid then
      raise exception 'not_found';
    end if;
    if v_row.title = v_title and v_row.job_tag is not distinct from v_job and v_row.content = v_content then
      return public.resume_json(v_row);
    end if;
    if p_expected_version is not null and p_expected_version <> v_row.version then
      raise exception 'version_conflict' using detail = v_row.version::text;
    end if;
    update public.resumes
       set title = v_title, job_tag = v_job, content = v_content, version = version + 1, updated_at = now()
     where id = p_id
    returning * into v_row;
    return public.resume_json(v_row);
  end if;

  select count(*)::int into v_count from public.resumes where graduate_id = v_uid;
  if v_count >= v_max then
    raise exception 'resume_limit' using detail = v_max::text;
  end if;
  insert into public.resumes (id, graduate_id, title, job_tag, content)
  values (p_id, v_uid, v_title, v_job, v_content)
  returning * into v_row;
  perform public.log_event('resume_created', v_uid, jsonb_build_object('job_tag', v_job));
  return public.resume_json(v_row);
end;
$$;

-- delete_resume(id): 본인 이력서를 지운다. 첨삭 신청·신청서 첨부에는 사본이 남는다. 없으면 deleted = false
create function public.delete_resume(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_n int;
begin
  delete from public.resumes where id = p_id and graduate_id = v_uid;
  get diagnostics v_n = row_count;
  return jsonb_build_object('id', p_id, 'deleted', v_n > 0);
end;
$$;

-- set_resume_file(id, path): 올린 PDF 경로를 붙인다 (null이면 뗀다). 경로는 proofs 버킷 <본인 uid>/resumes/<id>.pdf이고
-- 저장소에 실제로 있어야 한다. 파일 자체는 지우지 않는다(수정·삭제 정책 없음, 탈퇴 때 서버가 지움).
create function public.set_resume_file(p_id uuid, p_path text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_row public.resumes%rowtype;
begin
  if p_path is not null then
    if p_path !~ ('^' || v_uid::text || '/resumes/[A-Za-z0-9-]{1,64}\.pdf$') then
      raise exception 'invalid_input' using detail = 'file_path';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'proofs' and o.name = p_path) then
      raise exception 'invalid_input' using detail = 'file_missing';
    end if;
  end if;
  update public.resumes
     set file_path = p_path,
         updated_at = case when file_path is not distinct from p_path then updated_at else now() end
   where id = p_id and graduate_id = v_uid
  returning * into v_row;
  if not found then
    raise exception 'not_found';
  end if;
  return public.resume_json(v_row);
end;
$$;

-- ═════════════════════════════ 5. 자기소개서 ═════════════════════════════

-- save_essay(id, data): data = {"company", "question_type", "question", "answer"}. 같은 id면 고친다(멱등).
-- 답변은 documents.essay_answer_max_chars(2000)자까지 (invalid_input, detail = answer_too_long)
create function public.save_essay(p_id uuid, p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_row public.essays%rowtype;
  v_company text := public.documents_text(p_data, 'company');
  v_type text := coalesce(public.documents_text(p_data, 'question_type'), 'other');
  v_question text := public.documents_text(p_data, 'question');
  v_answer text := coalesce(p_data ->> 'answer', '');
  v_max int := public.staff_setting_int('documents.essay_answer_max_chars', 2000);
  v_max_count int := public.staff_setting_int('documents.essay_max_count', 30);
  v_count int;
begin
  if p_id is null or p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_input' using detail = 'data';
  end if;
  if v_company is not null and (char_length(v_company) > 100 or public.staff_text_has_html(v_company)) then
    raise exception 'invalid_input' using detail = 'company';
  end if;
  if v_type not in ('motivation', 'growth', 'strength', 'experience', 'aspiration', 'other') then
    raise exception 'invalid_input' using detail = 'question_type';
  end if;
  if v_question is null or char_length(v_question) > 500 or public.staff_text_has_html(v_question) then
    raise exception 'invalid_input' using detail = 'question';
  end if;
  if char_length(v_answer) > v_max then
    raise exception 'invalid_input' using detail = 'answer_too_long';
  end if;
  if public.staff_text_has_html(v_answer) then
    raise exception 'invalid_input' using detail = 'answer';
  end if;

  select * into v_row from public.essays where id = p_id for update;
  if found then
    if v_row.graduate_id <> v_uid then
      raise exception 'not_found';
    end if;
    if v_row.company is not distinct from v_company and v_row.question_type = v_type
       and v_row.question = v_question and v_row.answer = v_answer then
      return to_jsonb(v_row);
    end if;
    update public.essays
       set company = v_company, question_type = v_type, question = v_question, answer = v_answer,
           version = version + 1, updated_at = now()
     where id = p_id
    returning * into v_row;
    return to_jsonb(v_row);
  end if;

  select count(*)::int into v_count from public.essays where graduate_id = v_uid;
  if v_count >= v_max_count then
    raise exception 'essay_limit' using detail = v_max_count::text;
  end if;
  insert into public.essays (id, graduate_id, company, question_type, question, answer)
  values (p_id, v_uid, v_company, v_type, v_question, v_answer)
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create function public.delete_essay(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_n int;
begin
  delete from public.essays where id = p_id and graduate_id = v_uid;
  get diagnostics v_n = row_count;
  return jsonb_build_object('id', p_id, 'deleted', v_n > 0);
end;
$$;

-- ═════════════════════════════ 6. AI 호출 한도 (ai_calls에 미리 한 줄) ═════════════════════════════

-- begin_ai_use(purpose): AI 1차 점검 전에 부른다. 오늘(KST) 같은 용도 호출 수가 한도 미만이면 ai_calls에 한 줄을 먼저 넣고
-- 그 id를 돌려준다(동시에 눌러도 한도를 넘지 않게 졸업생 행을 잠근다). 본문은 받지 않는다.
-- purpose: document_check (documents.ai_check_daily_limit). 반환: {call_id, used, limit, remaining}
create function public.begin_ai_use(p_purpose text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_limit int;
  v_used int;
  v_id uuid;
begin
  if p_purpose is distinct from 'document_check' then
    raise exception 'invalid_input' using detail = 'purpose';
  end if;
  if not public.feature_enabled('documents_ai') then
    raise exception 'feature_disabled';
  end if;
  v_limit := public.staff_setting_int('documents.ai_check_daily_limit', 5);
  select count(*)::int into v_used from public.ai_calls a
   where a.user_id = v_uid and a.purpose = p_purpose and a.created_at >= public.documents_kst_day_start(now());
  if v_used >= v_limit then
    raise exception 'daily_limit' using detail = v_limit::text;
  end if;
  insert into public.ai_calls (user_id, purpose) values (v_uid, p_purpose) returning id into v_id;
  return jsonb_build_object('call_id', v_id, 'used', v_used + 1, 'limit', v_limit, 'remaining', v_limit - v_used - 1);
end;
$$;

-- finish_ai_use(call_id, tokens_in, tokens_out, sent): 호출이 끝나면 토큰 수를 적는다. 실제로 보내지 않았으면(sent = false:
-- 키 없음·개인정보 검출 등) 그 줄을 지워 한도를 돌려준다(모의면접 피드백이면 피드백 횟수도). 오늘 만든 본인 줄만. 반환: {id, kept}
create function public.finish_ai_use(p_call_id uuid, p_tokens_in int, p_tokens_out int, p_sent boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_n int;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_tokens_in is null or p_tokens_out is null or p_tokens_in < 0 or p_tokens_out < 0 then
    raise exception 'invalid_input';
  end if;
  if coalesce(p_sent, true) then
    update public.ai_calls
       set tokens_in = p_tokens_in, tokens_out = p_tokens_out
     where id = p_call_id and user_id = v_uid and purpose in ('document_check', 'mock_interview_feedback')
       and created_at >= now() - interval '1 day';
    get diagnostics v_n = row_count;
    return jsonb_build_object('id', p_call_id, 'kept', v_n > 0);
  end if;
  delete from public.ai_calls
   where id = p_call_id and user_id = v_uid and purpose in ('document_check', 'mock_interview_feedback')
     and created_at >= now() - interval '1 day';
  -- 모의면접 피드백을 보내지 못했으면 다시 받을 수 있게 횟수도 돌려준다
  update public.mock_interviews
     set feedback_attempts = greatest(feedback_attempts - 1, 0), feedback_call_id = null
   where feedback_call_id = p_call_id and graduate_id = v_uid and status = 'submitted';
  return jsonb_build_object('id', p_call_id, 'kept', false);
end;
$$;

-- ═════════════════════════════ 7. 첨삭 신청·회신 ═════════════════════════════

create function public.review_request_json(p_row public.review_requests)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(p_row) || jsonb_build_object(
    'counselor_name', (select u.name from public.users u where u.id = p_row.counselor_id)
  )
$$;

-- 졸업생 화면 한 번에: 한도와 사용량
create function public.documents_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  return jsonb_build_object(
    'resume_count', (select count(*)::int from public.resumes r where r.graduate_id = v_uid),
    'resume_max', public.staff_setting_int('documents.resume_max_versions', 3),
    'essay_answer_max', public.staff_setting_int('documents.essay_answer_max_chars', 2000),
    'ai_enabled', public.feature_enabled('documents_ai'),
    'ai_check_limit', public.staff_setting_int('documents.ai_check_daily_limit', 5),
    'ai_check_used', (select count(*)::int from public.ai_calls a
                       where a.user_id = v_uid and a.purpose = 'document_check'
                         and a.created_at >= public.documents_kst_day_start(now())),
    'review_monthly_limit', public.staff_setting_int('documents.review_monthly_limit', 3),
    'review_month_count', (select count(*)::int from public.review_requests rr
                            where rr.graduate_id = v_uid and rr.created_at >= public.documents_kst_month_start(now())
                              and (rr.status <> 'cancelled' or rr.assigned_at is not null)),
    'review_concurrent_limit', public.staff_setting_int('documents.review_concurrent_limit', 1),
    'review_open_count', (select count(*)::int from public.review_requests rr
                           where rr.graduate_id = v_uid and rr.status in ('pending', 'assigned')),
    'review_due_max_days', public.staff_setting_int('documents.review_due_max_days', 60),
    'review_reply_business_days', public.staff_setting_int('documents.review_reply_business_days', 3)
  );
end;
$$;

-- request_review(id, doc_type, doc_id, due_date, note): 문서를 골라 첨삭을 신청한다. 신청 때 문서 사본을 저장한다.
-- 같은 id로 다시 보내면 처음 신청을 돌려준다(멱등). 동시 신청(documents.review_concurrent_limit)·월 한도
-- (documents.review_monthly_limit, 배정 전 취소는 세지 않음). 마감일은 오늘(KST)부터 documents.review_due_max_days 안.
-- 졸업생에게 담당 상담사가 있으면 그 상담사에게 review_requested 알림.
create function public.request_review(
  p_id uuid, p_doc_type text, p_doc_id uuid, p_due_date date, p_note text default null
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_row public.review_requests%rowtype;
  v_resume public.resumes%rowtype;
  v_essay public.essays%rowtype;
  v_snapshot jsonb;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_open int;
  v_month int;
  v_concurrent int := public.staff_setting_int('documents.review_concurrent_limit', 1);
  v_monthly int := public.staff_setting_int('documents.review_monthly_limit', 3);
  v_counselor uuid;
begin
  if p_id is null then
    raise exception 'invalid_input' using detail = 'id';
  end if;
  select * into v_row from public.review_requests where id = p_id;
  if found then
    if v_row.graduate_id <> v_uid then
      raise exception 'not_found';
    end if;
    return public.review_request_json(v_row);
  end if;

  if p_doc_type is null or p_doc_type not in ('resume', 'essay') then
    raise exception 'invalid_input' using detail = 'doc_type';
  end if;
  if p_due_date is null or p_due_date < v_today
     or p_due_date > v_today + public.staff_setting_int('documents.review_due_max_days', 60) then
    raise exception 'invalid_input' using detail = 'due_date';
  end if;
  if char_length(v_note) > 300 or public.staff_text_has_html(v_note) then
    raise exception 'invalid_input' using detail = 'note';
  end if;

  if p_doc_type = 'resume' then
    select * into v_resume from public.resumes where id = p_doc_id and graduate_id = v_uid;
    if not found then
      raise exception 'not_found';
    end if;
    v_snapshot := jsonb_build_object('kind', 'resume', 'title', v_resume.title, 'job_tag', v_resume.job_tag,
                                     'version', v_resume.version, 'content', v_resume.content,
                                     'file_path', v_resume.file_path);
  else
    select * into v_essay from public.essays where id = p_doc_id and graduate_id = v_uid;
    if not found then
      raise exception 'not_found';
    end if;
    if btrim(v_essay.answer) = '' then
      raise exception 'invalid_input' using detail = 'empty_answer';
    end if;
    v_snapshot := jsonb_build_object('kind', 'essay', 'title', v_essay.question, 'company', v_essay.company,
                                     'question_type', v_essay.question_type, 'question', v_essay.question,
                                     'answer', v_essay.answer, 'version', v_essay.version);
  end if;

  select count(*)::int into v_open from public.review_requests
   where graduate_id = v_uid and status in ('pending', 'assigned');
  if v_open >= v_concurrent then
    raise exception 'review_open_exists' using detail = v_concurrent::text;
  end if;
  select count(*)::int into v_month from public.review_requests
   where graduate_id = v_uid and created_at >= public.documents_kst_month_start(now())
     and (status <> 'cancelled' or assigned_at is not null);
  if v_month >= v_monthly then
    raise exception 'review_monthly_limit' using detail = v_monthly::text;
  end if;

  insert into public.review_requests (id, graduate_id, doc_type, resume_id, essay_id, snapshot, due_date, note)
  values (p_id, v_uid, p_doc_type,
          case when p_doc_type = 'resume' then p_doc_id end,
          case when p_doc_type = 'essay' then p_doc_id end,
          v_snapshot, p_due_date, v_note)
  returning * into v_row;

  select g.counselor_id into v_counselor from public.graduates g where g.user_id = v_uid;
  if v_counselor is not null then
    perform public.enqueue_notification(v_counselor, 'review_requested', v_row.id::text,
      jsonb_build_object('review_id', v_row.id, 'graduate_id', v_uid, 'doc_type', p_doc_type,
                         'title', v_snapshot ->> 'title', 'due_date', p_due_date));
  end if;
  perform public.log_event('review_requested', v_uid, jsonb_build_object('doc_type', p_doc_type));
  return public.review_request_json(v_row);
end;
$$;

-- cancel_review(id): 본인. 대기·배정 상태만 취소한다. 이미 취소했으면 그대로(멱등), 회신 뒤에는 invalid_state
create function public.cancel_review(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_row public.review_requests%rowtype;
begin
  select * into v_row from public.review_requests where id = p_id for update;
  if not found or v_row.graduate_id <> v_uid then
    raise exception 'not_found';
  end if;
  if v_row.status = 'cancelled' then
    return public.review_request_json(v_row);
  end if;
  if v_row.status = 'replied' then
    raise exception 'invalid_state';
  end if;
  update public.review_requests set status = 'cancelled', cancelled_at = now(), updated_at = now()
   where id = p_id returning * into v_row;
  return public.review_request_json(v_row);
end;
$$;

-- 상담사가 이 첨삭 신청을 다룰 수 있는가: 관리자, 맡은 상담사, 그 졸업생의 담당 상담사
create function public.can_handle_review(p_row public.review_requests)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin()
    or (coalesce(p_row.counselor_id = auth.uid(), false) and public.is_counselor())
    or public.is_assigned_counselor(p_row.graduate_id)
$$;

-- review_queue(scope): 첨삭 대기열. 'open'은 대기·배정을 마감일 가까운 순으로, 'replied'는 최근 회신 50건.
-- 상담사는 맡은 것과 담당 졸업생의 신청만, 관리자는 전부 본다.
create function public.review_queue(p_scope text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.is_admin();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  if p_scope is null or p_scope not in ('open', 'replied') then
    raise exception 'invalid_input' using detail = 'scope';
  end if;
  return coalesce((
    select jsonb_agg(x.j order by x.rn)
    from (
      select jsonb_build_object(
               'id', rr.id, 'graduate_id', rr.graduate_id, 'graduate_name', u.name, 'dept', g.dept,
               'doc_type', rr.doc_type, 'title', rr.snapshot ->> 'title', 'status', rr.status,
               'counselor_id', rr.counselor_id, 'counselor_name', cu.name, 'due_date', rr.due_date,
               'created_at', rr.created_at, 'replied_at', rr.replied_at,
               'is_mine', coalesce(rr.counselor_id = v_uid, false),
               'can_claim', rr.status = 'pending' and public.is_assigned_counselor(rr.graduate_id)
             ) as j,
             row_number() over (
               order by
                 case when p_scope = 'open' then rr.due_date end asc,
                 case when p_scope = 'open' then rr.created_at end asc,
                 case when p_scope = 'replied' then rr.replied_at end desc
             ) as rn
        from public.review_requests rr
        join public.graduates g on g.user_id = rr.graduate_id
        left join public.users u on u.id = rr.graduate_id
        left join public.users cu on cu.id = rr.counselor_id
       where (v_admin or rr.counselor_id = v_uid or public.is_assigned_counselor(rr.graduate_id))
         and ((p_scope = 'open' and rr.status in ('pending', 'assigned'))
              or (p_scope = 'replied' and rr.status = 'replied'))
    ) x
    where x.rn <= case when p_scope = 'replied' then 50 else 500 end
  ), '[]'::jsonb);
end;
$$;

-- review_detail(id): 첨삭 화면. 사본·회신·졸업생 이름·학과. can_reply: 맡은 상담사이거나(배정) 담당 상담사(대기)
create function public.review_detail(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.review_requests%rowtype;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  select * into v_row from public.review_requests where id = p_id;
  if not found or not public.can_handle_review(v_row) then
    raise exception 'not_found';
  end if;
  return public.review_request_json(v_row) || jsonb_build_object(
    'graduate_name', (select u.name from public.users u where u.id = v_row.graduate_id),
    'dept', (select g.dept from public.graduates g where g.user_id = v_row.graduate_id),
    'can_reply', v_row.status in ('pending', 'assigned') and (
      coalesce(v_row.counselor_id = v_uid, false) or (v_row.status = 'pending' and public.is_assigned_counselor(v_row.graduate_id))),
    'can_claim', v_row.status = 'pending' and public.is_assigned_counselor(v_row.graduate_id),
    'is_admin', public.is_admin()
  );
end;
$$;

-- claim_review(id): 담당 상담사가 대기 중인 신청을 맡는다. 이미 자기 것이면 그대로(멱등)
create function public.claim_review(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.review_requests%rowtype;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_counselor() then
    raise exception 'forbidden';
  end if;
  select * into v_row from public.review_requests where id = p_id for update;
  if not found or not public.can_handle_review(v_row) then
    raise exception 'not_found';
  end if;
  if coalesce(v_row.counselor_id = v_uid, false) and v_row.status in ('assigned', 'replied') then
    return public.review_request_json(v_row);
  end if;
  if v_row.status <> 'pending' or not public.is_assigned_counselor(v_row.graduate_id) then
    raise exception 'invalid_state';
  end if;
  update public.review_requests
     set status = 'assigned', counselor_id = v_uid, assigned_at = now(), updated_at = now()
   where id = p_id returning * into v_row;
  perform public.log_audit('review_assigned', v_row.id::text, jsonb_build_object('counselor_id', v_uid, 'by', 'claim'));
  return public.review_request_json(v_row);
end;
$$;

-- assign_review(id, counselor_id): 관리자가 맡길 상담사를 정한다. null이면 배정을 푼다(대기로). 같은 값이면 그대로(멱등)
-- 맡긴 상담사에게 review_assigned 알림(임의)
create function public.assign_review(p_id uuid, p_counselor_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.review_requests%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_row from public.review_requests where id = p_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_row.status not in ('pending', 'assigned') then
    raise exception 'invalid_state';
  end if;
  if v_row.counselor_id is not distinct from p_counselor_id then
    return public.review_request_json(v_row);
  end if;
  if p_counselor_id is not null and not exists (
    select 1 from public.users u where u.id = p_counselor_id and u.role = 'counselor' and u.is_active
  ) then
    raise exception 'invalid_input' using detail = 'counselor';
  end if;
  update public.review_requests
     set counselor_id = p_counselor_id,
         status = case when p_counselor_id is null then 'pending' else 'assigned' end,
         assigned_at = case when p_counselor_id is null then null else now() end,
         updated_at = now()
   where id = p_id returning * into v_row;
  if p_counselor_id is not null then
    perform public.enqueue_notification(p_counselor_id, 'review_assigned', v_row.id::text || ':' || p_counselor_id::text,
      jsonb_build_object('review_id', v_row.id, 'graduate_id', v_row.graduate_id, 'doc_type', v_row.doc_type,
                         'title', v_row.snapshot ->> 'title', 'due_date', v_row.due_date));
  end if;
  perform public.log_audit('review_assigned', v_row.id::text, jsonb_build_object('counselor_id', p_counselor_id, 'by', 'admin'));
  return public.review_request_json(v_row);
end;
$$;

-- reply_review(id, reply): 문단별 코멘트와 총평을 저장하고 졸업생에게 review_replied 알림.
-- reply = {"summary": 1~2000자, "comments": [{"paragraph": 0~199, "comment": 1~1000자}] 최대 50개}
-- 대기 상태면 담당 상담사가 회신하면서 맡는다. 이미 회신했으면 그대로 돌려준다(멱등).
create function public.reply_review(p_id uuid, p_reply jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.review_requests%rowtype;
  v_uid uuid := auth.uid();
  v_summary text := public.documents_text(p_reply, 'summary');
  v_comments jsonb := coalesce(p_reply -> 'comments', '[]'::jsonb);
  v_clean jsonb;
  v_item jsonb;
  v_par int;
  v_text text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_counselor() then
    raise exception 'forbidden';
  end if;
  select * into v_row from public.review_requests where id = p_id for update;
  if not found or not public.can_handle_review(v_row) then
    raise exception 'not_found';
  end if;
  if v_row.status = 'replied' then
    return public.review_request_json(v_row);
  end if;
  if v_row.status = 'cancelled' then
    raise exception 'invalid_state';
  end if;
  if not (coalesce(v_row.counselor_id = v_uid, false) or (v_row.status = 'pending' and public.is_assigned_counselor(v_row.graduate_id))) then
    raise exception 'forbidden';
  end if;

  if v_summary is null or char_length(v_summary) > 2000 or public.staff_text_has_html(v_summary) then
    raise exception 'invalid_input' using detail = 'summary';
  end if;
  if jsonb_typeof(v_comments) <> 'array' or jsonb_array_length(v_comments) > 50 then
    raise exception 'invalid_input' using detail = 'comments';
  end if;
  v_clean := '[]'::jsonb;
  for v_item in select value from jsonb_array_elements(v_comments) loop
    if jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item -> 'paragraph') <> 'number' then
      raise exception 'invalid_input' using detail = 'comments';
    end if;
    v_par := (v_item ->> 'paragraph')::numeric::int;
    v_text := public.documents_text(v_item, 'comment');
    if v_par < 0 or v_par > 199 then
      raise exception 'invalid_input' using detail = 'comments';
    end if;
    if v_text is null then
      continue;
    end if;
    if char_length(v_text) > 1000 or public.staff_text_has_html(v_text) then
      raise exception 'invalid_input' using detail = 'comments';
    end if;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object('paragraph', v_par, 'comment', v_text));
  end loop;

  update public.review_requests
     set reply = jsonb_build_object('summary', v_summary, 'comments', v_clean),
         status = 'replied', counselor_id = coalesce(counselor_id, v_uid),
         assigned_at = coalesce(assigned_at, now()), replied_at = now(), updated_at = now()
   where id = p_id returning * into v_row;

  perform public.enqueue_notification(v_row.graduate_id, 'review_replied', v_row.id::text,
    jsonb_build_object('review_id', v_row.id, 'doc_type', v_row.doc_type, 'title', v_row.snapshot ->> 'title'));
  perform public.log_event('review_replied', v_row.graduate_id,
    jsonb_build_object('doc_type', v_row.doc_type, 'comment_count', jsonb_array_length(v_clean)));
  return public.review_request_json(v_row);
end;
$$;

-- 예약 작업 review_deadline_check (매일, 시각은 PR 표). 대기(미배정) 중인데 마감일이 오늘(KST)부터
-- documents.review_unassigned_alert_days(2)일 안으로 들어온 신청을 관리자 전원에게 한 번 알린다. 반환: 알린 신청 수
create function public.review_deadline_check(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_days int := public.staff_setting_int('documents.review_unassigned_alert_days', 2);
  v_today date := (p_now at time zone 'Asia/Seoul')::date;
  r record;
  n int := 0;
begin
  for r in
    select rr.id, rr.due_date, rr.doc_type, rr.snapshot ->> 'title' as title, g.dept
      from public.review_requests rr
      join public.graduates g on g.user_id = rr.graduate_id
     where rr.status = 'pending' and rr.counselor_id is null
       and rr.due_date - v_days <= v_today
       and rr.unassigned_alerted_at is null
     order by rr.due_date
     for update of rr
  loop
    perform public.notify_admins('review_unassigned', 'review_unassigned:' || r.id::text,
      jsonb_build_object('review_id', r.id, 'due_date', r.due_date, 'doc_type', r.doc_type, 'title', r.title,
                         'dept', r.dept, 'alert_days', v_days));
    update public.review_requests set unassigned_alerted_at = p_now where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ═════════════════════════════ 8. 신청서 첨부 (서류형 프로그램) ═════════════════════════════

-- set_program_resume_required(program_id, required): 관리자가 서류형 프로그램을 표시한다 (멱등)
create function public.set_program_resume_required(p_program_id uuid, p_required boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prev boolean;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_required is null then
    raise exception 'invalid_input';
  end if;
  select resume_required into v_prev from public.programs where id = p_program_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_prev <> p_required then
    update public.programs set resume_required = p_required, updated_at = now() where id = p_program_id;
    perform public.log_audit('program_resume_required', p_program_id::text, jsonb_build_object('required', p_required));
  end if;
  return jsonb_build_object('id', p_program_id, 'resume_required', p_required);
end;
$$;

-- attach_resume(program_id, resume_id): 신청서에 붙일 이력서 버전을 고른다(null이면 뗀다). 신청 마감 전까지만(closed).
-- 같은 값이면 그대로(멱등). 이미 신청했으면 사본도 지금 내용으로 바꾼다.
create function public.attach_resume(p_program_id uuid, p_resume_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_prog public.programs%rowtype;
  v_resume public.resumes%rowtype;
begin
  select * into v_prog from public.programs where id = p_program_id;
  if not found then
    raise exception 'not_found';
  end if;
  if v_prog.apply_closes_at <= now() or v_prog.status = 'cancelled' then
    raise exception 'closed';
  end if;
  if p_resume_id is null then
    delete from public.application_resumes where graduate_id = v_uid and program_id = p_program_id;
    return jsonb_build_object('program_id', p_program_id, 'resume_id', null);
  end if;
  select * into v_resume from public.resumes where id = p_resume_id and graduate_id = v_uid;
  if not found then
    raise exception 'not_found';
  end if;
  insert into public.application_resumes (graduate_id, program_id, resume_id, snapshot)
  values (v_uid, p_program_id, p_resume_id,
          jsonb_build_object('title', v_resume.title, 'job_tag', v_resume.job_tag, 'version', v_resume.version,
                             'content', v_resume.content, 'file_path', v_resume.file_path))
  on conflict (graduate_id, program_id) do update
     set resume_id = excluded.resume_id, snapshot = excluded.snapshot, attached_at = now()
   where public.application_resumes.resume_id is distinct from excluded.resume_id
      or public.application_resumes.snapshot is distinct from excluded.snapshot;
  return jsonb_build_object('program_id', p_program_id, 'resume_id', p_resume_id);
end;
$$;

-- 신청(새로 넣거나 취소 뒤 다시 신청) 때: 서류형이면 첨부 필수(resume_required), 첨부가 있으면 사본을 지금 내용으로 맞춘다.
create function public.applications_require_resume()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_required boolean;
  v_att public.application_resumes%rowtype;
  v_resume public.resumes%rowtype;
  v_has boolean;
begin
  if tg_op = 'UPDATE' and old.status is not distinct from new.status then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status <> 'cancelled' then
    return new;
  end if;
  if new.status not in ('submitted', 'selected', 'confirmed', 'waitlisted') then
    return new;
  end if;
  select p.resume_required into v_required from public.programs p where p.id = new.program_id;
  select * into v_att from public.application_resumes a
   where a.graduate_id = new.graduate_id and a.program_id = new.program_id for update;
  v_has := found and v_att.resume_id is not null;
  if v_has then
    select * into v_resume from public.resumes r where r.id = v_att.resume_id;
    if found then
      update public.application_resumes
         set snapshot = jsonb_build_object('title', v_resume.title, 'job_tag', v_resume.job_tag, 'version', v_resume.version,
                                           'content', v_resume.content, 'file_path', v_resume.file_path),
             attached_at = now()
       where graduate_id = new.graduate_id and program_id = new.program_id;
    end if;
    return new;
  end if;
  if coalesce(v_required, false) then
    raise exception 'resume_required';
  end if;
  return new;
end;
$$;

create trigger applications_require_resume
  before insert or update of status on public.applications
  for each row execute function public.applications_require_resume();

-- ═════════════════════════════ 9. 질문 은행 ═════════════════════════════

-- upsert_interview_question(id, category, text, active, sort): 관리자. 같은 id면 고친다(멱등). 끄면 새 면접에 나오지 않는다.
create function public.upsert_interview_question(
  p_id uuid, p_category text, p_text text, p_active boolean default true, p_sort int default 0
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.interview_questions%rowtype;
  v_text text := nullif(btrim(coalesce(p_text, '')), '');
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_id is null then
    raise exception 'invalid_input' using detail = 'id';
  end if;
  if p_category is null or (p_category <> 'common' and public.code_label('job', p_category) is null) then
    raise exception 'invalid_input' using detail = 'category';
  end if;
  if v_text is null or char_length(v_text) < 5 or char_length(v_text) > 300 or public.staff_text_has_html(v_text) then
    raise exception 'invalid_input' using detail = 'text';
  end if;
  insert into public.interview_questions (id, category, text, active, sort, updated_by)
  values (p_id, p_category, v_text, coalesce(p_active, true), coalesce(p_sort, 0), auth.uid())
  on conflict (id) do update
     set category = excluded.category, text = excluded.text, active = excluded.active, sort = excluded.sort,
         updated_by = excluded.updated_by, updated_at = now()
   where (public.interview_questions.category, public.interview_questions.text, public.interview_questions.active,
          public.interview_questions.sort)
         is distinct from (excluded.category, excluded.text, excluded.active, excluded.sort)
  returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.interview_questions where id = p_id;
  else
    perform public.log_audit('interview_question_saved', v_row.id::text,
                             jsonb_build_object('category', v_row.category, 'active', v_row.active));
  end if;
  return to_jsonb(v_row);
end;
$$;

-- ═════════════════════════════ 10. AI 텍스트 모의면접 ═════════════════════════════

-- start_mock_interview(id, job_tag, company_type): 질문 은행에서 공통 질문과 직무 질문을 무작위로 뽑아 면접을 연다.
-- 하루(KST) interview.ai_daily_limit(3)회. 같은 id로 다시 보내면 처음 면접을 돌려준다(멱등).
-- 직무 질문이 모자라면 공통 질문으로 채운다. 질문이 하나도 없으면 no_questions.
create function public.start_mock_interview(p_id uuid, p_job_tag text, p_company_type text default 'any')
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_row public.mock_interviews%rowtype;
  v_job text := nullif(btrim(coalesce(p_job_tag, '')), '');
  v_type text := coalesce(nullif(btrim(coalesce(p_company_type, '')), ''), 'any');
  v_limit int := public.staff_setting_int('interview.ai_daily_limit', 3);
  v_total int := public.staff_setting_int('interview.question_count', 5);
  v_job_n int := public.staff_setting_int('interview.job_question_count', 2);
  v_used int;
  v_job_q jsonb;
  v_common_q jsonb;
begin
  if p_id is null then
    raise exception 'invalid_input' using detail = 'id';
  end if;
  select * into v_row from public.mock_interviews where id = p_id;
  if found then
    if v_row.graduate_id <> v_uid then
      raise exception 'not_found';
    end if;
    return to_jsonb(v_row);
  end if;
  if v_job is not null and public.code_label('job', v_job) is null then
    raise exception 'invalid_input' using detail = 'job_tag';
  end if;
  if v_type not in ('large', 'mid_small', 'public', 'startup', 'foreign', 'any') then
    raise exception 'invalid_input' using detail = 'company_type';
  end if;
  select count(*)::int into v_used from public.mock_interviews m
   where m.graduate_id = v_uid and m.created_at >= public.documents_kst_day_start(now());
  if v_used >= v_limit then
    raise exception 'daily_limit' using detail = v_limit::text;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'text', q.text, 'category', q.category)), '[]'::jsonb)
    into v_job_q
    from (select q.id, q.text, q.category from public.interview_questions q
           where v_job is not null and q.active and q.category = v_job
           order by random() limit greatest(least(v_job_n, v_total), 0)) q;
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'text', q.text, 'category', q.category)), '[]'::jsonb)
    into v_common_q
    from (select q.id, q.text, q.category from public.interview_questions q
           where q.active and q.category = 'common'
           order by random() limit greatest(v_total - jsonb_array_length(v_job_q), 0)) q;
  if jsonb_array_length(v_job_q) + jsonb_array_length(v_common_q) = 0 then
    raise exception 'no_questions';
  end if;

  insert into public.mock_interviews (id, graduate_id, job_tag, company_type, questions)
  values (p_id, v_uid, v_job, v_type, v_common_q || v_job_q)
  returning * into v_row;
  perform public.log_event('mock_interview_started', v_uid, jsonb_build_object('job_tag', v_job, 'company_type', v_type));
  return to_jsonb(v_row);
end;
$$;

-- save_mock_interview_answers(id, answers, submit): 답변 배열(질문 수와 같은 길이, 하나당 interview.answer_max_chars자)을 저장한다.
-- submit = true면 제출(피드백 대기). 피드백이 나온 뒤에는 고칠 수 없다(invalid_state). 같은 값이면 그대로(멱등).
create function public.save_mock_interview_answers(p_id uuid, p_answers jsonb, p_submit boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_row public.mock_interviews%rowtype;
  v_max int := public.staff_setting_int('interview.answer_max_chars', 1500);
  v_item jsonb;
  v_clean jsonb := '[]'::jsonb;
begin
  select * into v_row from public.mock_interviews where id = p_id for update;
  if not found or v_row.graduate_id <> v_uid then
    raise exception 'not_found';
  end if;
  if v_row.status = 'feedback_ready' then
    raise exception 'invalid_state';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array'
     or jsonb_array_length(p_answers) <> jsonb_array_length(v_row.questions) then
    raise exception 'invalid_input' using detail = 'answers';
  end if;
  for v_item in select value from jsonb_array_elements(p_answers) loop
    if jsonb_typeof(v_item) not in ('string', 'null') then
      raise exception 'invalid_input' using detail = 'answers';
    end if;
    if char_length(coalesce(v_item #>> '{}', '')) > v_max then
      raise exception 'invalid_input' using detail = 'answer_too_long';
    end if;
    if public.staff_text_has_html(v_item #>> '{}') then
      raise exception 'invalid_input' using detail = 'answers';
    end if;
    v_clean := v_clean || jsonb_build_array(coalesce(v_item #>> '{}', ''));
  end loop;
  if coalesce(p_submit, false) and not exists (
    select 1 from jsonb_array_elements_text(v_clean) a where btrim(a) <> ''
  ) then
    raise exception 'invalid_input' using detail = 'empty_answers';
  end if;
  update public.mock_interviews
     set answers = v_clean,
         status = case when coalesce(p_submit, false) then 'submitted' else status end,
         submitted_at = case when coalesce(p_submit, false) then coalesce(submitted_at, now()) else submitted_at end,
         updated_at = now()
   where id = p_id returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

-- begin_interview_feedback(id): 제출한 면접의 AI 피드백 호출을 시작한다. interview.feedback_attempts(2)번까지.
-- ai_calls에 한 줄(purpose mock_interview_feedback)을 넣고 그 id를 면접 행에 적는다. 반환: {call_id, attempts, max_attempts}
create function public.begin_interview_feedback(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_row public.mock_interviews%rowtype;
  v_max int := public.staff_setting_int('interview.feedback_attempts', 2);
  v_call uuid;
begin
  select * into v_row from public.mock_interviews where id = p_id for update;
  if not found or v_row.graduate_id <> v_uid then
    raise exception 'not_found';
  end if;
  if v_row.status = 'in_progress' then
    raise exception 'not_submitted';
  end if;
  if v_row.status = 'feedback_ready' then
    raise exception 'invalid_state';
  end if;
  if not public.feature_enabled('documents_ai') then
    raise exception 'feature_disabled';
  end if;
  if v_row.feedback_attempts >= v_max then
    raise exception 'feedback_attempts' using detail = v_max::text;
  end if;
  insert into public.ai_calls (user_id, purpose) values (v_uid, 'mock_interview_feedback') returning id into v_call;
  update public.mock_interviews
     set feedback_call_id = v_call, feedback_attempts = feedback_attempts + 1, updated_at = now()
   where id = p_id;
  return jsonb_build_object('call_id', v_call, 'attempts', v_row.feedback_attempts + 1, 'max_attempts', v_max);
end;
$$;

-- save_mock_interview_feedback(id, call_id, feedback): 서버가 검증한 AI 피드백을 저장한다.
-- feedback = {"items": [{"question": 번호, "structure": 글, "fixes": [최대 3개]}...], "model": 모델 이름}
-- call_id는 begin_interview_feedback이 준 값이어야 한다. 이미 저장했으면 그대로(멱등).
create function public.save_mock_interview_feedback(p_id uuid, p_call_id uuid, p_feedback jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_row public.mock_interviews%rowtype;
  v_item jsonb;
begin
  select * into v_row from public.mock_interviews where id = p_id for update;
  if not found or v_row.graduate_id <> v_uid then
    raise exception 'not_found';
  end if;
  if v_row.status = 'feedback_ready' then
    return to_jsonb(v_row);
  end if;
  if v_row.status <> 'submitted' or v_row.feedback_call_id is null or v_row.feedback_call_id <> p_call_id then
    raise exception 'invalid_state';
  end if;
  if p_feedback is null or jsonb_typeof(p_feedback) <> 'object' or jsonb_typeof(p_feedback -> 'items') <> 'array'
     or jsonb_array_length(p_feedback -> 'items') > jsonb_array_length(v_row.questions)
     or octet_length(p_feedback::text) > 30000 then
    raise exception 'invalid_input' using detail = 'feedback';
  end if;
  for v_item in select value from jsonb_array_elements(p_feedback -> 'items') loop
    if jsonb_typeof(v_item) <> 'object'
       or (v_item ? 'fixes' and (jsonb_typeof(v_item -> 'fixes') <> 'array' or jsonb_array_length(v_item -> 'fixes') > 3)) then
      raise exception 'invalid_input' using detail = 'feedback';
    end if;
  end loop;
  update public.mock_interviews
     set feedback = p_feedback, status = 'feedback_ready', feedback_at = now(), feedback_call_id = null, updated_at = now()
   where id = p_id returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

-- share_mock_interview(id, shared): 본인이 담당 상담사에게 보여 줄지 정한다 (멱등)
create function public.share_mock_interview(p_id uuid, p_shared boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_row public.mock_interviews%rowtype;
begin
  if p_shared is null then
    raise exception 'invalid_input';
  end if;
  update public.mock_interviews
     set shared_with_counselor = p_shared,
         shared_at = case when p_shared then coalesce(shared_at, now()) else null end,
         updated_at = case when shared_with_counselor = p_shared then updated_at else now() end
   where id = p_id and graduate_id = v_uid
  returning * into v_row;
  if not found then
    raise exception 'not_found';
  end if;
  return to_jsonb(v_row);
end;
$$;

-- interview_overview(): 졸업생 모의면접 화면. 오늘 AI 면접 수·한도, 이번 달 상담사 모의면접 수·한도, 라이프사이클 상태,
-- 상담사 모의면접 기록(평가표 포함, 최근 10건)
create function public.interview_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  return jsonb_build_object(
    'today_count', (select count(*)::int from public.mock_interviews m
                     where m.graduate_id = v_uid and m.created_at >= public.documents_kst_day_start(now())),
    'daily_limit', public.staff_setting_int('interview.ai_daily_limit', 3),
    'answer_max_chars', public.staff_setting_int('interview.answer_max_chars', 1500),
    'feedback_attempts', public.staff_setting_int('interview.feedback_attempts', 2),
    'ai_enabled', public.feature_enabled('documents_ai'),
    'counselor_month_count', (select count(*)::int from public.counseling_sessions s
                               where s.graduate_id = v_uid and s.kind = 'mock_interview'
                                 and s.status in ('booked', 'completed', 'no_show')
                                 and date_trunc('month', s.scheduled_at at time zone 'Asia/Seoul')
                                     = date_trunc('month', now() at time zone 'Asia/Seoul')),
    'counselor_monthly_limit', public.staff_setting_int('interview.counselor_monthly_limit', 2),
    'status', (select g.status from public.graduates g where g.user_id = v_uid),
    'counselor_sessions', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'scheduled_at', s.scheduled_at, 'status', s.status,
                                          'eval', s.interview_eval) order by s.scheduled_at desc)
        from (select * from public.counseling_sessions s
               where s.graduate_id = v_uid and s.kind = 'mock_interview'
               order by s.scheduled_at desc nulls last limit 10) s
    ), '[]'::jsonb)
  );
end;
$$;

-- shared_mock_interviews(): 담당 상담사가 보는, 담당 졸업생이 공유한 AI 모의면접 (최근 50건)
create function public.shared_mock_interviews()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_counselor() then
    raise exception 'forbidden';
  end if;
  return coalesce((
    select jsonb_agg(x.j order by x.at desc)
      from (
        select jsonb_build_object(
                 'id', m.id, 'graduate_id', m.graduate_id, 'graduate_name', u.name, 'job_tag', m.job_tag,
                 'company_type', m.company_type, 'questions', m.questions, 'answers', m.answers,
                 'status', m.status, 'feedback', m.feedback, 'shared_at', m.shared_at, 'created_at', m.created_at
               ) as j, coalesce(m.shared_at, m.created_at) as at
          from public.mock_interviews m
          left join public.users u on u.id = m.graduate_id
         where m.shared_with_counselor and public.is_assigned_counselor(m.graduate_id)
         order by coalesce(m.shared_at, m.created_at) desc
         limit 50
      ) x
  ), '[]'::jsonb);
end;
$$;

-- ═════════════════════════════ 11. 상담사 모의면접 (상담 예약 "모의면접" 유형) ═════════════════════════════

-- 모의면접 유형 예약은 한 달(KST, 예약 시각 기준)에 interview.counselor_monthly_limit(2)회까지.
-- 취소·늦은 취소는 세지 않는다(임의). 넘으면 invalid_state, detail = mock_interview_limit
create function public.counseling_mock_interview_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int := public.staff_setting_int('interview.counselor_monthly_limit', 2);
  v_month date;
  v_count int;
begin
  if new.kind is distinct from 'mock_interview' or new.status <> 'booked' or new.scheduled_at is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.kind is not distinct from new.kind and old.status = new.status
     and old.scheduled_at is not distinct from new.scheduled_at then
    return new;
  end if;
  v_month := date_trunc('month', (new.scheduled_at at time zone 'Asia/Seoul'))::date;
  perform 1 from public.graduates g where g.user_id = new.graduate_id for update;
  select count(*)::int into v_count from public.counseling_sessions s
   where s.graduate_id = new.graduate_id and s.kind = 'mock_interview'
     and s.status in ('booked', 'completed', 'no_show')
     and s.id <> new.id
     and date_trunc('month', (s.scheduled_at at time zone 'Asia/Seoul'))::date = v_month;
  if v_count >= v_limit then
    raise exception 'invalid_state' using detail = 'mock_interview_limit';
  end if;
  return new;
end;
$$;

create trigger counseling_mock_interview_limit
  before insert or update of kind, status, scheduled_at on public.counseling_sessions
  for each row execute function public.counseling_mock_interview_limit();

-- save_mock_interview_eval(session_id, attitude, content, delivery, comment): 담당 상담사가 모의면접 평가표를
-- 상담 기록(counseling_sessions.interview_eval)에 저장한다. 각 1~5점, 코멘트 1000자. 모의면접 유형만(invalid_state).
create function public.save_mock_interview_eval(
  p_session_id uuid, p_attitude int, p_content int, p_delivery int, p_comment text
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_s public.counseling_sessions%rowtype;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_eval jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_counselor() then
    raise exception 'forbidden';
  end if;
  select * into v_s from public.counseling_sessions where id = p_session_id for update;
  if not found or not (public.is_assigned_counselor(v_s.graduate_id) or coalesce(v_s.counselor_id = auth.uid(), false)) then
    raise exception 'not_found';
  end if;
  if v_s.kind is distinct from 'mock_interview' then
    raise exception 'invalid_state';
  end if;
  if p_attitude is null or p_content is null or p_delivery is null
     or p_attitude not between 1 and 5 or p_content not between 1 and 5 or p_delivery not between 1 and 5 then
    raise exception 'invalid_input' using detail = 'score';
  end if;
  if char_length(v_comment) > 1000 or public.staff_text_has_html(v_comment) then
    raise exception 'invalid_input' using detail = 'comment';
  end if;
  if v_s.interview_eval is not null
     and (v_s.interview_eval ->> 'attitude')::int = p_attitude and (v_s.interview_eval ->> 'content')::int = p_content
     and (v_s.interview_eval ->> 'delivery')::int = p_delivery
     and (v_s.interview_eval ->> 'comment') is not distinct from v_comment then
    return jsonb_build_object('session_id', v_s.id, 'interview_eval', v_s.interview_eval);
  end if;
  v_eval := jsonb_build_object('attitude', p_attitude, 'content', p_content, 'delivery', p_delivery,
                               'comment', v_comment, 'saved_at', now(), 'saved_by', auth.uid());
  update public.counseling_sessions set interview_eval = v_eval, updated_at = now() where id = p_session_id;
  return jsonb_build_object('session_id', v_s.id, 'interview_eval', v_eval);
end;
$$;

-- ═════════════════════════════ 12. 이력서 PDF 저장소 읽기 정책 ═════════════════════════════
-- 경로: proofs 버킷 <졸업생 uid>/resumes/<id>.pdf (올리기는 기존 proofs_insert_own, 본인 읽기는 proofs_select_own).
-- 상담사·관리자: 담당 상담사, 그 파일이 든 첨삭 신청을 맡은 상담사·관리자, 그 파일을 붙인 신청서의 운영 상담사·관리자.
create function public.resume_file_readable_by_staff(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select public.is_staff() and (
       public.is_assigned_counselor(x.o)
       or exists (
         select 1 from public.review_requests rr
          where rr.graduate_id = x.o
            and rr.snapshot ->> 'file_path' = p_name
            and (public.is_admin() or coalesce(rr.counselor_id = auth.uid(), false))
       )
       or exists (
         select 1 from public.application_resumes ar
          where ar.graduate_id = x.o
            and ar.snapshot ->> 'file_path' = p_name
            and (public.is_admin() or public.is_program_operator(ar.program_id))
       ))
     from (select case
                    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/resumes/[A-Za-z0-9-]{1,64}\.pdf$'
                      then split_part(p_name, '/', 1)::uuid
                  end as o) x
     where x.o is not null),
    false)
$$;

create policy proofs_select_resume_staff on storage.objects
  for select to authenticated
  using (bucket_id = 'proofs' and public.resume_file_readable_by_staff(name));

-- ═════════════════════════════ 13. 질문 은행 시드 (공통 30, 직무별 10) ═════════════════════════════
-- 일반적인 면접 질문 수준의 문장이다. 특정 기업·기관의 기출 문제가 아니다. 관리자가 화면에서 고치고 끌 수 있다.

insert into public.interview_questions (category, sort, text)
select v.category, v.sort, v.text
from (values
  ('common', 1, '1분 동안 자기소개를 해 주세요.'),
  ('common', 2, '이 회사(기관)에 지원한 동기는 무엇인가요?'),
  ('common', 3, '이 직무를 고른 이유는 무엇인가요?'),
  ('common', 4, '본인의 장점과 단점을 한 가지씩 말해 주세요.'),
  ('common', 5, '학교생활 중 가장 열심히 했던 일은 무엇인가요?'),
  ('common', 6, '팀으로 일하다 갈등이 생겼을 때 어떻게 풀었나요?'),
  ('common', 7, '실패했던 경험과 그 경험에서 배운 점을 말해 주세요.'),
  ('common', 8, '다른 지원자와 비교했을 때 본인만의 강점은 무엇인가요?'),
  ('common', 9, '입사 후 5년 뒤 어떤 모습이 되고 싶나요?'),
  ('common', 10, '스트레스를 받을 때 어떻게 관리하나요?'),
  ('common', 11, '최근에 새로 배운 것은 무엇이고, 어떻게 배웠나요?'),
  ('common', 12, '여러 사람을 이끌었던 경험이 있다면 말해 주세요.'),
  ('common', 13, '마감이 촉박한 일을 끝까지 해낸 경험을 말해 주세요.'),
  ('common', 14, '본인 의견이 받아들여지지 않았을 때 어떻게 했나요?'),
  ('common', 15, '상사의 지시가 본인 생각과 다르면 어떻게 하겠습니까?'),
  ('common', 16, '동료가 맡은 일을 제때 하지 않으면 어떻게 하겠습니까?'),
  ('common', 17, '이 회사(기관)에 대해 알고 있는 것을 말해 주세요.'),
  ('common', 18, '일자리를 고를 때 가장 중요하게 보는 것은 무엇인가요?'),
  ('common', 19, '주변 사람들은 본인을 어떤 사람이라고 말하나요?'),
  ('common', 20, '졸업 후 지금까지 어떤 준비를 해 왔나요?'),
  ('common', 21, '원하지 않던 업무를 맡게 되면 어떻게 하겠습니까?'),
  ('common', 22, '책임감을 보여 준 경험을 말해 주세요.'),
  ('common', 23, '새로운 환경에 빠르게 적응했던 경험을 말해 주세요.'),
  ('common', 24, '본인이 생각하는 좋은 동료는 어떤 사람인가요?'),
  ('common', 25, '최근 관심 있게 본 사회 이슈와 그 이유를 말해 주세요.'),
  ('common', 26, '지원한 직무에 꼭 필요한 역량은 무엇이라고 생각하나요?'),
  ('common', 27, '그 역량을 기르려고 어떤 노력을 했나요?'),
  ('common', 28, '실수를 했을 때 어떻게 대처했는지 사례를 들어 말해 주세요.'),
  ('common', 29, '우리가 왜 당신과 함께 일해야 할까요?'),
  ('common', 30, '마지막으로 하고 싶은 말이 있나요?'),

  ('office', 1, '사무 업무에서 정확성을 지키기 위해 어떤 습관을 가지고 있나요?'),
  ('office', 2, '여러 업무가 동시에 몰리면 우선순위를 어떻게 정하나요?'),
  ('office', 3, '엑셀 같은 사무 도구로 업무를 줄여 본 경험이 있나요?'),
  ('office', 4, '예산이나 비용을 관리해 본 경험을 말해 주세요.'),
  ('office', 5, '다른 부서와 일정을 맞춰야 할 때 어떻게 조율하나요?'),
  ('office', 6, '서류나 자료를 체계적으로 정리했던 경험을 말해 주세요.'),
  ('office', 7, '규정과 현장 상황이 맞지 않을 때 어떻게 하겠습니까?'),
  ('office', 8, '반복되는 업무를 개선했던 경험이 있나요?'),
  ('office', 9, '경영지원 직무에서 가장 중요한 태도는 무엇이라고 생각하나요?'),
  ('office', 10, '민감한 정보를 다룰 때 무엇을 조심해야 할까요?'),

  ('planning', 1, '직접 기획해서 실행까지 해 본 일을 말해 주세요.'),
  ('planning', 2, '기획안을 쓸 때 가장 먼저 확인하는 것은 무엇인가요?'),
  ('planning', 3, '자료와 숫자를 근거로 의견을 설득했던 경험이 있나요?'),
  ('planning', 4, '계획대로 되지 않았을 때 어떻게 다시 조정했나요?'),
  ('planning', 5, '이해관계가 다른 사람들의 의견을 어떻게 모았나요?'),
  ('planning', 6, '최근 눈여겨본 서비스나 사업 아이디어를 하나 소개해 주세요.'),
  ('planning', 7, '성과를 어떤 기준으로 측정하겠습니까?'),
  ('planning', 8, '시장이나 사용자 조사를 해 본 경험을 말해 주세요.'),
  ('planning', 9, '한정된 예산과 시간 안에서 무엇을 먼저 하겠습니까?'),
  ('planning', 10, '기획자에게 필요한 역량을 하나만 꼽는다면 무엇인가요?'),

  ('marketing', 1, '최근 인상 깊었던 광고나 캠페인과 그 이유를 말해 주세요.'),
  ('marketing', 2, '목표 고객을 어떻게 정하고 분석하겠습니까?'),
  ('marketing', 3, 'SNS 채널을 운영하거나 콘텐츠를 만들어 본 경험이 있나요?'),
  ('marketing', 4, '마케팅 성과를 어떤 지표로 판단하겠습니까?'),
  ('marketing', 5, '적은 예산으로 홍보해야 한다면 어떻게 하겠습니까?'),
  ('marketing', 6, '고객의 반응을 보고 계획을 바꿔 본 경험이 있나요?'),
  ('marketing', 7, '우리 제품(서비스)을 한 문장으로 소개해 보세요.'),
  ('marketing', 8, '경쟁 제품과 차별점을 어떻게 찾겠습니까?'),
  ('marketing', 9, '데이터를 보고 결론을 낸 경험을 말해 주세요.'),
  ('marketing', 10, '마케터로서 가장 키우고 싶은 역량은 무엇인가요?'),

  ('sales', 1, '처음 만나는 고객과 신뢰를 쌓는 본인만의 방법은 무엇인가요?'),
  ('sales', 2, '거절을 당했을 때 어떻게 다시 시도했나요?'),
  ('sales', 3, '목표 실적을 맞추기 위해 노력했던 경험을 말해 주세요.'),
  ('sales', 4, '고객이 무리한 요구를 하면 어떻게 대응하겠습니까?'),
  ('sales', 5, '이 자리에서 제게 볼펜 하나를 판매해 보세요.'),
  ('sales', 6, '고객의 불만을 해결했던 경험이 있나요?'),
  ('sales', 7, '영업 직무에서 가장 중요한 역량은 무엇이라고 생각하나요?'),
  ('sales', 8, '기존 고객을 오래 유지하려면 무엇이 필요할까요?'),
  ('sales', 9, '외근과 이동이 많은 근무에 대해 어떻게 생각하나요?'),
  ('sales', 10, '시장 정보를 어떻게 모으고 활용하겠습니까?'),

  ('it', 1, '가장 자신 있는 프로그래밍 언어와 그 이유를 말해 주세요.'),
  ('it', 2, '진행했던 프로젝트에서 맡은 역할과 기술적인 어려움을 말해 주세요.'),
  ('it', 3, '버그를 찾고 고쳤던 과정을 하나 설명해 주세요.'),
  ('it', 4, '협업할 때 코드 리뷰나 버전 관리를 어떻게 했나요?'),
  ('it', 5, '새로운 기술을 공부할 때 어떤 방식으로 익히나요?'),
  ('it', 6, '성능 문제를 개선해 본 경험이 있나요?'),
  ('it', 7, '데이터베이스를 설계할 때 무엇을 먼저 고려하나요?'),
  ('it', 8, '보안을 지키기 위해 개발 중에 신경 쓰는 점은 무엇인가요?'),
  ('it', 9, '기술을 잘 모르는 사람에게 설명해야 했던 경험을 말해 주세요.'),
  ('it', 10, '앞으로 어떤 개발자가 되고 싶나요?'),

  ('design', 1, '포트폴리오에서 가장 자신 있는 작업을 소개해 주세요.'),
  ('design', 2, '디자인 방향을 정할 때 무엇을 근거로 삼나요?'),
  ('design', 3, '피드백을 받아 디자인을 크게 바꿔 본 경험이 있나요?'),
  ('design', 4, '사용자 입장에서 불편한 점을 찾아 개선해 본 경험을 말해 주세요.'),
  ('design', 5, '개발자나 기획자와 의견이 다를 때 어떻게 조율하나요?'),
  ('design', 6, '자주 쓰는 디자인 도구와 작업 방식을 말해 주세요.'),
  ('design', 7, '최근 좋은 디자인이라고 느낀 사례와 이유를 말해 주세요.'),
  ('design', 8, '마감이 짧을 때 디자인 품질을 어떻게 지키나요?'),
  ('design', 9, '브랜드의 일관성을 지키기 위해 무엇을 하겠습니까?'),
  ('design', 10, '디자이너로서 앞으로 키우고 싶은 분야는 무엇인가요?'),

  ('production', 1, '생산 현장에서 안전을 지키기 위해 가장 중요한 것은 무엇인가요?'),
  ('production', 2, '품질 문제가 생겼을 때 원인을 어떻게 찾겠습니까?'),
  ('production', 3, '교대 근무나 현장 근무에 대해 어떻게 생각하나요?'),
  ('production', 4, '공정을 개선하거나 낭비를 줄여 본 경험이 있나요?'),
  ('production', 5, '설비나 장비를 다뤄 본 경험을 말해 주세요.'),
  ('production', 6, '현장 작업자와 원활하게 소통하려면 어떻게 해야 할까요?'),
  ('production', 7, '정해진 작업 기준을 지키는 것이 왜 중요할까요?'),
  ('production', 8, '생산 목표와 품질 사이에서 어떻게 균형을 잡겠습니까?'),
  ('production', 9, '관련 자격증이나 실습 경험을 소개해 주세요.'),
  ('production', 10, '생산·제조 직무에서 이루고 싶은 목표는 무엇인가요?'),

  ('research', 1, '진행했던 연구나 실험 주제를 간단히 소개해 주세요.'),
  ('research', 2, '실험 결과가 예상과 달랐을 때 어떻게 했나요?'),
  ('research', 3, '연구 데이터를 정리하고 해석하는 본인만의 방법은 무엇인가요?'),
  ('research', 4, '논문이나 자료를 찾고 읽는 방식을 말해 주세요.'),
  ('research', 5, '연구를 다른 사람과 함께 진행했던 경험을 말해 주세요.'),
  ('research', 6, '연구 윤리에서 가장 중요하다고 생각하는 것은 무엇인가요?'),
  ('research', 7, '연구 결과를 실제 제품이나 서비스로 연결하려면 무엇이 필요할까요?'),
  ('research', 8, '장기간 성과가 나지 않는 과제를 어떻게 이어 가겠습니까?'),
  ('research', 9, '본인의 전공 지식을 이 직무에 어떻게 쓰겠습니까?'),
  ('research', 10, '앞으로 연구하고 싶은 분야는 무엇인가요?'),

  ('education', 1, '가르치거나 설명해 본 경험을 말해 주세요.'),
  ('education', 2, '학습자의 수준이 서로 다를 때 어떻게 진행하겠습니까?'),
  ('education', 3, '수업이나 교육 프로그램을 직접 준비해 본 경험이 있나요?'),
  ('education', 4, '참여하지 않는 학습자가 있다면 어떻게 하겠습니까?'),
  ('education', 5, '교육 효과를 어떻게 확인하겠습니까?'),
  ('education', 6, '학부모나 보호자와 소통할 때 조심할 점은 무엇인가요?'),
  ('education', 7, '본인이 생각하는 좋은 교육자는 어떤 사람인가요?'),
  ('education', 8, '온라인 교육 도구를 써 본 경험이 있나요?'),
  ('education', 9, '갈등이 생긴 학습자들 사이를 어떻게 중재하겠습니까?'),
  ('education', 10, '교육 분야에서 이루고 싶은 목표는 무엇인가요?'),

  ('healthcare', 1, '보건·의료 분야를 택한 이유는 무엇인가요?'),
  ('healthcare', 2, '환자나 이용자를 대할 때 가장 중요하게 생각하는 점은 무엇인가요?'),
  ('healthcare', 3, '실습 중 기억에 남는 경험을 말해 주세요.'),
  ('healthcare', 4, '긴박한 상황에서 침착하게 대처했던 경험이 있나요?'),
  ('healthcare', 5, '여러 직종이 함께 일할 때 소통을 어떻게 하겠습니까?'),
  ('healthcare', 6, '개인정보와 비밀 유지를 위해 무엇을 지켜야 할까요?'),
  ('healthcare', 7, '교대 근무와 체력 관리에 대해 어떻게 생각하나요?'),
  ('healthcare', 8, '감염 관리에서 가장 기본이 되는 것은 무엇인가요?'),
  ('healthcare', 9, '불만을 가진 보호자를 어떻게 응대하겠습니까?'),
  ('healthcare', 10, '이 분야에서 더 공부하고 싶은 것은 무엇인가요?'),

  ('media', 1, '최근 인상 깊게 본 콘텐츠와 그 이유를 말해 주세요.'),
  ('media', 2, '직접 기획하거나 제작해 본 콘텐츠를 소개해 주세요.'),
  ('media', 3, '콘텐츠의 반응을 어떻게 분석하겠습니까?'),
  ('media', 4, '마감에 쫓길 때 품질을 어떻게 지키나요?'),
  ('media', 5, '저작권이나 초상권을 지키기 위해 확인하는 것은 무엇인가요?'),
  ('media', 6, '여러 사람이 함께 만드는 작업에서 맡았던 역할을 말해 주세요.'),
  ('media', 7, '같은 주제를 새롭게 보여 주려면 어떻게 하겠습니까?'),
  ('media', 8, '자주 쓰는 편집·제작 도구를 말해 주세요.'),
  ('media', 9, '사실 확인이 필요한 정보를 어떻게 검증하겠습니까?'),
  ('media', 10, '미디어·문화 분야에서 만들고 싶은 것은 무엇인가요?'),

  ('public_service', 1, '공공 분야에서 일하고 싶은 이유는 무엇인가요?'),
  ('public_service', 2, '공직자에게 가장 필요한 덕목은 무엇이라고 생각하나요?'),
  ('public_service', 3, '민원인이 규정에 맞지 않는 요구를 하면 어떻게 하겠습니까?'),
  ('public_service', 4, '봉사나 지역 활동을 했던 경험을 말해 주세요.'),
  ('public_service', 5, '도움이 필요한 사람을 위해 제도를 안내해 본 경험이 있나요?'),
  ('public_service', 6, '공정함과 효율이 부딪칠 때 어떻게 판단하겠습니까?'),
  ('public_service', 7, '최근 관심 있게 본 정책과 그 이유를 말해 주세요.'),
  ('public_service', 8, '여러 기관이 함께 일할 때 무엇이 중요할까요?'),
  ('public_service', 9, '반복되는 민원 업무에서 친절을 어떻게 유지하겠습니까?'),
  ('public_service', 10, '공공·복지 분야에서 이루고 싶은 목표는 무엇인가요?')
) as v(category, sort, text);

-- ═════════════════════════════ 14. 실행 권한 ═════════════════════════════
-- 새 함수는 기본으로 PUBLIC에 열리므로 모두 거둔 뒤 필요한 것만 준다. anon에게는 열지 않는다.
revoke execute on function
  public.documents_kst_day_start(timestamptz),
  public.documents_kst_month_start(timestamptz),
  public.documents_lock_self(),
  public.documents_text(jsonb, text),
  public.resume_json(public.resumes),
  public.save_resume(uuid, jsonb, int),
  public.delete_resume(uuid),
  public.set_resume_file(uuid, text),
  public.save_essay(uuid, jsonb),
  public.delete_essay(uuid),
  public.begin_ai_use(text),
  public.finish_ai_use(uuid, int, int, boolean),
  public.review_request_json(public.review_requests),
  public.documents_overview(),
  public.request_review(uuid, text, uuid, date, text),
  public.cancel_review(uuid),
  public.can_handle_review(public.review_requests),
  public.review_queue(text),
  public.review_detail(uuid),
  public.claim_review(uuid),
  public.assign_review(uuid, uuid),
  public.reply_review(uuid, jsonb),
  public.review_deadline_check(timestamptz),
  public.set_program_resume_required(uuid, boolean),
  public.attach_resume(uuid, uuid),
  public.applications_require_resume(),
  public.upsert_interview_question(uuid, text, text, boolean, int),
  public.start_mock_interview(uuid, text, text),
  public.save_mock_interview_answers(uuid, jsonb, boolean),
  public.begin_interview_feedback(uuid),
  public.save_mock_interview_feedback(uuid, uuid, jsonb),
  public.share_mock_interview(uuid, boolean),
  public.interview_overview(),
  public.shared_mock_interviews(),
  public.counseling_mock_interview_limit(),
  public.save_mock_interview_eval(uuid, int, int, int, text),
  public.resume_file_readable_by_staff(text)
from public, anon, authenticated;

-- 화면이 부르는 함수 (안에서 본인·역할을 다시 확인)
grant execute on function
  public.save_resume(uuid, jsonb, int),
  public.delete_resume(uuid),
  public.set_resume_file(uuid, text),
  public.save_essay(uuid, jsonb),
  public.delete_essay(uuid),
  public.begin_ai_use(text),
  public.finish_ai_use(uuid, int, int, boolean),
  public.documents_overview(),
  public.request_review(uuid, text, uuid, date, text),
  public.cancel_review(uuid),
  public.review_queue(text),
  public.review_detail(uuid),
  public.claim_review(uuid),
  public.assign_review(uuid, uuid),
  public.reply_review(uuid, jsonb),
  public.set_program_resume_required(uuid, boolean),
  public.attach_resume(uuid, uuid),
  public.upsert_interview_question(uuid, text, text, boolean, int),
  public.start_mock_interview(uuid, text, text),
  public.save_mock_interview_answers(uuid, jsonb, boolean),
  public.begin_interview_feedback(uuid),
  public.save_mock_interview_feedback(uuid, uuid, jsonb),
  public.share_mock_interview(uuid, boolean),
  public.interview_overview(),
  public.shared_mock_interviews(),
  public.save_mock_interview_eval(uuid, int, int, int, text),
  public.resume_file_readable_by_staff(text)
to authenticated;

-- 서버(service_role)·예약 작업
grant execute on function
  public.review_deadline_check(timestamptz)
to service_role;
