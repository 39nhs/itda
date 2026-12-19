-- 꺼 둔 확장 기능은 화면뿐 아니라 DB 함수도 막는다.
-- 20261219002000은 메뉴와 주소만 막아서, 로그인한 사용자가 RPC를 직접 부르면 스위치가 꺼져 있어도 동작했다
-- (Gemini 검수 지적). 함수마다 스위치 확인을 넣는 대신, 스위치가 꺼지면 그 기능 함수의 실행 권한을
-- authenticated에서 거두고, 켜지면 돌려준다.
-- 넣지 않은 것: RLS 정책이 쓰는 보조 함수(is_partner 등), 예약 작업 함수(service_role),
-- 상태만 읽는 함수(mentoring_status, staff_mentoring_overview: 화면이 꺼짐 안내를 보이는 데 쓴다),
-- 스위치와 상관없는 "내 진행"(weekly_goals, cheer, my_progress).

create table public.feature_gated_functions (
  fn regprocedure primary key,
  flag text not null references public.feature_flags (name) on delete cascade
);
alter table public.feature_gated_functions enable row level security;
revoke all on public.feature_gated_functions from public, anon, authenticated;

insert into public.feature_gated_functions (flag, fn) values
  ('study_groups', 'public.create_study_group(jsonb)'),
  ('study_groups', 'public.join_study_group(uuid, jsonb)'),
  ('study_groups', 'public.decide_study_join(uuid, uuid, boolean)'),
  ('study_groups', 'public.leave_study_group(uuid)'),
  ('study_groups', 'public.update_study_profile(uuid, jsonb)'),
  ('study_groups', 'public.check_in_study_group(uuid, text)'),
  ('study_groups', 'public.vote_study_group(uuid, text)'),
  ('study_groups', 'public.my_study_groups()'),
  ('study_groups', 'public.list_study_groups(text)'),
  ('study_groups', 'public.suggest_study_groups(int)'),
  ('study_groups', 'public.study_group_detail(uuid)'),
  ('study_groups', 'public.staff_study_groups()'),
  ('partners', 'public.partner_touch_login()'),
  ('partners', 'public.partner_overview()'),
  ('partners', 'public.partner_save_posting(jsonb)'),
  ('partners', 'public.partner_withdraw_posting(uuid)'),
  ('partners', 'public.partner_posting_applicants(uuid)'),
  ('partners', 'public.partner_set_doc_result(uuid, text)'),
  ('partners', 'public.partner_reveal_contact(uuid)'),
  ('partners', 'public.partner_add_interview_slot(uuid, timestamptz, timestamptz, text, int)'),
  ('partners', 'public.partner_delete_interview_slot(uuid)'),
  ('partners', 'public.partner_request_interview_choice(uuid)'),
  ('partners', 'public.partner_set_final_result(uuid, text, text)'),
  ('partners', 'public.partner_report_outcome(uuid, text, boolean)'),
  ('partners', 'public.set_partner_consent(uuid, boolean)'),
  ('partners', 'public.my_partner_application(uuid)'),
  ('partners', 'public.choose_partner_interview_slot(uuid, uuid)'),
  ('partners', 'public.upsert_partner(jsonb)'),
  ('partners', 'public.set_partner_user(uuid, uuid)'),
  ('partners', 'public.unlock_partner_user(uuid)'),
  ('partners', 'public.list_partners()'),
  ('partners', 'public.admin_partner_postings(text)'),
  ('partners', 'public.review_partner_posting(uuid, text, text, jsonb)'),
  ('mentoring', 'public.register_mentor(jsonb)'),
  ('mentoring', 'public.set_mentor_accepting(boolean)'),
  ('mentoring', 'public.mentor_recommendations(int)'),
  ('mentoring', 'public.mentor_profile(uuid)'),
  ('mentoring', 'public.request_mentor(uuid, text, text[])'),
  ('mentoring', 'public.my_mentor_requests()'),
  ('mentoring', 'public.respond_mentor_request(uuid, boolean)'),
  ('mentoring', 'public.cancel_mentor_request(uuid)'),
  ('mentoring', 'public.propose_mentor_slots(uuid, timestamptz[])'),
  ('mentoring', 'public.choose_mentor_slot(uuid, timestamptz)'),
  ('mentoring', 'public.submit_mentor_review(uuid, int[], text)'),
  ('mentoring', 'public.report_mentor_match(uuid, text, text, text)'),
  ('mentoring', 'public.mentor_activity_certificate(int, int)'),
  ('mentoring', 'public.invite_mentor(text)'),
  ('mentoring', 'public.review_mentor(uuid, boolean, text)'),
  ('mentoring', 'public.resolve_mentor_report(uuid, text, text)');

-- 스위치 상태대로 실행 권한을 맞춘다. 다시 불러도 결과가 같다. 반환: 맞춘 함수 수
create function public.apply_feature_gates()
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select g.fn, coalesce(f.enabled, false) as enabled
      from public.feature_gated_functions g
      left join public.feature_flags f on f.name = g.flag
  loop
    execute format('%s execute on function %s %s authenticated',
      case when r.enabled then 'grant' else 'revoke' end, r.fn, case when r.enabled then 'to' else 'from' end);
    n := n + 1;
  end loop;
  return n;
end;
$$;

create function public.feature_flags_apply_gates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.apply_feature_gates();
  return null;
end;
$$;

create trigger feature_flags_apply_gates after insert or update of enabled on public.feature_flags
  for each statement execute function public.feature_flags_apply_gates();

revoke all on function public.apply_feature_gates(), public.feature_flags_apply_gates() from public, anon, authenticated;

select public.apply_feature_gates();
