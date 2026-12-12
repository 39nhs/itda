-- 잇다 데모 시드 (계획서 E20, 설계서 "시드 데이터"·"5분 데모 시나리오")
--
-- `supabase db reset`이 마이그레이션 뒤에 자동으로 적용한다(supabase/config.jsonc db.seed).
-- 데모 계정 비밀번호는 여기 넣지 않는다. reset 뒤에 `pnpm db:seed-users`(scripts/seed-demo-users.mjs)가
-- Supabase Admin API로 아래 고정 id 계정에 비밀번호를 넣는다. 순서와 화면별 계정은 docs/demo.md.
--
-- 원칙
-- - 실제 개인정보는 한 건도 없다. 이름은 아래 가상 이름 목록에서 번호(i)로 계산해 고르고,
--   학번(T로 시작), 전화번호(010-0000-xxxx), 이메일(@example.test 예약 도메인)도 모두 가상이다.
--   회사 이름도 가상이고, 실제 대학 이름은 쓰지 않는다.
-- - 결정적: random()·gen_random_uuid()를 쓰지 않는다. generate_series + 고정 배열 + md5 순서만 쓴다.
--   시각은 seed를 돌린 시각(seed_now) 기준 상대 시각이라, 같은 날 몇 번을 돌려도 같은 데이터가 나온다.
--   발표일이 정해지지 않아 데모 직전에 reset하면 그 시각 기준으로 데모 직전 상태가 된다.
-- - 빈 DB(마이그레이션 직후)에만 적용한다. 이미 졸업생이 있으면 멈춘다(운영 DB 보호).
-- - 상태 값은 마이그레이션 check 제약의 영어 코드(lib/codes.ts)를 쓴다.
-- - 시드가 만든 분석 이벤트(events)는 모두 props.demo = true로 표시한다(성과지표에서 뺀다).
--
-- 고정 id
--   졸업생   10000000-0000-4000-8000-000000000NNN (NNN = 1~200)
--   직원     20000000-0000-4000-8000-0000000000NN (01 관리자, 11~13 상담사1~3)
--   프로그램 30000000-0000-4000-8000-0000000000NN (P1~P12)
--   상담     50000000-0000-4000-8000-…(완료), 50000000-0000-4000-9000-…(예약)
--   채용공고 60000000-0000-4000-8000-0000000000NN
--   데모 인물 (supabase/seed-demo-accounts.json, docs/demo.md)
--     #1 …-000000000001 김하늘  체크인(마음 상태 2)하면 긴급 6점. 지금은 주의 3점
--                               (졸업 8개월 +2, 상담 이력 없음 +1). 데모 6단계용 상담 예약 1건(…-9000-000000000001)
--     #2 …-000000000002 이준서  P6 선발 상위 10명 안 → 취소하는 확정자
--     #3 …-000000000003 박서윤  P6 11위 → 대기 1번 → 승격
--     #4~#8                     심사위원 체험 계정 (P1 신청용, 아무 신청 없음)
--     P1 30000000-…-001         정원 30 선착순, 신청 오픈 = seed 시각 + 2시간(분 단위 내림)
--     P6 30000000-…-006         선발형 정원 10·대기 5, 어제 마감, 선발 전(접수 25건)
--
-- (임의) 설계서에 숫자가 없어 정한 것: 라이프사이클 상태 비율, 학과 이름, 프로그램 제목·일정·정원,
--   상담 80건 = 완료 72 + 예약 8, 상담받은 졸업생 48명, 명단 미가입 30명, 채용공고 6건.

-- ═════════════ 0. 안전장치·기준 시각 ═════════════

do $$
begin
  if exists (select 1 from public.graduates) then
    raise exception 'seed.sql은 빈 DB(마이그레이션 직후)에만 적용한다. 졸업생 데이터가 이미 있다.';
  end if;
end;
$$;

-- 모든 상대 시각의 기준. t = seed 시각, d = 그날의 한국 날짜
create temp table seed_now as
select now() as t, (now() at time zone 'Asia/Seoul')::date as d;

-- ═════════════ 1. 가상 이름·코드 목록 ═════════════

create temp table seed_list as
select
  array['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임',
        '한', '오', '서', '신', '권', '황', '안', '송', '류', '홍'] as surnames,
  array['민준', '서연', '도윤', '지우', '하준', '서윤', '은우', '하은', '시우', '지민',
        '예준', '수아', '주원', '지유', '유준', '채원', '건우', '다은', '현우', '소율',
        '지호', '예린', '우진', '시은', '선우', '하린', '연우', '윤서', '정우', '가은',
        '승현', '민서', '준혁', '지아', '태윤', '수빈', '동현', '예서', '재원', '나연'] as given,
  -- (임의) 학과 10개. 1~4번은 상담사1, 5~7번은 상담사2, 8~10번은 상담사3이 기본 상담사
  array['경영학과', '경제학과', '국어국문학과', '영어영문학과', '사회복지학과',
        '컴퓨터공학과', '전자공학과', '기계공학과', '화학공학과', '시각디자인학과'] as depts,
  -- lib/codes.ts JOB_CATEGORY
  array['office', 'planning', 'marketing', 'sales', 'it', 'design',
        'production', 'research', 'education', 'healthcare', 'media', 'public_service'] as jobs,
  -- P6(직무 태그 office·planning)와 겹치지 않는 직무
  array['marketing', 'sales', 'it', 'design', 'production',
        'research', 'education', 'healthcare', 'media', 'public_service'] as jobs_not_p6,
  array['요즘 자격증 공부를 하고 있어요.', '지원서를 몇 군데 더 내 볼 생각이에요.',
        '면접 준비를 어떻게 해야 할지 모르겠어요.', '집 근처 회사를 찾고 있어요.',
        '포트폴리오를 정리하는 중이에요.', '인턴십 일정이 궁금해요.',
        '상담을 한번 받아 보고 싶어요.'] as memos,
  -- 가상 회사 이름
  array['가람전자', '누리물류', '한결소프트', '다솜식품', '온새미건설',
        '바른회계법인', '해밀디자인', '미르바이오', '라온에듀', '슬기제약'] as companies,
  array['사무 행정', '품질 관리', '웹 개발', '영업 관리', '회계',
        '디자인', '생산 관리', '연구 보조', '교육 운영', '마케팅'] as job_titles;

-- ═════════════ 2. 직원·졸업생 계획 ═════════════

create temp table seed_staff as
select * from (values
  ('20000000-0000-4000-8000-000000000001'::uuid, 'admin@example.test', 'admin', '정민호', 0),
  ('20000000-0000-4000-8000-000000000011'::uuid, 'counselor1@example.test', 'counselor', '윤서진', 1),
  ('20000000-0000-4000-8000-000000000012'::uuid, 'counselor2@example.test', 'counselor', '박도현', 2),
  ('20000000-0000-4000-8000-000000000013'::uuid, 'counselor3@example.test', 'counselor', '이하린', 3)
) v (id, email, role, name, counselor_no);

create temp table seed_dept as
select x.n, x.dept, s.id as counselor_id
from seed_list l
cross join lateral unnest(l.depts) with ordinality x (dept, n)
join seed_staff s on s.counselor_no = case when x.n <= 4 then 1 when x.n <= 7 then 2 else 3 end;

-- 졸업생 200명. 번호 구간이 곧 라이프사이클 상태다 ((임의) 비율):
--   1~30 활동 중(구직)  31~34 면접 중(구직)  35~44 휴식  45~58 연락 끊김  59~72 초대됨(가입했지만 첫 체크인 전)
--   73~106 활동 중(이직 준비·군 복무·해외 체류)  107~114 면접 중(이직 준비)
--   115~122 취업 확인 대기  123~180 취업  181~200 종결(취업 6개월 사후관리 끝, 진학·창업)
-- → 초대됨 14, 활동 중 64, 휴식 10, 면접 중 12, 연락 끊김 14, 취업 확인 대기 8, 취업 58, 종결 20
create temp table seed_grad as
select
  g.i,
  ('10000000-0000-4000-8000-' || lpad(g.i::text, 12, '0'))::uuid as id,
  case
    when g.i between 1 and 30 then 'active'
    when g.i between 31 and 34 then 'interviewing'
    when g.i between 35 and 44 then 'resting'
    when g.i between 45 and 58 then 'lost_contact'
    when g.i between 59 and 72 then 'invited'
    when g.i between 73 and 106 then 'active'
    when g.i between 107 and 114 then 'interviewing'
    when g.i between 115 and 122 then 'pending_employment'
    when g.i between 123 and 180 then 'employed'
    else 'closed'
  end as status,
  case
    when g.i = 1 then '김하늘'
    when g.i = 2 then '이준서'
    when g.i = 3 then '박서윤'
    when g.i between 4 and 8 then '체험 계정 ' || (g.i - 3)
    else l.surnames[1 + g.i % 20] || l.given[1 + (g.i * 7 + g.i / 20) % 40]
  end as name,
  case
    when g.i = 1 then 'demo-checkin@example.test'
    when g.i = 2 then 'demo-selected@example.test'
    when g.i = 3 then 'demo-waitlist@example.test'
    when g.i between 4 and 8 then 'judge' || (g.i - 3) || '@example.test'
    else 'grad' || lpad(g.i::text, 3, '0') || '@example.test'
  end as email,
  case
    when g.i in (1, 2, 4, 6, 8) then '경영학과'
    when g.i in (3, 5, 7) then '경제학과'
    else l.depts[1 + (g.i * 7) % 10]
  end as dept,
  case when g.i % 23 = 0 then 'master' else 'bachelor' end as degree,
  case
    -- #1은 늘 "졸업 후 6개월 이상, 12개월 미만"이 되도록 seed 날짜 기준 8개월 전
    -- (2027년 9월 전에 seed를 돌리면 졸업연도가 2026년이다)
    when g.i = 1 then (n.d - interval '8 months')::date
    when g.i = 2 then date '2024-02-20'
    when g.i = 3 then date '2023-08-20'
    when g.i between 4 and 8 then make_date(2025, case when g.i % 2 = 0 then 2 else 8 end, 20)
    -- 9~36번은 P6(2023·2024년 졸업만) 신청자 후보
    when g.i between 9 and 36 then make_date(2023 + g.i % 2, case when (g.i / 2) % 2 = 0 then 2 else 8 end, 20)
    when g.i between 37 and 72 then make_date(2024 + g.i % 3, case when (g.i / 3) % 2 = 0 then 2 else 8 end, 20)
    when g.i between 73 and 180 then make_date(2023 + g.i % 4, case when (g.i / 4) % 2 = 0 then 2 else 8 end, 20)
    else make_date(2023 + g.i % 2, 2, 20)
  end as grad_date,
  -- 마지막 체크인 1번 답. 이직 준비·취업이면 미취업 기간 점수가 없고, 군 복무·해외 체류는 멈춘다(risk.pause)
  case
    when g.i = 1 then 'job_seeking'
    when g.i between 1 and 34 or g.i between 45 and 58
      then (array['job_seeking', 'exam_prep', 'public_sector_prep'])[1 + g.i % 3]
    when g.i between 35 and 44 then 'resting'
    when g.i between 59 and 72 then null
    when g.i between 73 and 86 or g.i between 107 and 114 then 'employed_job_changing'
    when g.i between 87 and 98 then 'military'
    when g.i between 99 and 106 then 'abroad'
    when g.i between 115 and 190 then 'employed'
    when g.i between 191 and 195 then 'further_study'
    else 'startup_freelance'
  end as lc_status,
  -- 마지막 체크인 3번 답(준비 단계). 면접 중 상태면 면접 진행 중
  case
    when g.i between 31 and 34 or g.i between 107 and 114 then 'interviewing'
    when g.i = 1 then 'documents'
    when g.i between 35 and 44 then 'exploring'
    when g.i <= 58 then (array['exploring', 'documents', 'applying'])[1 + g.i % 3]
    when g.i between 73 and 86 then 'applying'
    else null
  end as lc_stage,
  -- 마지막 체크인이 며칠 전인지. 60일 무응답 기준에서 멀리 둔다(47일 이하 또는 70일 이상)
  case
    when g.i = 1 then 35
    when g.i between 45 and 58 then 70 + (g.i * 5) % 60
    when g.i between 59 and 72 then null
    when g.i between 115 and 122 then 2 + g.i % 10
    when g.i between 123 and 180 then 5 + (g.i * 3) % 40
    when g.i >= 181 then 150 + (g.i * 7) % 150
    else 3 + (g.i * 7) % 45
  end as lc_age,
  -- 체크인 수 0~6건 (초대됨은 0건, 졸업 뒤 달 수보다 많지 않게)
  case
    when g.i between 59 and 72 then 0
    when g.i = 1 then 2
    else 1 + g.i % 6
  end as n_checkins,
  -- 희망 직무. P6 선발 순위를 정하려고 1~3·9~31번은 고정한다
  case
    when g.i in (1, 3) then array['office', 'marketing']
    when g.i = 2 or g.i between 9 and 17 then array['office', 'planning']
    when g.i between 18 and 31 then array[l.jobs_not_p6[1 + g.i % 10], l.jobs_not_p6[1 + (g.i + 4) % 10]]
    when g.i % 3 = 0 then array[l.jobs[1 + g.i % 12]]
    else array[l.jobs[1 + g.i % 12], l.jobs[1 + (g.i * 5 + 3) % 12]]
  end as jobs,
  -- 아래는 뒤에서 채운다
  null::text as student_no,
  null::date as birth,
  null::uuid as counselor_id,
  null::int as u_pts,
  null::int as base,
  null::text as target,
  null::boolean as mood_low,
  null::text as c_rule,
  false as counseled,
  0 as n_sessions,
  false as consent_old,
  null::timestamptz as registered_at,
  null::timestamptz as consent_at
from generate_series(1, 200) g (i)
cross join seed_list l
cross join seed_now n;

alter table seed_grad add primary key (i);

update seed_grad s
set student_no = 'T' || (extract(year from s.grad_date)::int - 4) || lpad(s.i::text, 4, '0'),
    birth = make_date(extract(year from s.grad_date)::int - 23 - s.i % 3, 1 + (s.i * 5) % 12, 1 + (s.i * 11) % 28),
    counselor_id = d.counselor_id,
    n_checkins = case
      when s.n_checkins <= 1 or s.i = 1 then s.n_checkins
      else least(s.n_checkins, greatest(1, public.scoring_months_between(s.grad_date, n.t) - 1))
    end
from seed_dept d, seed_now n
where d.dept = s.dept;

-- ═════════════ 3. 위험도 계획 (관심·주의·긴급 6:3:1) ═════════════
-- 배점은 compute_risk·settings risk.*와 같다: 졸업 후 6개월 이상 미취업 +2(12개월 이상 +3), 60일 무응답 +2,
-- 마음 상태 2 이하 +3, 쉬는 중 +2, 상담 이력 없음 +1. 0~2 관심, 3~5 주의, 6 이상 긴급.
-- 시간이 지나면 바뀌는 항목은 미취업 기간뿐이므로, seed 시각의 미취업 점수(u_pts)를 보고
-- 마음 상태·상담 이력·가입 시각(초대됨의 무응답)으로 목표 등급을 맞춘다.
-- - 관심 108명(60%): 73~180번. 미취업 점수가 언제나 0인 사람(취업·확인 대기·이직 준비·군 복무·해외 체류)이라
--   seed를 언제 돌려도 관심이다. 마음 3~5.
-- - 긴급 18명(10%): 9~72번 중 정확히 6점을 만들 수 있는 사람을 md5 순서로 18명. 데모 #1~#8은 뺀다.
-- - 주의 54명(30%): 1~72번의 나머지.
-- 긴급은 모두 6점이다. 데모에서 #1이 체크인 뒤 6점 긴급이 되므로 다른 긴급보다 점수로 밀리지 않는다.

update seed_grad s
set u_pts = case
      when s.status in ('employed', 'closed')
        or s.lc_status in ('employed', 'employed_job_changing', 'military', 'abroad') then 0
      when public.scoring_months_between(s.grad_date, n.t) >= 12 then 3
      when public.scoring_months_between(s.grad_date, n.t) >= 6 then 2
      else 0
    end
from seed_now n;

update seed_grad
set base = u_pts + case when status in ('resting', 'lost_contact') then 2 else 0 end,
    target = case when status = 'closed' then null when i between 73 and 180 then 'watch' else 'caution' end;

update seed_grad
set target = 'urgent'
where i in (
  select i from seed_grad
  where i between 9 and 72
    and ((status <> 'invited' and base in (2, 3, 5)) or (status = 'invited' and u_pts = 3))
  order by md5('urgent:' || i)
  limit (select round(count(*) * 0.1)::int from seed_grad where status <> 'closed')
);

-- 목표 등급별 조합 (기본 점수 base = 미취업 + 쉬는 중 + 연락 끊김의 무응답)
--   긴급 6점: base 2 → 마음 2 + 상담 없음 / base 3 → 마음 2 + 상담 있음 / base 5 → 상담 없음
--             초대됨(체크인 없음) → 미취업 3 + 가입 60일 이상 무응답 2 + 상담 없음 1
--   주의: base 0 → 마음 2 / base 2 → 상담 없음 / base 3·4 → 그대로 / base 5 → 상담 있음
--         초대됨 → 미취업 0이면 가입 60일 이상(3점), 2·3이면 최근 가입(3·4점)
update seed_grad
set mood_low = case
      when status = 'invited' then null
      when target = 'urgent' then base in (2, 3)
      when target = 'caution' then base = 0
      else false
    end,
    consent_old = status = 'invited' and (target = 'urgent' or u_pts = 0),
    c_rule = case
      when i <= 8 or status = 'invited' then 'no'
      when target = 'urgent' and base = 3 then 'yes'
      when target = 'urgent' then 'no'
      when target = 'caution' and base = 5 then 'yes'
      when target = 'caution' and base = 2 then 'no'
      else 'free'
    end;

-- 상담받은 졸업생 48명(필수 + md5 순서로 채움), 완료 상담 72건(24명은 2건)
update seed_grad set counseled = (c_rule = 'yes');
update seed_grad
set counseled = true
where i in (
  select i from seed_grad
  where c_rule = 'free'
  order by md5('counsel:' || i)
  limit greatest(0, 48 - (select count(*) from seed_grad where c_rule = 'yes'))
);
update seed_grad set n_sessions = case when counseled then 1 else 0 end;
update seed_grad
set n_sessions = 2
where i in (
  select i from seed_grad
  where counseled
  order by md5('second:' || i)
  limit 72 - (select count(*) from seed_grad where counseled)
);

-- 가입(명단 대조) 시각과 필수 동의 시각
update seed_grad s
set registered_at = case
      when s.status <> 'invited' then n.t - make_interval(days => s.lc_age + 30 * (s.n_checkins - 1) + 5 + s.i % 10)
      when s.consent_old then n.t - make_interval(days => 75 + s.i % 20)
      else n.t - make_interval(days => 5 + s.i % 30)
    end
from seed_now n;
update seed_grad
set consent_at = case when status <> 'invited' or consent_old or i % 2 = 0 then registered_at end;

-- 계획 검산: 목표 등급과 계산 등급이 다르면 멈춘다
do $$
declare
  v_bad int;
begin
  select count(*) into v_bad
  from (
    select s.target,
           s.u_pts
           + case when s.status = 'resting' then 2 else 0 end
           + case when s.status = 'lost_contact' or (s.status = 'invited' and s.consent_old) then 2 else 0 end
           + case when s.mood_low then 3 else 0 end
           + case when s.counseled then 0 else 1 end as score
    from seed_grad s
    where s.status <> 'closed'
  ) x
  where x.target is distinct from
        case when x.score >= 6 then 'urgent' when x.score >= 3 then 'caution' else 'watch' end
     or (x.target = 'urgent' and x.score <> 6);
  if v_bad > 0 then
    raise exception 'seed 위험도 계획 오류: %명이 목표 등급과 다르다', v_bad;
  end if;
  if (select count(*) from seed_grad where target = 'urgent') <> 18
     or (select count(*) from seed_grad where counseled) <> 48
     or (select sum(n_sessions) from seed_grad) <> 72 then
    raise exception 'seed 계획 오류: 긴급 18명, 상담받은 48명, 완료 상담 72건이 아니다';
  end if;
end;
$$;

-- ═════════════ 4. 계정 (auth.users → public.users 트리거) ═════════════
-- 비밀번호 없이 만든다. 데모 로그인 계정(직원 4, 졸업생 #1~#8)은 reset 뒤 scripts/seed-demo-users.mjs가
-- Admin API로 비밀번호를 넣는다. 역할은 raw_app_meta_data.role(서버만 쓸 수 있는 칸)에 둔다.
-- 실제 Supabase(GoTrue)와 PGlite 흉내 스키마(tests/db/supabase-shim.sql)의 auth.users 모양이 달라 둘로 나눈다.

create temp table seed_account as
select id, email, role, name, true as can_login from seed_staff
union all
select id, email, 'graduate', name, i <= 8 from seed_grad;

do $$
declare
  v_t timestamptz := (select t from seed_now);
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'auth' and table_name = 'users' and column_name = 'instance_id'
  ) then
    -- 실제 Supabase. 토큰 칸을 null로 두면 GoTrue가 사용자를 읽지 못하므로 빈 문자열을 넣는다.
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    )
    select
      '00000000-0000-0000-0000-000000000000'::uuid, a.id, 'authenticated', 'authenticated', a.email, '', v_t,
      jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'role', a.role),
      jsonb_build_object('name', a.name), v_t, v_t,
      '', '', '', ''
    from seed_account a
    on conflict (id) do nothing;

    if exists (
      select 1 from information_schema.columns
      where table_schema = 'auth' and table_name = 'identities' and column_name = 'provider_id'
    ) then
      insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
      select a.id::text, a.id,
             jsonb_build_object('sub', a.id::text, 'email', a.email, 'email_verified', true),
             'email', v_t, v_t
      from seed_account a
      where a.can_login
      on conflict do nothing;
    end if;
  else
    -- tests/db/supabase-shim.sql (PGlite)
    insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, created_at)
    select a.id, a.email, jsonb_build_object('role', a.role), jsonb_build_object('name', a.name), v_t
    from seed_account a
    on conflict (id) do nothing;
  end if;
end;
$$;

-- ═════════════ 5. 학과·명단·졸업생 ═════════════

insert into public.departments (dept, default_counselor_id)
select dept, counselor_id from seed_dept order by n;

-- 명단: 가입한 200명 + 아직 가입하지 않은 30명(초대 0~3회)
insert into public.graduate_roster (
  student_no, name, birth, dept, degree, grad_date, email, imported_at,
  invite_count, last_invited_at, invite_expires_at, registered_at
)
select s.student_no, s.name, s.birth, s.dept, s.degree, s.grad_date, s.email,
       least(s.registered_at - interval '10 days', n.t - interval '200 days'),
       1, s.registered_at - interval '2 days', s.registered_at + interval '12 days', s.registered_at
from seed_grad s
cross join seed_now n
union all
select 'T' || (2022 + r.i % 2) || lpad(r.i::text, 4, '0'),
       l.surnames[1 + (r.i * 3) % 20] || l.given[1 + (r.i * 11) % 40],
       make_date(2003 - r.i % 3, 1 + (r.i * 5) % 12, 1 + (r.i * 11) % 28),
       l.depts[1 + (r.i * 7) % 10], 'bachelor',
       make_date(2026, case when r.i % 2 = 0 then 2 else 8 end, 20),
       case when r.i % 5 = 0 then null else 'roster' || r.i || '@example.test' end,
       n.t - interval '30 days',
       case when r.i % 5 = 0 then 0 else r.i % 4 end,
       case when r.i % 5 <> 0 and r.i % 4 > 0 then n.t - make_interval(days => 2 + (r.i % 4) * 6) end,
       case when r.i % 5 <> 0 and r.i % 4 > 0 then n.t - make_interval(days => 2 + (r.i % 4) * 6) + interval '14 days' end,
       null
from generate_series(201, 230) r (i)
cross join seed_list l
cross join seed_now n;

insert into public.graduates (
  user_id, student_no, dept, degree, grad_date, phone, consent_at, consent_optional,
  counselor_id, status, approval_status, contact_prefs, created_at, updated_at
)
select s.id, s.student_no, s.dept, s.degree, s.grad_date, '010-0000-' || lpad(s.i::text, 4, '0'),
       s.consent_at,
       case when s.consent_at is null then '{}'::jsonb
            else jsonb_build_object('notifications', true, 'counselor_contact', true,
                                    'mood_share', s.i % 5 <> 0, 'dept_share', s.i % 2 = 0) end,
       s.counselor_id, s.status, 'approved',
       jsonb_build_object('channel', case when s.i % 4 = 0 then 'phone' else 'email' end, 'frequency', 'monthly'),
       s.registered_at, s.registered_at
from seed_grad s
order by s.i;

-- ═════════════ 6. 체크인 (0~6건) ═════════════
-- k = 0이 마지막(현재) 체크인. 그 전 체크인은 30일 간격.
insert into public.checkins (
  id, graduate_id, status, desired_jobs, desired_region, desired_employment_type, stage, needs, mood, memo, created_at
)
select
  md5('checkin:' || s.i || ':' || k)::uuid,
  s.id,
  case
    when k = 0 then s.lc_status
    when s.lc_status in ('employed', 'further_study', 'startup_freelance', 'resting', 'employed_job_changing') then 'job_seeking'
    else s.lc_status
  end,
  s.jobs,
  (array['daegu_gyeongbuk', 'daegu_gyeongbuk', 'capital', 'any', 'other'])[1 + s.i % 5],
  (array['full_time', 'intern', 'any', 'contract'])[1 + s.i % 4],
  case
    when k = 0 then s.lc_stage
    when s.lc_status in ('military', 'abroad') then null
    else (array['exploring', 'documents', 'applying'])[1 + (s.i + k) % 3]
  end,
  case (s.i + k) % 5
    when 0 then array['job_info']
    when 1 then array['document_review', 'interview_practice']
    when 2 then array['counseling']
    when 3 then array['internship']
    else array['job_training', 'job_info']
  end,
  case
    when k > 0 then 2 + (s.i + k) % 4
    when s.i = 1 then 4
    when s.mood_low then 2
    else 3 + s.i % 3
  end,
  case when k = 0 and s.i % 7 = 0 then l.memos[1 + (s.i / 7) % 7] end,
  n.t - make_interval(days => s.lc_age + 30 * k, hours => s.i % 9)
from seed_grad s
cross join generate_series(0, 5) k
cross join seed_list l
cross join seed_now n
where k < s.n_checkins;

-- ═════════════ 7. 상담 80건 (완료 72 + 예약 8) ═════════════

-- 가상 상담 메모와 AI 요약 결과 (상담사가 확인해 저장한 모양: save_counseling_summary)
create temp table seed_note as
select * from (values
  (1, 'documents',
   '서류 준비 상황 점검. 자기소개서 초안 2개를 써 왔는데 지원 직무와 경험 연결이 약함. 다음 주까지 수정본을 보내기로 함.',
   '["자기소개서 초안 2개 작성 완료", "지원 직무와 경험의 연결이 약함", "다음 주까지 수정본 제출 약속"]'::jsonb,
   '["수정본 받으면 첨삭 회신", "서류 첨삭 워크숍 안내"]'::jsonb, 14),
  (2, 'career',
   '공기업 필기 준비 중. 공부 시간은 확보했지만 면접 경험이 없어 걱정이 큼. 모의면접 프로그램을 안내함.',
   '["공기업 필기 준비 중이며 학습 시간은 확보", "면접 경험이 없어 불안이 큼"]'::jsonb,
   '["모의면접 일정 안내", "필기 이후 면접 대비 상담 예약"]'::jsonb, 21),
  (3, 'wellbeing',
   '최근 지원 결과가 좋지 않아 의욕이 떨어졌다고 함. 생활 리듬은 유지 중. 학생상담센터 연계를 안내하고 2주 뒤 다시 연락하기로 함.',
   '["연이은 불합격으로 의욕 저하", "생활 리듬은 유지", "학생상담센터 연계 안내"]'::jsonb,
   '["2주 뒤 안부 연락", "작은 목표 하나 정해 다음 상담에서 확인"]'::jsonb, 14),
  (4, 'career',
   'IT 직무로 방향 전환을 고민 중. 부트캠프와 인턴십 중 무엇을 먼저 할지 상담. 다음 신청 일정을 공유함.',
   '["IT 직무로 방향 전환 고민", "부트캠프와 인턴십 사이에서 선택 고민"]'::jsonb,
   '["다음 부트캠프 신청 일정 공유", "관심 직무 공고 3개 함께 보기"]'::jsonb, 30),
  (5, 'mock_interview',
   '면접 2곳 진행 중. 직무 질문 대비가 부족하다고 느낌. 예상 질문 목록을 함께 정리함.',
   '["면접 2곳 진행 중", "직무 질문 대비가 부족하다고 느낌", "예상 질문 목록 정리"]'::jsonb,
   '["면접 결과 확인 연락", "모의면접 1회 더 진행"]'::jsonb, 10),
  (6, 'career',
   '지역 기업 인턴에 관심. 집 근처 근무를 원함. 현장실습 일정과 자격 조건을 확인함.',
   '["지역 기업 인턴 희망", "현장실습 일정과 자격 조건 확인"]'::jsonb,
   '["선발형 프로그램 신청 안내", "신청서 작성 도움"]'::jsonb, 21),
  (7, 'career',
   '취업 후 적응 상담. 업무 강도는 괜찮은데 직무가 기대와 다르다고 함. 3개월 뒤 다시 이야기하기로 함.',
   '["취업 후 적응 중이며 업무 강도는 무난", "직무가 기대와 달라 고민"]'::jsonb,
   '["3개월 뒤 적응 상황 확인"]'::jsonb, 90),
  (8, 'career',
   '진로 방향 탐색 단계. 관심 분야가 넓어 우선순위 정리가 필요함. 진로 탐색 캠프를 안내함.',
   '["관심 분야가 넓어 방향을 정하지 못함", "우선순위 정리가 필요"]'::jsonb,
   '["진로 탐색 캠프 안내", "관심 직무 3개로 좁혀 오기"]'::jsonb, 30)
) v (no, kind, note, summary, next_actions, follow_up_days);

insert into public.counseling_sessions (
  id, graduate_id, counselor_id, scheduled_at, channel, status, kind, note, ai_summary, next_action, next_due,
  created_at, updated_at
)
select
  ('50000000-0000-4000-8000-' || lpad((s.i * 10 + k)::text, 12, '0'))::uuid,
  s.id, s.counselor_id, x.at,
  (array['in_person', 'phone', 'video'])[1 + (s.i + k) % 3],
  'completed', nt.kind, nt.note,
  jsonb_build_object(
    'summary', nt.summary, 'next_actions', nt.next_actions, 'follow_up_days', nt.follow_up_days,
    'confirmed_by', s.counselor_id, 'confirmed_at', x.at + interval '1 hour'
  ),
  (select string_agg(e, E'\n') from jsonb_array_elements_text(nt.next_actions) e),
  (x.at at time zone 'Asia/Seoul')::date + nt.follow_up_days,
  x.at - interval '3 days', x.at + interval '1 hour'
from seed_grad s
cross join generate_series(1, 2) k
cross join seed_now n
cross join lateral (
  select ((n.d - (case when s.status in ('lost_contact', 'closed') then s.lc_age + 10 + (s.i * 13) % 60
                       else 7 + (s.i * 13) % 120 end + (k - 1) * 35))
          + time '14:00') at time zone 'Asia/Seoul' as at
) x
join seed_note nt on nt.no = case
  when s.status in ('employed', 'pending_employment', 'closed') then 7
  when s.status = 'resting' or s.mood_low then 3
  when s.status = 'interviewing' then 5
  else (array[1, 2, 4, 6, 8])[1 + (s.i + k) % 5]
end
where k <= s.n_sessions;

-- 상담 슬롯: 상담사마다 앞으로 14일의 평일 10·14·16시(한국 시간) 50분
insert into public.counselor_slots (id, counselor_id, starts_at, ends_at, channel)
select md5('slot:' || st.counselor_no || ':' || dd || ':' || h)::uuid, st.id,
       ((n.d + dd) + make_time(h, 0, 0)) at time zone 'Asia/Seoul',
       ((n.d + dd) + make_time(h, 50, 0)) at time zone 'Asia/Seoul',
       case h when 10 then 'in_person' when 14 then 'video' else 'phone' end
from seed_staff st
cross join seed_now n
cross join generate_series(1, 14) dd
cross join unnest(array[10, 14, 16]) h
where st.role = 'counselor' and extract(isodow from n.d + dd) < 6;

do $$
declare
  v_t timestamptz := (select t from seed_now);
  r record;
  v_slot public.counselor_slots;
  v_id uuid;
begin
  -- 데모 6단계(상담 기록)용: #1의 전화 상담 예약. 시작 시각(seed 10분 전)이 지났으므로
  -- 상담사가 메모를 저장하면(save_counseling_note) 완료로 바뀐다. 완료 전이라 "상담 이력 없음"은 그대로다.
  insert into public.counseling_sessions (
    id, graduate_id, counselor_id, scheduled_at, channel, status, kind, question, created_at, updated_at
  )
  select '50000000-0000-4000-9000-000000000001'::uuid, s.id, s.counselor_id,
         date_trunc('minute', v_t) - interval '10 minutes', 'phone', 'booked', 'career',
         '지원 방향을 다시 정하고 싶어요.', v_t - interval '1 day', v_t - interval '1 day'
  from seed_grad s
  where s.i = 1;

  -- 앞으로의 예약 7건 (담당 상담사의 슬롯에)
  for r in
    select x.*, row_number() over (order by md5('booked:' || x.i))::int as rn
    from seed_grad x
    where x.i > 8 and x.status in ('active', 'interviewing', 'resting', 'employed', 'pending_employment')
    order by md5('booked:' || x.i)
    limit 7
  loop
    select * into v_slot
    from public.counselor_slots
    where counselor_id = r.counselor_id
    order by starts_at
    offset r.rn * 2
    limit 1;
    v_id := ('50000000-0000-4000-9000-' || lpad((r.rn + 1)::text, 12, '0'))::uuid;
    insert into public.counseling_sessions (
      id, graduate_id, counselor_id, scheduled_at, channel, status, kind, question, created_at, updated_at
    ) values (
      v_id, r.id, r.counselor_id, v_slot.starts_at, v_slot.channel, 'booked',
      (array['career', 'documents', 'mock_interview', 'wellbeing'])[1 + r.i % 4],
      (array['자기소개서를 봐 주셨으면 해요.', '면접 연습을 하고 싶어요.', '진로 방향을 같이 정하고 싶어요.',
             '요즘 고민을 이야기하고 싶어요.'])[1 + r.i % 4],
      v_t - interval '2 days', v_t - interval '2 days'
    );
    update public.counselor_slots set booked_session_id = v_id where id = v_slot.id;
  end loop;
end;
$$;

-- ═════════════ 8. 연락 기록·취업·상담사 할 일 ═════════════

insert into public.contacts (id, graduate_id, counselor_id, channel, result, created_at)
-- 긴급 졸업생 10명은 최근 7일 안에 전화 연락 (긴급 대응률 지표용)
select md5('contact:urgent:' || s.i)::uuid, s.id, s.counselor_id, 'phone',
       case when s.i % 2 = 0 then 'reached' else 'no_answer' end,
       n.t - make_interval(days => 1 + s.i % 6, hours => 2)
from (select * from seed_grad where target = 'urgent' order by md5('contact:' || i) limit 10) s
cross join seed_now n
union all
-- 연락 끊김: 메일을 보냈지만 답 없음
select md5('contact:lost:' || s.i)::uuid, s.id, s.counselor_id, 'email', 'no_answer',
       n.t - make_interval(days => 20 + s.i % 15)
from seed_grad s
cross join seed_now n
where s.status = 'lost_contact'
union all
-- 상담받은 졸업생 일부: 상담 전 통화
select md5('contact:counsel:' || s.i)::uuid, s.id, s.counselor_id, 'phone', 'reached',
       n.t - make_interval(days => 10 + (s.i * 13) % 120)
from seed_grad s
cross join seed_now n
where s.counseled and s.status not in ('lost_contact', 'closed') and s.i % 3 = 0;

-- 취업: 확인 대기 8명(미확인), 취업 58명(확인), 종결 10명(취업 6개월 사후관리 끝)
insert into public.employments (
  id, graduate_id, company, job_title, start_date, verified_by, verified_at, created_at
)
select md5('employment:' || s.i)::uuid, s.id,
       l.companies[1 + s.i % 10], l.job_titles[1 + (s.i * 3) % 10],
       case
         when s.status = 'pending_employment' then n.d + (s.i % 20) - 5
         when s.status = 'employed' then n.d - (s.lc_age + 20 + s.i % 60)
         else n.d - (s.lc_age + 200)
       end,
       case when s.status = 'pending_employment' then null else s.counselor_id end,
       case
         when s.status = 'pending_employment' then null
         when s.status = 'employed' then n.t - make_interval(days => s.lc_age - 2)
         else n.t - make_interval(days => s.lc_age + 180)
       end,
       case
         when s.status = 'closed' then n.t - make_interval(days => s.lc_age + 182)
         else n.t - make_interval(days => s.lc_age)
       end
from seed_grad s
cross join seed_list l
cross join seed_now n
where s.status in ('pending_employment', 'employed') or s.i between 181 and 190;

insert into public.counselor_tasks (id, counselor_id, graduate_id, kind, due_at, target_id, created_at)
-- 취업 확인 요청
select md5('task:verify:' || s.i)::uuid, s.counselor_id, s.id, 'employment_verify',
       n.t + interval '2 days', md5('employment:' || s.i)::uuid, n.t - make_interval(days => s.lc_age)
from seed_grad s
cross join seed_now n
where s.status = 'pending_employment'
union all
-- 상담 기록의 다음 연락일이 아직 오지 않은 것
select md5('task:next:' || c.id)::uuid, c.counselor_id, c.graduate_id, 'next_contact',
       c.next_due::timestamp at time zone 'Asia/Seoul', c.id, c.updated_at
from public.counseling_sessions c
cross join seed_now n
where c.status = 'completed' and c.next_due >= n.d;

-- ═════════════ 9. 프로그램 12개·채용공고 ═════════════
-- 선착순 5(P1~P5), 선발형 5(P6~P10), 추천형 2(P11·P12). 시각은 seed 시각 기준(정시로 내림).
-- app_count = 시드 신청 수, app_step = 신청 시각 간격. 경쟁률(신청 ÷ 정원)은 0.6:1(P3)~4.2:1(P7).
create temp table seed_program as
select
  v.n,
  ('30000000-0000-4000-8000-' || lpad(v.n::text, 12, '0'))::uuid as id,
  v.type, v.title, v.org_name, v.job_tags, v.selection_type, v.capacity, v.waitlist_limit,
  date_trunc('hour', n.t + v.wish_off) as wish_opens_at,
  case
    -- P1: 데모 당일 오픈. seed 시각 + 2시간(분 단위 내림). 데모 직전 정확한 시각은 docs/demo.md대로 고친다
    when v.n = 1 then date_trunc('minute', n.t) + interval '2 hours'
    else date_trunc('hour', n.t + v.opens_off)
  end as apply_opens_at,
  date_trunc('hour', n.t + v.closes_off) as apply_closes_at,
  date_trunc('hour', n.t + v.starts_off) as starts_at,
  date_trunc('hour', n.t + v.ends_off) as ends_at,
  v.eligibility, v.description, v.location, v.region, v.employment_type, v.operator_no, v.app_count, v.app_step
from seed_now n
cross join (values
  (1, 'training', '실전 면접 집중 특강', '진로취업지원팀', array['office', 'marketing', 'sales', 'planning'],
   'first_come', 30, 30, interval '-3 days', interval '2 hours', interval '3 days',
   interval '14 days', interval '14 days 3 hours', '{}'::jsonb,
   '현직자와 함께하는 모의면접과 1:1 피드백. 정원 30명 선착순.', '본관 대강당', 'daegu_gyeongbuk', null, 1,
   0, null::interval),
  (2, 'training', '엑셀·데이터 실무 교육', '진로취업지원팀', array['office', 'planning'],
   'first_come', 20, 30, interval '-8 days', interval '-5 days', interval '5 days',
   interval '12 days', interval '16 days', '{}'::jsonb,
   '사무 직무에 필요한 엑셀·데이터 정리 실습 (4회).', '온라인', 'online', null, 1,
   36, interval '9 seconds'),
  (3, 'camp', '진로 탐색 1일 캠프', '진로취업지원팀', array[]::text[],
   'first_come', 50, null, null, interval '-6 days', interval '8 days',
   interval '20 days', interval '20 days 8 hours', '{}'::jsonb,
   '진로 방향을 함께 찾는 하루 캠프. 직무 탐색 활동과 선배 졸업생 이야기.', '학생회관 세미나실', 'daegu_gyeongbuk', null, 2,
   30, interval '3 hours'),
  (4, 'training', '자기소개서 첨삭 워크숍', '진로취업지원팀', array['office', 'marketing', 'sales'],
   'first_come', 15, 20, null, interval '-50 days', interval '-40 days',
   interval '-30 days', interval '-25 days', '{}'::jsonb,
   '직무별 자기소개서 작성법과 1:1 첨삭 (끝난 회차).', '도서관 세미나실', 'daegu_gyeongbuk', null, 3,
   30, interval '13 seconds'),
  (5, 'field_practice', '현장 직무 체험의 날', '지역 산업단지 협의회', array['production', 'research'],
   'first_come', 25, 15, null, interval '-4 days', interval '6 days',
   interval '18 days', interval '18 days 6 hours', '{}'::jsonb,
   '지역 제조 기업을 방문해 생산·연구 직무를 체험한다.', '지역 산업단지 (버스 이동)', 'daegu_gyeongbuk', 'intern', 3,
   35, interval '11 minutes'),
  (6, 'internship', '지역 기업 인턴십 (상반기)', '지역 기업 협의회', array['office', 'planning'],
   'selective', 10, 5, interval '-20 days', interval '-15 days', interval '-1 days',
   interval '30 days', interval '120 days', '{"grad_years": [2023, 2024]}'::jsonb,
   '지역 기업에서 3개월 사무·기획 인턴. 2023·2024년 졸업생 대상.', '지역 협력 기업', 'daegu_gyeongbuk', 'intern', 1,
   25, interval '12 hours'),
  (7, 'internship', '공공기관 체험형 인턴', '진로취업지원팀', array['public_service', 'office'],
   'selective', 5, 5, interval '-10 days', interval '-7 days', interval '7 days',
   interval '40 days', interval '130 days', '{}'::jsonb,
   '지역 공공기관 체험형 인턴 (3개월).', '지역 공공기관', 'daegu_gyeongbuk', 'intern', 2,
   21, interval '7 hours'),
  (8, 'field_practice', '하계 현장실습', '진로취업지원팀', array['production', 'it'],
   'selective', 10, 5, null, interval '-20 days', interval '-2 days',
   interval '25 days', interval '55 days', '{}'::jsonb,
   '협력 기업 현장실습 (4주). 선발 결과 발표 완료.', '협력 기업', 'daegu_gyeongbuk', 'intern', 1,
   22, interval '18 hours'),
  (9, 'camp', '취업 역량 강화 합숙 캠프', '진로취업지원팀', array[]::text[],
   'selective', 20, 10, interval '-5 days', interval '-3 days', interval '10 days',
   interval '35 days', interval '37 days', '{}'::jsonb,
   '2박 3일 합숙. 서류·면접·직무 이해 집중 과정.', '교외 연수원', 'other', null, 2,
   40, interval '90 minutes'),
  (10, 'training', 'IT 직무 부트캠프', '지역 IT 협회', array['it', 'design'],
   'selective', 12, 5, null, interval '-100 days', interval '-75 days',
   interval '-60 days', interval '-30 days', '{}'::jsonb,
   '웹 개발 기초부터 팀 프로젝트까지 (끝난 회차).', '온라인', 'online', null, 2,
   39, interval '14 hours'),
  (11, 'job_referral', '협력 기업 채용 추천 (사무직)', '진로취업지원팀', array['office', 'sales'],
   'referral', 3, null, null, interval '-6 days', interval '9 days',
   interval '45 days', null, '{"depts": ["경영학과", "경제학과"]}'::jsonb,
   '협력 기업 사무직 정규직 채용에 학교가 추천한다. 경영·경제학과 대상.', '협력 기업', 'daegu_gyeongbuk', 'full_time', 3,
   10, interval '12 hours'),
  (12, 'job_referral', '협력 기업 채용 추천 (생산·기술직)', '진로취업지원팀', array['production', 'research'],
   'referral', 10, null, null, interval '-2 days', interval '12 days',
   interval '50 days', null, '{}'::jsonb,
   '협력 기업 생산·기술직 정규직 채용에 학교가 추천한다.', '협력 기업', 'daegu_gyeongbuk', 'full_time', 3,
   12, interval '3 hours')
) v (n, type, title, org_name, job_tags, selection_type, capacity, waitlist_limit,
     wish_off, opens_off, closes_off, starts_off, ends_off, eligibility,
     description, location, region, employment_type, operator_no, app_count, app_step);

insert into public.programs (
  id, type, title, org_name, job_tags, selection_type, capacity, waitlist_limit, wish_opens_at,
  apply_opens_at, apply_closes_at, starts_at, ends_at, eligibility, description, location, region,
  employment_type, status, created_by, created_at, updated_at
)
select p.id, p.type, p.title, p.org_name, p.job_tags, p.selection_type, p.capacity, p.waitlist_limit, p.wish_opens_at,
       p.apply_opens_at, p.apply_closes_at, p.starts_at, p.ends_at, p.eligibility, p.description, p.location, p.region,
       p.employment_type, 'active', a.id,
       least(p.apply_opens_at, coalesce(p.wish_opens_at, p.apply_opens_at), n.t) - interval '10 days',
       least(p.apply_opens_at, coalesce(p.wish_opens_at, p.apply_opens_at), n.t) - interval '10 days'
from seed_program p
cross join seed_now n
cross join (select id from seed_staff where role = 'admin') a
order by p.n;

insert into public.program_operators (program_id, counselor_id, created_at)
select p.id, s.id, pr.created_at
from seed_program p
join seed_staff s on s.counselor_no = p.operator_no
join public.programs pr on pr.id = p.id;

insert into public.job_postings (id, company, title, tags, region, deadline, source_url, created_at)
select ('60000000-0000-4000-8000-' || lpad(v.n::text, 12, '0'))::uuid, v.company, v.title, v.tags, v.region,
       date_trunc('hour', n.t + v.deadline_off), 'https://example.test/jobs/' || v.n, n.t - interval '7 days'
from seed_now n
cross join (values
  (1, '가람전자', '품질 관리 신입', array['production', 'research'], 'daegu_gyeongbuk', interval '20 days'),
  (2, '누리물류', '물류 사무 행정', array['office'], 'daegu_gyeongbuk', interval '12 days'),
  (3, '한결소프트', '웹 서비스 개발 신입', array['it'], 'capital', interval '25 days'),
  (4, '다솜식품', '마케팅 보조 (계약직)', array['marketing', 'sales'], 'daegu_gyeongbuk', interval '6 days'),
  (5, '해밀디자인', '편집 디자이너', array['design', 'media'], 'other', interval '18 days'),
  (6, '바른회계법인', '회계 사무원', array['office'], 'daegu_gyeongbuk', interval '-3 days')
) v (n, company, title, tags, region, deadline_off);

-- 관심 담기: P1 45명(오픈 전 예상 경쟁률 1.5:1), P7 10명, P9 8명
insert into public.wishlists (graduate_id, program_id, created_at)
select s.id, p.id, n.t - make_interval(hours => 1 + (s.i * 7) % 60)
from seed_program p
cross join seed_now n
cross join lateral (
  select x.* from seed_grad x
  where x.i between 9 and 44 or x.i between 73 and 180
  order by md5('wish:' || p.n || ':' || x.i)
  limit case p.n when 1 then 45 when 7 then 10 else 8 end
) s
where p.n in (1, 7, 9);

-- ═════════════ 10. 신청 약 300건 ═════════════
-- P1(데모 오픈 전)은 0건. P6은 데모 인물 #2·#3과 9~31번(모두 2023·2024년 졸업, 미취업)으로 고정.
-- 나머지는 프로그램마다 후보군에서 md5 순서로 고른다. 선발형·추천형 동시 신청은 3건을 넘지 않게 한다
-- (끝난 P10은 세지 않음).
create temp table seed_app (program_n int, i int, rank int, primary key (program_n, i));

insert into seed_app (program_n, i, rank)
select 6, i, row_number() over (order by md5('app:6:' || i))
from seed_grad
where i in (2, 3) or i between 9 and 31;

do $$
declare
  p record;
begin
  for p in
    select * from seed_program
    where n not in (1, 6)
    order by case n when 10 then 0 when 8 then 1 else 2 end, n
  loop
    insert into seed_app (program_n, i, rank)
    select p.n, x.i, row_number() over (order by md5('app:' || p.n || ':' || x.i))
    from (
      select s.i
      from seed_grad s
      where case p.n
              when 2 then s.i between 9 and 44 or s.i between 73 and 180
              when 3 then s.i between 9 and 44 or s.i between 73 and 122
              when 4 then s.i between 9 and 58 or s.i >= 73
              when 5 then s.i between 9 and 44 or s.i between 73 and 122
              when 7 then s.i between 32 and 44 or s.i between 73 and 122
              when 8 then s.i between 32 and 44 or s.i between 73 and 180
              when 9 then s.i between 32 and 44 or s.i between 73 and 180
              when 10 then s.i between 32 and 58 or s.i >= 73
              when 11 then (s.i between 32 and 44 or s.i between 73 and 180) and s.dept in ('경영학과', '경제학과')
              when 12 then s.i between 32 and 44 or s.i between 73 and 180
            end
        and (
          p.selection_type = 'first_come' or p.n = 10
          or (
            select count(*)
            from seed_app a
            join seed_program q on q.n = a.program_n
            where a.i = s.i and q.selection_type <> 'first_come' and q.n <> 10
          ) < 3
        )
      order by md5('app:' || p.n || ':' || s.i)
      limit p.app_count
    ) x;
  end loop;
end;
$$;

-- 선착순: 정원까지 확정, 나머지 대기(순번). 끝난 P4는 확정자가 수료(7·12번째는 불참).
-- 선발형·추천형: 접수. P8·P10은 아래 11에서 선발 결과를 넣는다.
insert into public.applications (id, program_id, graduate_id, status, applied_at, waitlist_no, decided_at, confirmed_at)
select
  md5('application:' || a.program_n || ':' || a.i)::uuid,
  p.id, s.id,
  case
    when p.selection_type <> 'first_come' then 'submitted'
    when a.rank > p.capacity then 'waitlisted'
    when p.n = 4 and a.rank in (7, 12) then 'no_show'
    when p.n = 4 then 'completed'
    else 'confirmed'
  end,
  x.at,
  case when p.selection_type = 'first_come' and a.rank > p.capacity then a.rank - p.capacity end,
  case when p.selection_type = 'first_come' and a.rank <= p.capacity then x.at end,
  case when p.selection_type = 'first_come' and a.rank <= p.capacity then x.at end
from seed_app a
join seed_program p on p.n = a.program_n
join seed_grad s on s.i = a.i
cross join lateral (select p.apply_opens_at + a.rank * p.app_step + make_interval(secs => s.i % 7) as at) x
order by p.n, a.rank;

-- 신청 이력: 처음 상태, 끝난 P4의 수료·불참
insert into public.application_events (id, application_id, from_status, to_status, actor_id, created_at)
select md5('application-event:' || ap.id || ':0')::uuid, ap.id, null,
       case when ap.status in ('completed', 'no_show') then 'confirmed' else ap.status end,
       ap.graduate_id, ap.applied_at
from public.applications ap
union all
select md5('application-event:' || ap.id || ':9')::uuid, ap.id, 'confirmed', ap.status, op.id,
       pr.ends_at + interval '1 hour'
from public.applications ap
join public.programs pr on pr.id = ap.program_id
join seed_program sp on sp.id = pr.id
join seed_staff op on op.counselor_no = sp.operator_no
where ap.status in ('completed', 'no_show');

-- ═════════════ 11. 선발 결과 (P10 끝난 회차, P8 발표 완료) ═════════════
-- 점수는 run_selection과 같은 selection_score(마감 시각 기준)로 계산하고, 순서도 같다
-- (점수 → 신청 시각 → 시드 추첨). 발표 시각은 마감 다음 날. 시드 값은 md5로 고정한다.
--   P10: 정원 12 → 수료 10·불참 2(4·9위), 대기 5, 나머지 탈락
--   P8 : 정원 10 → 확정 7, 확정 대기(선발) 3, 대기 5, 나머지 탈락
do $$
declare
  p record;
  a record;
  v_w jsonb := coalesce(public.get_setting('selection.weights'), '{}'::jsonb);
  v_s jsonb;
  v_pub timestamptz;
  v_seed text;
  v_op uuid;
  v_draft text;
  v_final text;
  v_conf timestamptz;
begin
  for p in
    select sp.n, pr.*
    from seed_program sp
    join public.programs pr on pr.id = sp.id
    where sp.n in (8, 10)
    order by sp.n desc
  loop
    v_pub := p.apply_closes_at + interval '1 day';
    v_seed := md5('selection-seed:' || p.n);
    select s.id into v_op
    from seed_staff s join seed_program sp on sp.operator_no = s.counselor_no
    where sp.n = p.n;

    for a in select x.id from public.applications x where x.program_id = p.id order by x.id loop
      v_s := public.selection_score(a.id, p.apply_closes_at, v_w);
      update public.applications
      set score = (v_s ->> 'score')::numeric, score_detail = v_s -> 'score_detail'
      where id = a.id;
    end loop;

    insert into public.selection_runs (
      program_id, seed, as_of, lottery_used, run_count, run_by, run_at, published_at, published_by, created_at
    ) values (
      p.id, v_seed, p.apply_closes_at, false, 1, v_op, v_pub - interval '2 hours', v_pub, v_op, v_pub - interval '2 hours'
    );

    for a in
      select x.id, x.graduate_id,
             row_number() over (
               order by x.score desc, date_trunc('milliseconds', x.applied_at),
                        md5(v_seed || ':' || x.id::text) collate "C", x.id::text collate "C"
             )::int as rn
      from public.applications x
      where x.program_id = p.id
      order by rn
    loop
      v_draft := case
        when a.rn <= p.capacity then 'selected'
        when a.rn <= p.capacity + coalesce(p.waitlist_limit, 0) then 'waitlisted'
        else 'rejected'
      end;
      v_conf := v_pub + make_interval(hours => a.rn);
      v_final := case
        when v_draft <> 'selected' then v_draft
        when p.n = 8 and a.rn <= 7 then 'confirmed'
        when p.n = 8 then 'selected'
        when a.rn in (4, 9) then 'no_show'
        else 'completed'
      end;

      insert into public.selection_drafts (
        application_id, program_id, status, rank, waitlist_no, eligible, lottery_key, updated_at
      ) values (
        a.id, p.id, v_draft, a.rn, case when v_draft = 'waitlisted' then a.rn - p.capacity end, true,
        md5(v_seed || ':' || a.id::text), v_pub
      );

      update public.applications
      set status = v_final,
          waitlist_no = case when v_draft = 'waitlisted' then a.rn - p.capacity end,
          decided_at = v_pub,
          confirm_due_at = case when v_draft = 'selected' then v_pub + make_interval(hours => p.confirm_hours) end,
          confirmed_at = case when v_final in ('confirmed', 'completed', 'no_show') then v_conf end
      where id = a.id;

      insert into public.application_events (id, application_id, from_status, to_status, actor_id, created_at)
      values (md5('application-event:' || a.id || ':1')::uuid, a.id, 'submitted', v_draft, v_op, v_pub);
      if v_final in ('confirmed', 'completed', 'no_show') then
        insert into public.application_events (id, application_id, from_status, to_status, actor_id, created_at)
        values (md5('application-event:' || a.id || ':2')::uuid, a.id, 'selected', 'confirmed', a.graduate_id, v_conf);
      end if;
      if v_final in ('completed', 'no_show') then
        insert into public.application_events (id, application_id, from_status, to_status, actor_id, created_at)
        values (md5('application-event:' || a.id || ':3')::uuid, a.id, 'confirmed', v_final, v_op, p.ends_at + interval '1 hour');
      end if;
    end loop;
  end loop;
end;
$$;

-- ═════════════ 12. 알림 몇 건 ═════════════

insert into public.notifications (
  id, user_id, type, target_id, channel, status, scheduled_at, sent_at, payload, created_at
)
-- #1: 지난 체크인 30일 뒤 체크인 리마인드
select md5('notification:reminder:1')::uuid, s.id, 'checkin_reminder',
       'checkin_reminder:' || md5('checkin:1:0')::uuid, 'email', 'sent',
       n.t - interval '5 days', n.t - interval '5 days', jsonb_build_object('cycle_days', 30), n.t - interval '5 days'
from seed_grad s
cross join seed_now n
where s.i = 1
union all
-- 상담사 주간 요약
select md5('notification:digest:' || st.counselor_no)::uuid, st.id, 'weekly_digest',
       'weekly_digest:' || to_char(n.d - (extract(isodow from n.d)::int - 1), 'IYYY-"W"IW'), 'email', 'sent',
       n.t - interval '1 day', n.t - interval '1 day',
       jsonb_build_object('urgent_count', 6, 'no_response_count', 5, 'counseling_count', 3, 'deadline_count', 2, 'task_count', 4),
       n.t - interval '1 day'
from seed_staff st
cross join seed_now n
where st.role = 'counselor'
union all
-- 관리자 월간 보고
select md5('notification:monthly')::uuid, st.id, 'monthly_report',
       'monthly_report:' || to_char(n.d - interval '1 month', 'YYYY-MM'), 'email', 'sent',
       n.t - interval '3 days', n.t - interval '3 days', '{}'::jsonb, n.t - interval '3 days'
from seed_staff st
cross join seed_now n
where st.role = 'admin';

-- ═════════════ 13. 계산 값 채우기·정리 ═════════════

-- 다음 체크인 예정 시각, 위험도(대시보드), 추천(졸업생 홈)
update public.graduates g set next_checkin_at = public.compute_next_checkin_at(g.user_id, g.status);

do $$
begin
  perform public.recompute_risk_all(now());
  perform public.refresh_recommendations_all(now());
end;
$$;

-- 시드 시각까지 예약된 알림(위험도 긴급 알림 등)은 이미 보낸 것으로 둔다. 앞으로의 알림만 대기로 남는다.
update public.notifications
set status = 'sent', sent_at = coalesce(sent_at, scheduled_at)
where status = 'pending' and scheduled_at <= now();

-- 시드가 만든 분석 이벤트는 데모 데이터로 표시한다 (성과지표에서 뺀다)
update public.events set props = props || '{"demo": true}'::jsonb where not (props ? 'demo');

drop table seed_app, seed_program, seed_note, seed_account, seed_grad, seed_dept, seed_staff, seed_list, seed_now;
