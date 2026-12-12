-- E2 권한(RLS): 설계서 "권한 매트릭스"
--
-- 원칙
-- 1. 모든 테이블에 RLS를 켠다. anon(로그인 전)에게는 아무 권한도 주지 않는다.
-- 2. 기본 권한(ALL)을 먼저 거두고, authenticated에 필요한 권한만 다시 준다. 쓰기는 컬럼 단위로 준다.
-- 3. 상태 전이 규칙이 있는 쓰기(신청 상태 변경·선발 점수 조정, 취업 확인, 프로그램 정원·일정·중지·취소,
--    체크인 제출, 관심 담기 등)는 직접 쓰기 권한을 주지 않고 RPC(security definer)로만 한다.
--    그 RPC들은 이 파일과 같은 도우미 함수(is_program_operator, is_assigned_counselor, is_admin)로 역할을 다시 확인한다.
-- 4. 매트릭스가 행 일부 컬럼만 허용하는 칸(프로그램 운영 상담사의 "이름·학과만", "희망 직무만",
--    관리자의 "집계만")은 테이블 권한을 주지 않고 security definer 함수로 그 컬럼·집계만 돌려준다.
-- 5. 매트릭스에 없는 MVP 테이블은 가장 좁게(본인 것 읽기만, 나머지는 service_role) 두고
--    "TODO(결정 필요: 권한 매트릭스 빈칸)"을 단다.
-- service_role은 bypassrls이고 기본 권한을 그대로 가진다(서버 전용).

-- ───────────── 공통: 기본 권한 거두기 + RLS 켜기 ─────────────
do $$
declare
  t text;
begin
  foreach t in array array[
    'users', 'departments', 'graduate_roster', 'graduates', 'status_history',
    'checkins', 'checkin_drafts', 'risk_scores',
    'programs', 'program_operators', 'wishlists', 'applications', 'application_events',
    'penalties', 'appeals', 'job_postings', 'recommendations',
    'counseling_sessions', 'counselor_slots', 'contacts', 'employments', 'counselor_tasks',
    'notifications', 'notification_prefs', 'notification_templates',
    'settings', 'feature_flags', 'job_runs', 'events', 'ai_calls', 'audit_logs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end;
$$;

revoke all on public.program_stats from anon, authenticated;

-- ═════════════ 권한 매트릭스: 프로필·연락처 ═════════════
-- 본인 읽기·수정 / 담당 상담사 읽기 / 운영 상담사 이름·학과만(신청자일 때, program_applicant_profiles 함수) /
-- 다른 상담사 불가 / 관리자 읽기

grant select on public.users to authenticated;
grant update (name) on public.users to authenticated;

create policy users_select_self on public.users
  for select to authenticated
  using (id = (select auth.uid()));

create policy users_select_assigned_counselor on public.users
  for select to authenticated
  using ((select public.is_assigned_counselor(id)));

create policy users_select_admin on public.users
  for select to authenticated
  using ((select public.is_admin()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 상담사·관리자 계정의 이름·이메일. 매트릭스에 없지만
-- 졸업생이 담당 상담사 이름을 봐야 하므로(가입 환영 메일, 상담 예약) 본인 담당 상담사와 직원끼리만 열어 둔다.
create policy users_select_my_counselor on public.users
  for select to authenticated
  using (id = (select g.counselor_id from public.graduates g where g.user_id = (select auth.uid())));

create policy users_select_staff_by_staff on public.users
  for select to authenticated
  using (role in ('counselor', 'admin') and (select public.is_staff()));

create policy users_update_self on public.users
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

grant select on public.graduates to authenticated;
-- 본인이 고칠 수 있는 컬럼: 연락처, 연락 선호. 학과·학위·졸업일·담당·상태·승인은 명단·상담사·RPC가 바꾼다
grant update (phone, contact_prefs) on public.graduates to authenticated;

create policy graduates_select_self on public.graduates
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy graduates_select_assigned_counselor on public.graduates
  for select to authenticated
  using ((select public.is_assigned_counselor(user_id)));

create policy graduates_select_admin on public.graduates
  for select to authenticated
  using ((select public.is_admin()));

create policy graduates_update_self on public.graduates
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ═════════════ 권한 매트릭스: 체크인 답, 마음 상태·자유 메모 ═════════════
-- 체크인 답(마음 상태 제외): 본인 읽기 / 담당 읽기 / 운영 상담사 희망 직무만(program_applicant_profiles) /
--   다른 상담사 불가 / 관리자 집계만(stats_checkins_by_dept)
-- 마음 상태·자유 메모(mood, memo): 본인 읽기 / 담당 읽기 / 나머지 전부 불가 (관리자도 불가)
-- 두 칸의 행 단위 허용 대상이 같으므로(본인·담당) checkins를 나누지 않고 행 전체를 이 둘에게만 연다.
-- 쓰기는 save_checkin_draft / submit_checkin RPC로만 한다.
-- TODO(결정 필요) 온보딩의 선택 동의 "마음 상태 공유"를 끈 졸업생의 mood를 담당 상담사에게 가릴지.
--   가린다면 mood·memo를 별도 테이블로 나눠야 한다.

grant select on public.checkins to authenticated;

create policy checkins_select_self on public.checkins
  for select to authenticated
  using (graduate_id = (select auth.uid()));

create policy checkins_select_assigned_counselor on public.checkins
  for select to authenticated
  using ((select public.is_assigned_counselor(graduate_id)));

-- ═════════════ 권한 매트릭스: 위험도와 이유 ═════════════
-- 본인 불가 / 담당 읽기 / 운영·다른 상담사 불가 / 관리자 집계만(stats_risk_by_dept)

grant select on public.risk_scores to authenticated;

create policy risk_scores_select_assigned_counselor on public.risk_scores
  for select to authenticated
  using ((select public.is_assigned_counselor(graduate_id)));

-- ═════════════ 권한 매트릭스: 상담 기록·AI 요약 ═════════════
-- 본인 불가(예약 정보만 my_counseling_sessions 함수로) / 담당 읽기·작성 / 나머지 전부 불가 (관리자도 불가)

grant select on public.counseling_sessions to authenticated;
grant insert (graduate_id, counselor_id, scheduled_at, channel, kind, status, note, ai_summary, next_action, next_due)
  on public.counseling_sessions to authenticated;
grant update (note, ai_summary, next_action, next_due) on public.counseling_sessions to authenticated;

create policy counseling_sessions_select_assigned_counselor on public.counseling_sessions
  for select to authenticated
  using ((select public.is_assigned_counselor(graduate_id)));

create policy counseling_sessions_insert_assigned_counselor on public.counseling_sessions
  for insert to authenticated
  with check (counselor_id = (select auth.uid()) and (select public.is_assigned_counselor(graduate_id)));

create policy counseling_sessions_update_assigned_counselor on public.counseling_sessions
  for update to authenticated
  using ((select public.is_assigned_counselor(graduate_id)))
  with check ((select public.is_assigned_counselor(graduate_id)));

-- ═════════════ 권한 매트릭스: 연락 시도 로그 ═════════════
-- 본인 불가 / 담당 읽기·작성 / 운영·다른 상담사 불가 / 관리자 집계만(stats_contacts_by_dept)

grant select on public.contacts to authenticated;
grant insert (graduate_id, counselor_id, channel, result) on public.contacts to authenticated;

create policy contacts_select_assigned_counselor on public.contacts
  for select to authenticated
  using ((select public.is_assigned_counselor(graduate_id)));

create policy contacts_insert_assigned_counselor on public.contacts
  for insert to authenticated
  with check (counselor_id = (select auth.uid()) and (select public.is_assigned_counselor(graduate_id)));

-- ═════════════ 권한 매트릭스: 신청 내역, 선발 점수 ═════════════
-- 신청 내역: 본인 것 읽기 / 담당 읽기 / 운영 상담사 해당 프로그램 읽기·상태 변경 / 다른 상담사 불가 / 관리자 읽기
-- 선발 점수(score, score_detail): 본인 항목별 구성 / 담당 읽기 / 운영 읽기·조정(사유 필수) / 다른 불가 / 관리자 읽기
-- 상태 변경·점수 조정은 adjust_selection·record_attendance 등 RPC로만 (사유 기록과 application_events 때문).
-- 그 RPC는 public.is_program_operator(program_id)로 운영 상담사인지 확인한다.

grant select on public.applications to authenticated;

create policy applications_select_self on public.applications
  for select to authenticated
  using (graduate_id = (select auth.uid()));

create policy applications_select_assigned_counselor on public.applications
  for select to authenticated
  using ((select public.is_assigned_counselor(graduate_id)));

create policy applications_select_program_operator on public.applications
  for select to authenticated
  using ((select public.is_program_operator(program_id)));

create policy applications_select_admin on public.applications
  for select to authenticated
  using ((select public.is_admin()));

-- 신청 상태 이력은 그 신청을 볼 수 있는 사람만 본다 (applications의 RLS를 그대로 따름)
grant select on public.application_events to authenticated;

create policy application_events_select_visible_application on public.application_events
  for select to authenticated
  using (exists (select 1 from public.applications a where a.id = application_id));

-- ═════════════ 권한 매트릭스: 경쟁률·신청 수 ═════════════
-- 모든 역할 읽기 (기업 담당자는 확장)
grant select on public.program_stats to authenticated;

-- ═════════════ 권한 매트릭스: 취업 정보 ═════════════
-- 본인 읽기·등록 / 담당 읽기·확인(verify_employment RPC) / 운영·다른 상담사 불가 / 관리자 읽기

grant select on public.employments to authenticated;
-- 등록 때 확인 컬럼(verified_by, verified_at)은 쓸 수 없다
grant insert (graduate_id, company, job_title, start_date, proof_file_url) on public.employments to authenticated;

create policy employments_select_self on public.employments
  for select to authenticated
  using (graduate_id = (select auth.uid()));

create policy employments_insert_self on public.employments
  for insert to authenticated
  with check (graduate_id = (select auth.uid()) and verified_by is null and verified_at is null);

create policy employments_select_assigned_counselor on public.employments
  for select to authenticated
  using ((select public.is_assigned_counselor(graduate_id)));

create policy employments_select_admin on public.employments
  for select to authenticated
  using ((select public.is_admin()));

-- ═════════════ 권한 매트릭스: 프로그램·공고 ═════════════
-- 본인·담당·다른 상담사 읽기 / 운영 상담사 읽기·수정 / 관리자 등록·수정·취소
-- 정원·대기 한도·일정·자격·상태(중지·취소)는 승격·알림 처리가 따라야 하므로 upsert_program / pause_program /
-- cancel_program RPC로만 바꾼다. 직접 수정은 안내 문구 컬럼만 허용한다.

grant select on public.programs to authenticated;
grant insert on public.programs to authenticated;
grant update (title, org_name, job_tags, description, location, region, employment_type) on public.programs to authenticated;

create policy programs_select_all on public.programs
  for select to authenticated
  using (true);

create policy programs_insert_admin on public.programs
  for insert to authenticated
  with check ((select public.is_admin()));

create policy programs_update_admin on public.programs
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy programs_update_operator on public.programs
  for update to authenticated
  using ((select public.is_program_operator(id)))
  with check ((select public.is_program_operator(id)));

-- 운영 상담사 지정은 관리자 기능("프로그램 운영자 지정")
grant select, insert, delete on public.program_operators to authenticated;

create policy program_operators_select_self on public.program_operators
  for select to authenticated
  using (counselor_id = (select auth.uid()));

create policy program_operators_select_admin on public.program_operators
  for select to authenticated
  using ((select public.is_admin()));

create policy program_operators_insert_admin on public.program_operators
  for insert to authenticated
  with check ((select public.is_admin()));

create policy program_operators_delete_admin on public.program_operators
  for delete to authenticated
  using ((select public.is_admin()));

grant select on public.job_postings to authenticated;
grant insert, update, delete on public.job_postings to authenticated;

create policy job_postings_select_all on public.job_postings
  for select to authenticated
  using (true);

create policy job_postings_insert_admin on public.job_postings
  for insert to authenticated
  with check ((select public.is_admin()));

create policy job_postings_update_admin on public.job_postings
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy job_postings_delete_admin on public.job_postings
  for delete to authenticated
  using ((select public.is_admin()));

-- ═════════════ 권한 매트릭스: 규칙 설정값 ═════════════
-- 본인 불가 / 상담사(담당·운영·다른) 읽기 / 관리자 수정. 바꾸면 감사 로그(아래 트리거)

grant select on public.settings to authenticated;
grant insert (key, value, description) on public.settings to authenticated;
grant update (value, description) on public.settings to authenticated;

create policy settings_select_staff on public.settings
  for select to authenticated
  using ((select public.is_staff()));

create policy settings_insert_admin on public.settings
  for insert to authenticated
  with check ((select public.is_admin()));

create policy settings_update_admin on public.settings
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ═════════════ 권한 매트릭스: 감사 로그 ═════════════
-- 관리자 읽기만. 쓰기는 log_audit 함수와 트리거(소유자 권한)로만, 수정·삭제는 아무도 못 한다.

grant select on public.audit_logs to authenticated;

create policy audit_logs_select_admin on public.audit_logs
  for select to authenticated
  using ((select public.is_admin()));

revoke update, delete, truncate on public.audit_logs from service_role;

create function public.audit_logs_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_logs_append_only';
end;
$$;

create trigger audit_logs_no_update before update or delete on public.audit_logs
  for each row execute function public.audit_logs_append_only();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function public.audit_logs_append_only();

-- ═════════════ 매트릭스에 없는 MVP 테이블 (가장 좁게) ═════════════

-- TODO(결정 필요: 권한 매트릭스 빈칸) 상태 이력: 본인 읽기만. 상담사 타임라인 노출 여부 미정
grant select on public.status_history to authenticated;
create policy status_history_select_self on public.status_history
  for select to authenticated
  using (graduate_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 체크인 임시 저장: 본인 읽기만, 쓰기는 save_checkin_draft RPC
grant select on public.checkin_drafts to authenticated;
create policy checkin_drafts_select_self on public.checkin_drafts
  for select to authenticated
  using (graduate_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 관심 담기: 본인 읽기만, 쓰기는 toggle_wishlist RPC. 집계는 program_stats
grant select on public.wishlists to authenticated;
create policy wishlists_select_self on public.wishlists
  for select to authenticated
  using (graduate_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 불참 제한: 본인 읽기만. 담당·운영 상담사 열람 여부 미정
grant select on public.penalties to authenticated;
create policy penalties_select_self on public.penalties
  for select to authenticated
  using (graduate_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 이의 신청: 본인 읽기만, 제출은 submit_appeal, 답변은 answer_appeal
grant select on public.appeals to authenticated;
create policy appeals_select_self on public.appeals
  for select to authenticated
  using (graduate_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 추천: 본인 읽기만, 클릭·관심 없음은 RPC
grant select on public.recommendations to authenticated;
create policy recommendations_select_self on public.recommendations
  for select to authenticated
  using (graduate_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 상담 슬롯: 상담사 본인 슬롯 읽기만. 졸업생에게 빈 슬롯을 보여 주는 범위
--   (같은 상담사 우선, 담당이 없으면 전체)는 정해지면 정책을 더한다. 열기·닫기는 open_slots / close_slot RPC
grant select on public.counselor_slots to authenticated;
create policy counselor_slots_select_own on public.counselor_slots
  for select to authenticated
  using (counselor_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 상담사 할 일: 상담사 본인 것 읽기만, 완료는 complete_task RPC
grant select on public.counselor_tasks to authenticated;
create policy counselor_tasks_select_own on public.counselor_tasks
  for select to authenticated
  using (counselor_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 알림: 본인 읽기만, 읽음 처리는 mark_notifications_read RPC
grant select on public.notifications to authenticated;
create policy notifications_select_self on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 알림 수신 설정: 본인 읽기만, 변경은 update_notification_prefs RPC
grant select on public.notification_prefs to authenticated;
create policy notification_prefs_select_self on public.notification_prefs
  for select to authenticated
  using (user_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) AI 호출 기록: 본인 읽기만 (하루 한도 표시용)
grant select on public.ai_calls to authenticated;
create policy ai_calls_select_self on public.ai_calls
  for select to authenticated
  using (user_id = (select auth.uid()));

-- TODO(결정 필요: 권한 매트릭스 빈칸) 아래 테이블은 정책이 없어 service_role(서버)만 접근한다.
--   graduate_roster(졸업생 명단: import_roster_rows 함수로 관리자 업로드), departments(학과별 기본 상담사),
--   notification_templates, feature_flags(기능 스위치), job_runs(예약 작업 이력), events(분석 이벤트).
--   관리자 시스템 메뉴(E19)·운영 탭(E26)을 만들 때 관리자 정책을 더한다.

-- ═════════════ 행 일부만 허용하는 칸을 위한 함수 ═════════════

-- 프로그램 운영 상담사: 자기 프로그램 신청자의 이름·학과(프로필 칸)와 희망 직무(체크인 칸)만
create function public.program_applicant_profiles(p_program_id uuid)
returns table (graduate_id uuid, name text, dept text, desired_jobs text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_program_operator(p_program_id) then
    raise exception 'forbidden';
  end if;
  return query
  select
    a.graduate_id,
    u.name,
    g.dept,
    (
      select c.desired_jobs
      from public.checkins c
      where c.graduate_id = a.graduate_id
      order by c.created_at desc
      limit 1
    )
  from public.applications a
  join public.graduates g on g.user_id = a.graduate_id
  join public.users u on u.id = a.graduate_id
  where a.program_id = p_program_id;
end;
$$;

-- 졸업생 본인: 내 상담 예약 (상담 기록·AI 요약 컬럼은 빼고)
create function public.my_counseling_sessions()
returns table (
  id uuid,
  counselor_id uuid,
  counselor_name text,
  scheduled_at timestamptz,
  channel text,
  kind text,
  status text,
  question text
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.counselor_id, u.name, s.scheduled_at, s.channel, s.kind, s.status, s.question
  from public.counseling_sessions s
  left join public.users u on u.id = s.counselor_id
  where s.graduate_id = auth.uid()
  order by s.scheduled_at desc nulls last
$$;

-- 관리자 "집계만": 학과별 체크인 집계 (마음 상태 제외)
create function public.stats_checkins_by_dept()
returns table (dept text, graduates bigint, checkins bigint, responded_graduates bigint, last_checkin_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return query
  select
    g.dept,
    count(distinct g.user_id),
    count(c.id),
    count(distinct c.graduate_id),
    max(c.created_at)
  from public.graduates g
  left join public.checkins c on c.graduate_id = g.user_id
  group by g.dept
  order by g.dept;
end;
$$;

-- 관리자 "집계만": 학과별 위험도 등급 분포
create function public.stats_risk_by_dept()
returns table (dept text, level text, graduates bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return query
  select g.dept, r.level, count(*)
  from public.risk_scores r
  join public.graduates g on g.user_id = r.graduate_id
  group by g.dept, r.level
  order by g.dept, r.level;
end;
$$;

-- 관리자 "집계만": 학과별 연락 시도 결과
create function public.stats_contacts_by_dept()
returns table (dept text, result text, contacts bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return query
  select g.dept, c.result, count(*)
  from public.contacts c
  join public.graduates g on g.user_id = c.graduate_id
  group by g.dept, c.result
  order by g.dept, c.result;
end;
$$;

-- ═════════════ 감사 로그 자동 기록 ═════════════
-- 규칙 값 변경, 기능 스위치 변경, 권한 변경(역할·비활성화)을 남긴다.

create function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target text;
  v_detail jsonb;
begin
  if tg_table_name = 'settings' then
    v_target := new.key;
    v_detail := jsonb_build_object('old', case when tg_op = 'UPDATE' then old.value end, 'new', new.value);
  elsif tg_table_name = 'feature_flags' then
    v_target := new.name;
    v_detail := jsonb_build_object('old', case when tg_op = 'UPDATE' then old.enabled end, 'new', new.enabled);
  elsif tg_table_name = 'users' then
    if new.role is not distinct from old.role and new.is_active is not distinct from old.is_active then
      return null;
    end if;
    v_target := new.id::text;
    v_detail := jsonb_build_object(
      'old', jsonb_build_object('role', old.role, 'is_active', old.is_active),
      'new', jsonb_build_object('role', new.role, 'is_active', new.is_active)
    );
  end if;
  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (auth.uid(), tg_table_name || '_' || lower(tg_op), v_target, v_detail);
  return null;
end;
$$;

-- updated_by / updated_at은 클라이언트가 보낸 값과 상관없이 호출자와 현재 시각으로 채운다
create function public.stamp_updated_by()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;

create trigger settings_stamp before insert or update on public.settings
  for each row execute function public.stamp_updated_by();
create trigger settings_audit after insert or update on public.settings
  for each row execute function public.audit_row_change();
create trigger feature_flags_stamp before insert or update on public.feature_flags
  for each row execute function public.stamp_updated_by();
create trigger feature_flags_audit after insert or update on public.feature_flags
  for each row execute function public.audit_row_change();
create trigger users_audit_role after update of role, is_active on public.users
  for each row execute function public.audit_row_change();

-- ═════════════ 함수 실행 권한 ═════════════
-- 함수는 기본으로 PUBLIC에 실행 권한이 있으므로 모두 거두고 필요한 것만 authenticated에 준다.
revoke execute on all functions in schema public from public, anon, authenticated;

-- RLS 정책이 부르는 도우미 (정책은 호출자 권한으로 평가되므로 실행 권한이 필요)
grant execute on function
  public.current_user_role(),
  public.is_admin(),
  public.is_counselor(),
  public.is_staff(),
  public.is_assigned_counselor(uuid),
  public.is_program_operator(uuid),
  public.is_applicant_of_my_program(uuid)
to authenticated;

-- 클라이언트가 부르는 함수 (안에서 역할을 다시 확인)
grant execute on function
  public.log_audit(text, text, jsonb),
  public.program_applicant_profiles(uuid),
  public.my_counseling_sessions(),
  public.stats_checkins_by_dept(),
  public.stats_risk_by_dept(),
  public.stats_contacts_by_dept(),
  public.mask_email(text)
to authenticated;
