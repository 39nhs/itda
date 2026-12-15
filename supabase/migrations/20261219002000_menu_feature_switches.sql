-- 메뉴와 화면을 함께 여닫는 기능 스위치 ("잇다 기능 정리와 로컬 AI 설계" 남는 기능).
-- 5분 발표에 쓰지 않는 확장은 꺼 두고, 관리자가 /staff/system에서 켠다. 데이터와 코드는 그대로 남는다.
--   study_groups      : 스터디 그룹 (/groups, /staff/groups)
--   partners          : 협력 기업 포털과 관리 화면 (/partner/*, /staff/partners)
--   outcome_report    : 성과 분석 보고서 (/staff/outcome-report)
--   integrations_page : 외부 연동 상태 (/staff/integrations)
--   mentoring         : 이미 있음 (20261218004000 확장 X12)
insert into public.feature_flags (name, enabled) values
  ('study_groups', false),
  ('partners', false),
  ('outcome_report', false),
  ('integrations_page', false)
on conflict (name) do nothing;

-- 메뉴에 보일 기능 중 켜진 것. 로그인한 사람은 누구나 읽는다(이름만, 다른 스위치는 알려 주지 않는다).
-- 목록은 lib/features/menu.ts의 MENU_FEATURES와 같아야 한다 (tests/db/menu-features.test.ts가 확인).
create function public.open_menu_features()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(f.name order by f.name), '{}')
  from public.feature_flags f
  where f.enabled
    and f.name in ('mentoring', 'study_groups', 'partners', 'outcome_report', 'integrations_page')
$$;

revoke all on function public.open_menu_features() from public, anon, authenticated;
grant execute on function public.open_menu_features() to authenticated;
