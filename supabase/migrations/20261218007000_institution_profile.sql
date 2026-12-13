-- 기관 설정 (확장 X13 "다른 대학 적용"): 학교마다 다른 값을 settings 한 줄로 모은다.
--
-- settings 'institution.profile' (관리자가 시스템 메뉴 > 규칙 설정값에서 고친다. update_setting은 같은 키 묶음만 받는다)
--   name                학교 이름 (예: "OO대학교"). 비우면 화면에 학교 이름을 넣지 않는다
--   name_en             영어 이름 (영어 화면용)
--   logo_url            로고 주소 (/로 시작하는 public 경로 또는 https 주소). 비우면 로고 없음
--   career_center       진로취업 부서: {name, name_en, phone, email, url, hours}
--   departments         학과 표시 순서 (명단 업로드의 dept 값과 같은 이름). 성과 분석 보고서의 학과 순서에만 쓴다.
--                       학과 자체(이름·기본 담당 상담사)는 departments 표가 원본이다
--   semester_starts     학기 시작일 "MM-DD" 목록 (한국 날짜). 성과 분석 보고서의 학기 단위에 쓴다
-- 값이 없을 때는 환경변수(INSTITUTION_*)와 코드 기본값을 쓴다 (lib/institution.ts). 우선순위: settings > 환경변수 > 기본값.
-- 학생상담센터·위기 연락처는 이미 있는 설정을 그대로 쓴다: students.counseling_center, crisis.help_contacts.
--
-- 읽기: settings는 상담사·관리자만 읽을 수 있으므로(RLS), 로그인 전 화면(랜딩·로그인)에서도 쓰는 공개 값만
-- institution_profile()로 돌려준다. 학교 이름·로고·부서 연락처는 원래 공개된 정보다.
-- 이름(함수·설정 키)은 임의로 정했다.

insert into public.settings (key, value, description) values
  ('institution.profile', '{
     "name": "",
     "name_en": "",
     "logo_url": "",
     "career_center": {"name": "", "name_en": "", "phone": "", "email": "", "url": "", "hours": ""},
     "departments": [],
     "semester_starts": ["03-01", "09-01"]
   }'::jsonb,
   '기관 설정 (다른 대학 적용, docs/adopt-another-university.md). 학교 이름·영어 이름·로고·진로취업 부서 연락처·학과 목록·학기 시작일(MM-DD). 빈 값이면 환경변수 INSTITUTION_*를 쓴다')
on conflict (key) do nothing;

-- 공개 기관 정보 (로그인 없이 부를 수 있다). 모르는 키는 빼고 정해진 모양으로만 돌려준다.
create function public.institution_profile()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select coalesce(
      (select value from public.settings where key = 'institution.profile' and jsonb_typeof(value) = 'object'),
      '{}'::jsonb
    ) as v
  )
  select jsonb_build_object(
    'name', coalesce(s.v ->> 'name', ''),
    'name_en', coalesce(s.v ->> 'name_en', ''),
    'logo_url', coalesce(s.v ->> 'logo_url', ''),
    'career_center', case when jsonb_typeof(s.v -> 'career_center') = 'object'
                          then s.v -> 'career_center' else '{}'::jsonb end,
    'departments', case when jsonb_typeof(s.v -> 'departments') = 'array'
                        then s.v -> 'departments' else '[]'::jsonb end,
    'semester_starts', case when jsonb_typeof(s.v -> 'semester_starts') = 'array'
                            then s.v -> 'semester_starts' else '[]'::jsonb end
  )
  from s
$$;

revoke all on function public.institution_profile() from public;
grant execute on function public.institution_profile() to anon, authenticated;
