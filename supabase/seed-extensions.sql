-- 확장 기능 데모 데이터: 동문 멘토링, 스터디 그룹, 기업 포털, 프로그램 설문
--
-- seed.sql 다음에 적용한다(supabase/config.jsonc db.seed.sql_paths). 5분 데모의 숫자와 순서를 바꾸지 않도록 따로 두었다.
-- 기능 스위치는 켜지 않는다. 보여 줄 때 관리자 화면(/staff/system?tab=flags)에서 mentoring, study_groups, partners를 켠다.
--
-- 원칙은 seed.sql과 같다: 모두 가상 값(@example.test, 가상 회사), random() 없음, 시각은 seed를 돌린 시각 기준.
-- 내용과 숫자는 모두 임의 값이다. 외부 지원사업(policies)은 실제 제도라 넣지 않는다(docs/demo.md).
--
-- 고정 id
--   기업 담당자 21000000-0000-4000-8000-000000000001 (partner1@example.test)
--   기업        70000000-…-01, 공고 71000000-…-01(지원자 검토 중)·02(관리자 검토 대기), 게시된 프로그램 30000000-…-013
--   멘토        졸업생 #123(로그인 계정, 승인)~#128, #129는 재직 확인 대기
--   스터디      72000000-…-01~03

do $$
begin
  if not exists (select 1 from public.graduates where user_id = '10000000-0000-4000-8000-000000000001') then
    raise exception 'seed-extensions.sql은 seed.sql 다음에 적용한다.';
  end if;
  if exists (select 1 from public.partners) or exists (select 1 from public.mentors) or exists (select 1 from public.study_groups) then
    raise exception 'seed-extensions.sql은 확장 기능 데이터가 없는 DB에만 적용한다.';
  end if;
end;
$$;

create temp table ext_now as
select now() as t, (now() at time zone 'Asia/Seoul')::date as d;

-- 졸업생 번호 → id
create function pg_temp.gid(i int) returns uuid language sql immutable as $$
  select ('10000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid
$$;

-- ═════════════ 1. 로그인 계정 (기업 담당자, 멘토) ═════════════
-- seed.sql 4장과 같은 방식: 비밀번호 없이 만들고 scripts/seed-demo-users.mjs가 넣는다. 멘토(#123) 계정은 seed.sql이 만들었다.

do $$
declare
  v_t timestamptz := (select t from ext_now);
  v_id constant uuid := '21000000-0000-4000-8000-000000000001';
  v_email constant text := 'partner1@example.test';
  v_name constant text := '문가람';
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'auth' and table_name = 'users' and column_name = 'instance_id'
  ) then
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email, '', v_t,
      jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'role', 'partner'),
      jsonb_build_object('name', v_name), v_t, v_t, '', '', '', ''
    ) on conflict (id) do nothing;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'auth' and table_name = 'identities' and column_name = 'provider_id'
    ) then
      insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
      select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
             'email', v_t, v_t
      from auth.users u
      where u.id in (v_id, pg_temp.gid(123))
      on conflict do nothing;
    end if;
  else
    -- tests/db/supabase-shim.sql (PGlite)
    insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, created_at)
    values (v_id, v_email, jsonb_build_object('role', 'partner'), jsonb_build_object('name', v_name), v_t)
    on conflict (id) do nothing;
  end if;
end;
$$;

-- 가입 트리거는 partner 역할을 받지 않는다. 앱의 초대(set_partner_user)와 같이 계정을 만든 뒤에 바꾼다
update public.users set role = 'partner' where id = '21000000-0000-4000-8000-000000000001';

-- ═════════════ 2. 기업 포털 ═════════════

insert into public.partners (id, name, agreement_starts_on, agreement_ends_on, note, created_by, created_at)
select '70000000-0000-4000-8000-000000000001', '가람전자', d - 120, d + 245, '가상 협약 기업',
       '20000000-0000-4000-8000-000000000001', t - interval '120 days'
from ext_now;

insert into public.partner_users (user_id, partner_id, invited_by, invited_at, last_login_at)
select '21000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000001', t - interval '100 days', t - interval '1 day'
from ext_now;

-- 게시된 공고의 프로그램 (P13). 신청이 끝나 기업이 지원자를 볼 수 있다
insert into public.programs (
  id, type, title, org_name, job_tags, selection_type, capacity, apply_opens_at, apply_closes_at,
  starts_at, ends_at, description, location, region, employment_type, status, created_by, created_at, updated_at
)
select '30000000-0000-4000-8000-000000000013', 'internship', '품질 관리 인턴', '가람전자', array['production', 'office'],
       'referral', 3, date_trunc('hour', t - interval '16 days'), date_trunc('hour', t - interval '4 days'),
       date_trunc('hour', t + interval '30 days'), date_trunc('hour', t + interval '120 days'),
       '생산 라인의 품질 검사와 기록 정리를 돕는 3개월 인턴.', '대구 (가상 주소)', 'daegu_gyeongbuk', 'intern', 'active',
       '20000000-0000-4000-8000-000000000001', t - interval '25 days', t - interval '25 days'
from ext_now;

insert into public.program_operators (program_id, counselor_id, created_at)
select '30000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000013', t - interval '25 days'
from ext_now;

insert into public.partner_postings (
  id, partner_id, status, job_title, headcount, employment_type, starts_on, ends_on, location, region,
  qualifications, description, job_tags, deadline, selection_method, reviewed_by, reviewed_at, program_id,
  submitted_by, submitted_at, created_at
)
select '71000000-0000-4000-8000-000000000001'::uuid, '70000000-0000-4000-8000-000000000001'::uuid, 'approved', '품질 관리 인턴', 3, 'intern',
       d + 30, d + 120, '대구 (가상 주소)', 'daegu_gyeongbuk', '전공 무관. 문서 정리를 꼼꼼히 하는 분.',
       '생산 라인의 품질 검사와 기록 정리를 돕는 3개월 인턴.', array['production', 'office'],
       date_trunc('hour', t - interval '4 days'), 'documents_interview',
       '20000000-0000-4000-8000-000000000001'::uuid, t - interval '25 days', '30000000-0000-4000-8000-000000000013'::uuid,
       '21000000-0000-4000-8000-000000000001'::uuid, t - interval '27 days', t - interval '27 days'
from ext_now
union all
select '71000000-0000-4000-8000-000000000002'::uuid, '70000000-0000-4000-8000-000000000001'::uuid, 'pending', '생산 관리 사원', 2, 'full_time',
       d + 60, null, '경북 (가상 주소)', 'daegu_gyeongbuk', '생산 관리나 물류에 관심 있는 분.',
       '생산 일정과 자재를 관리하는 정규직.', array['production'],
       date_trunc('hour', t + interval '25 days'), 'documents_interview', null, null, null,
       '21000000-0000-4000-8000-000000000001'::uuid, t - interval '1 day', t - interval '1 day'
from ext_now;

-- 지원자 8명: 활동 중 졸업생(#9~#106) 가운데 P6에 신청하지 않은 사람 (P6 선발 순위를 바꾸지 않는다)
create temp table ext_applicant as
select row_number() over (order by md5('partner:' || g.user_id))::int as rn, g.user_id, u.name, u.email, g.dept, g.grad_date
from public.graduates g
join public.users u on u.id = g.user_id
where g.user_id between pg_temp.gid(9) and pg_temp.gid(106)
  and g.status = 'active'
  and not exists (
    select 1 from public.applications a
    where a.graduate_id = g.user_id and a.program_id = '30000000-0000-4000-8000-000000000006'
  )
order by 1
limit 8;

do $$
begin
  if (select count(*) from ext_applicant) <> 8 then
    raise exception 'seed-extensions 계획 오류: 기업 포털 지원자 8명을 고르지 못했다';
  end if;
end;
$$;

insert into public.resumes (id, graduate_id, title, job_tag, content, created_at, updated_at)
select md5('ext-resume:' || a.rn)::uuid, a.user_id, '품질·사무 지원용', 'production',
       jsonb_build_object(
         'basic', jsonb_build_object('name', a.name, 'email', a.email, 'phone', '', 'address', ''),
         'summary', '맡은 일을 기록으로 남기고 끝까지 확인하는 사람입니다.',
         'education', jsonb_build_array(jsonb_build_object(
           'school', '가상대학교', 'major', a.dept, 'degree', '학사',
           'period', (extract(year from a.grad_date)::int - 4) || '.03 ~ ' || to_char(a.grad_date, 'YYYY.MM'), 'status', '졸업')),
         'experiences', jsonb_build_array(jsonb_build_object(
           'org', '학과 실습실', 'role', '근로 학생', 'period', '6개월', 'description', '실습 장비 점검표를 만들고 매주 기록을 정리했습니다.')),
         'certificates', '[]'::jsonb, 'languages', '[]'::jsonb),
       n.t - interval '20 days', n.t - interval '15 days'
from ext_applicant a cross join ext_now n;

-- 1 최종 합격, 2 최종 불합격, 나머지 6명은 진행 중
insert into public.applications (id, program_id, graduate_id, status, applied_at, decided_at, confirmed_at)
select md5('ext-application:' || a.rn)::uuid, '30000000-0000-4000-8000-000000000013', a.user_id,
       case a.rn when 1 then 'confirmed' when 2 then 'rejected' else 'submitted' end,
       n.t - interval '15 days' + make_interval(hours => a.rn * 20),
       case when a.rn <= 2 then n.t - interval '1 day' end,
       case when a.rn = 1 then n.t - interval '1 day' end
from ext_applicant a cross join ext_now n;

insert into public.application_events (id, application_id, from_status, to_status, actor_id, reason, created_at)
select md5('ext-application-event:' || a.rn || ':0')::uuid, md5('ext-application:' || a.rn)::uuid, null, 'submitted', a.user_id, null,
       n.t - interval '15 days' + make_interval(hours => a.rn * 20)
from ext_applicant a cross join ext_now n
union all
select md5('ext-application-event:' || a.rn || ':1')::uuid, md5('ext-application:' || a.rn)::uuid, 'submitted',
       case a.rn when 1 then 'confirmed' else 'rejected' end, '21000000-0000-4000-8000-000000000001', 'partner_result',
       n.t - interval '1 day'
from ext_applicant a cross join ext_now n
where a.rn <= 2;

insert into public.partner_consents (program_id, graduate_id, consented_at)
select '30000000-0000-4000-8000-000000000013', a.user_id, n.t - interval '15 days' + make_interval(hours => a.rn * 20)
from ext_applicant a cross join ext_now n;

-- 면접 시간: 지난 하루 2칸(면접 끝), 앞으로 3칸
insert into public.partner_interview_slots (id, posting_id, starts_at, ends_at, place, capacity, created_by, created_at)
select md5('ext-slot:' || v.k)::uuid, '71000000-0000-4000-8000-000000000001', s.at, s.at + interval '30 minutes', '본사 2층 회의실 (가상)', 1,
       '21000000-0000-4000-8000-000000000001', n.t - interval '3 days 12 hours'
from ext_now n
cross join (values (1, -2, 10), (2, -2, 11), (3, 3, 10), (4, 3, 11), (5, 4, 14)) v (k, day, hour)
cross join lateral (select (n.d + v.day + make_interval(hours => v.hour)) at time zone 'Asia/Seoul' as at) s;

-- 1·2 면접 보고 결과까지, 3 면접 시간 확정, 4 시간 선택 요청 중, 5 서류 통과, 6 서류 불통과, 7·8 아직 안 봄
insert into public.partner_reviews (
  application_id, posting_id, doc_result, doc_reviewed_at, doc_reviewed_by, interview_requested_at, interview_slot_id,
  interview_confirmed_at, final_result, reject_reason, result_at, result_by
)
select md5('ext-application:' || a.rn)::uuid, '71000000-0000-4000-8000-000000000001',
       case when a.rn = 6 then 'fail' else 'pass' end, n.t - interval '3 days 10 hours', '21000000-0000-4000-8000-000000000001',
       case when a.rn <= 4 then n.t - interval '3 days 8 hours' end,
       case when a.rn <= 3 then md5('ext-slot:' || a.rn)::uuid end,
       case when a.rn <= 3 then n.t - interval '3 days' end,
       case a.rn when 1 then 'pass' when 2 then 'fail' end,
       case a.rn when 2 then 'experience' end,
       case when a.rn <= 2 then n.t - interval '1 day' end,
       case when a.rn <= 2 then '21000000-0000-4000-8000-000000000001'::uuid end
from ext_applicant a cross join ext_now n
where a.rn <= 6;

-- ═════════════ 3. 동문 멘토링 ═════════════
-- 멘토는 취업이 확인된 졸업생 #123~#129. 회사 이름은 seed.sql의 취업 기록에서 가져온다.

insert into public.mentors (
  user_id, status, source, job, industry, years, dept, region, topics, monthly_limit, company_name, company_public,
  intro, rules_agreed_at, submitted_at, reviewed_by, reviewed_at, created_at
)
select g.user_id, case when v.i = 129 then 'pending' else 'approved' end, 'employment', v.job, v.industry, v.years, g.dept,
       v.region, v.topics, v.monthly_limit, e.company, v.i % 2 = 1, v.intro,
       n.t - interval '40 days', n.t - interval '40 days',
       case when v.i <> 129 then g.counselor_id end, case when v.i <> 129 then n.t - interval '38 days' end,
       n.t - interval '40 days'
from ext_now n
cross join (values
  (123, 'office', 'manufacturing', 2, 'daegu_gyeongbuk', array['job_intro', 'documents', 'interview'], 4, '총무와 구매 일을 해요. 첫 지원서를 같이 봐 드릴게요.'),
  (124, 'marketing', 'service', 3, 'capital', array['job_intro', 'documents'], 2, '작은 브랜드의 온라인 홍보를 맡고 있어요.'),
  (125, 'it', 'it', 1, 'capital', array['job_intro', 'interview'], 2, '비전공으로 웹 개발을 시작했어요.'),
  (126, 'design', 'media', 4, 'other', array['documents', 'job_change'], 2, '포트폴리오 순서를 정하는 법을 이야기해요.'),
  (127, 'public_service', 'public', 2, 'daegu_gyeongbuk', array['job_intro', 'interview'], 3, '공공기관 필기와 면접을 준비한 경험을 나눠요.'),
  (128, 'production', 'manufacturing', 5, 'daegu_gyeongbuk', array['job_intro', 'job_change'], 2, '현장과 사무실을 오가며 생산 일정을 짜요.'),
  (129, 'education', 'education', 1, 'daegu_gyeongbuk', array['job_intro'], 2, '교육 프로그램을 기획해요.')
) v (i, job, industry, years, region, topics, monthly_limit, intro)
join public.graduates g on g.user_id = pg_temp.gid(v.i)
join public.employments e on e.graduate_id = g.user_id and e.verified_at is not null and e.end_date is null;

do $$
begin
  if (select count(*) from public.mentors) <> 7 then
    raise exception 'seed-extensions 계획 오류: 취업 확인된 멘토 7명을 찾지 못했다';
  end if;
end;
$$;

-- 신청 5건: 1 대화 마침(후기 있음), 2 시간 확정, 3 시간 3개 제시, 4·5 응답 대기
create temp table ext_mentoring as
select * from (values
  (1, 123, 2, 'documents', 'completed', interval '20 days', null::interval,
   array['지원서에 어떤 경험을 먼저 쓰면 좋을까요?', '총무 일은 하루가 어떻게 흘러가나요?', '자격증이 꼭 필요한가요?']),
  (2, 123, 3, 'interview', 'accepted', interval '3 days', interval '2 days',
   array['면접에서 가장 많이 받은 질문은 무엇인가요?', '자기소개는 얼마나 길게 하나요?', '떨릴 때 어떻게 하세요?']),
  (3, 127, 1, 'job_intro', 'accepted', interval '2 days', null,
   array['공공기관 사무직은 어떤 일을 하나요?', '필기 준비는 얼마나 걸렸나요?', '체험형 인턴이 도움이 됐나요?']),
  (4, 123, 1, 'documents', 'pending', interval '1 day', null,
   array['졸업 뒤 쉰 기간을 어떻게 설명하면 좋을까요?', '사무직 지원서에서 눈여겨보는 곳은 어디인가요?', '경험이 적을 때 무엇을 쓰면 좋을까요?']),
  (5, 125, 9, 'job_intro', 'pending', interval '5 hours', null,
   array['비전공자는 무엇부터 공부하면 좋을까요?', '첫 프로젝트는 어떻게 골랐나요?', '하루 공부 시간은 어느 정도였나요?'])
) v (k, mentor, mentee, topic, status, ago, scheduled_in, questions);

insert into public.mentor_requests (
  id, mentor_id, mentee_id, topic, questions, status, expires_at, responded_at, closed_at, created_at
)
select md5('ext-mentor-request:' || m.k)::uuid, pg_temp.gid(m.mentor), pg_temp.gid(m.mentee), m.topic, m.questions, m.status,
       n.t - m.ago + interval '7 days',
       case when m.status <> 'pending' then n.t - m.ago + interval '8 hours' end,
       case when m.status = 'completed' then n.t - interval '14 days' end,
       n.t - m.ago
from ext_mentoring m cross join ext_now n;

insert into public.mentor_sessions (
  request_id, proposed_slots, proposed_at, scheduled_at, video_url,
  mentee_ratings, mentee_comment, mentee_reviewed_at, mentor_ratings, mentor_comment, mentor_reviewed_at, created_at
)
select md5('ext-mentor-request:' || m.k)::uuid,
       array[s.at, s.at + interval '1 day', s.at + interval '2 days'], n.t - m.ago + interval '9 hours',
       case when m.k <> 3 then s.at end,
       case when m.k <> 3 then 'https://meet.example.test/itda-demo-' || m.k end,
       case when m.k = 1 then array[5, 4, 5]::smallint[] end,
       case when m.k = 1 then '지원서 순서를 바꿔 보니 훨씬 정리됐어요.' end,
       case when m.k = 1 then n.t - interval '14 days' end,
       case when m.k = 1 then array[5, 5, 4]::smallint[] end,
       case when m.k = 1 then '질문을 미리 준비해 와서 이야기하기 좋았어요.' end,
       case when m.k = 1 then n.t - interval '14 days' end,
       n.t - m.ago + interval '8 hours'
from ext_mentoring m
cross join ext_now n
cross join lateral (
  select ((n.d + case m.k when 1 then -15 when 2 then 2 else 3 end) + interval '19 hours') at time zone 'Asia/Seoul' as at
) s
where m.status <> 'pending';

-- ═════════════ 4. 스터디 그룹 ═════════════

insert into public.study_groups (
  id, name, kind, visibility, capacity, job_tag, region, description, messenger_url, owner_id, status, last_active_at, created_at
)
select ('72000000-0000-4000-8000-' || lpad(v.k::text, 12, '0'))::uuid, v.name, v.kind, v.visibility, v.capacity, v.job_tag, v.region,
       v.description, 'https://chat.example.test/study-' || v.k, pg_temp.gid(v.owner), 'active', n.t - interval '1 day', n.t - interval '30 days'
from ext_now n
cross join (values
  (1, '사무직 지원서 같이 쓰기', 'job_study', 'public', 6, 'office', 'daegu_gyeongbuk', '매주 지원서 한 편을 쓰고 서로 읽어 봐요.', 2),
  (2, '화요일 저녁 면접 연습', 'interview_study', 'private', 5, null, 'online', '질문 세 개를 골라 돌아가며 답해요.', 10),
  (3, '컴퓨터 자격증 한 달 계획', 'cert_study', 'public', 4, 'it', 'online', '정한 만큼만 공부하고 한 줄로 남겨요.', 12)
) v (k, name, kind, visibility, capacity, job_tag, region, description, owner);

create temp table ext_member as
select * from (values
  (1, 2, 'owner', 'active', '이른아침'), (1, 1, 'member', 'active', '하늘색'), (1, 3, 'member', 'active', '연필'), (1, 9, 'member', 'active', '느린걸음'),
  (2, 10, 'owner', 'active', '화요일'), (2, 11, 'member', 'active', '물한잔'), (2, 13, 'member', 'pending', '새참'),
  (3, 12, 'owner', 'active', '한칸씩'), (3, 14, 'member', 'active', '메모장'), (3, 15, 'member', 'active', '초록불')
) v (k, i, role, status, nickname);

insert into public.study_members (group_id, graduate_id, role, status, nickname, show_dept, requested_at, joined_at)
select ('72000000-0000-4000-8000-' || lpad(m.k::text, 12, '0'))::uuid, pg_temp.gid(m.i), m.role, m.status, m.nickname, m.i % 2 = 0,
       n.t - interval '28 days', case when m.status = 'active' then n.t - interval '28 days' end
from ext_member m cross join ext_now n;

-- 지난 3주 출석 (한 사람은 한 주를 쉬었다)
insert into public.study_attendance (group_id, graduate_id, week_start, progress, created_at)
select ('72000000-0000-4000-8000-' || lpad(m.k::text, 12, '0'))::uuid, pg_temp.gid(m.i), w.week,
       (array['지원서 초안을 한 편 썼어요.', '예상 질문 세 개를 정리했어요.', '계획한 만큼 공부했어요.', '이번 주는 가볍게 했어요.'])[1 + (m.i + w.ago) % 4],
       (w.week + interval '2 days 20 hours') at time zone 'Asia/Seoul'
from ext_member m
cross join ext_now n
cross join lateral (
  select g.ago, public.community_week_start(n.t) - 7 * g.ago as week from generate_series(1, 3) g (ago)
) w
where m.status = 'active' and not (m.i = 9 and w.ago = 2);

-- ═════════════ 5. 프로그램 설문 (끝난 회차 P4·P10) ═════════════
-- 수료한 사람 다섯에 넷꼴로 답했다. 한 줄 의견은 셋에 하나꼴로 공개에 동의했다.

insert into public.program_surveys (
  id, application_id, graduate_id, program_id, score, choices, comment, public_consent, opens_at, closes_at, submitted_at, created_at
)
select md5('ext-survey:' || x.id)::uuid, x.id, x.graduate_id, x.program_id,
       case when x.answered then (array[5, 4, 4, 5, 3, 4])[1 + x.rn % 6] end,
       case when x.answered and x.program_id = '30000000-0000-4000-8000-000000000004' then array['documents', 'confidence']
            when x.answered then array['job_understanding', 'network'] else '{}'::text[] end,
       case when x.answered and x.rn % 3 = 0 then
         (array['바로 고쳐 볼 수 있어서 좋았어요.', '같은 준비를 하는 사람을 만나 힘이 됐어요.', '시간이 조금 더 길었으면 해요.'])[1 + (x.rn / 3) % 3] end,
       x.answered and x.rn % 3 = 0,
       x.ends_at, x.ends_at + interval '30 days',
       case when x.answered then least(x.ends_at + make_interval(hours => x.rn * 3), n.t) end,
       x.ends_at
from ext_now n
cross join (
  select a.id, a.graduate_id, a.program_id, p.ends_at, r.rn, r.rn % 5 <> 0 as answered
  from public.applications a
  join public.programs p on p.id = a.program_id
  cross join lateral (
    select count(*)::int as rn from public.applications b
    where b.program_id = a.program_id and b.status = 'completed' and (b.applied_at, b.id) <= (a.applied_at, a.id)
  ) r
  where a.status = 'completed'
    and a.program_id in ('30000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000010')
) x
on conflict (application_id) do update
  set score = excluded.score, choices = excluded.choices, comment = excluded.comment, public_consent = excluded.public_consent,
      opens_at = excluded.opens_at, closes_at = excluded.closes_at, submitted_at = excluded.submitted_at;

drop table ext_applicant, ext_mentoring, ext_member, ext_now;
