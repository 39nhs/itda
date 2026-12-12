-- 졸업생 쪽 백엔드 (계획서 E4 체크인, E5 위험도, E15 맞춤 추천, E23 상태·할 일, E24 위기 대응의 DB 부분)
--
-- 함수 (클라이언트 = authenticated, 예약 작업 = service_role)
--   save_checkin_draft(answers jsonb) → jsonb                         클라이언트: 체크인 중간 저장
--   submit_checkin(answers jsonb) → jsonb                             클라이언트: 체크인 제출 → 상태 → 위기 → 위험도 → 추천
--   dismiss_recommendation(item_type text, item_id uuid) → jsonb      클라이언트: "관심 없음"
--   track_recommendation(item_type text, item_id uuid, action text)   클라이언트: 추천 노출·클릭 기록 (이름 임의)
--   refuse_contact(graduate_id uuid default null) → jsonb             클라이언트: 연락 거부 → 종결 (이름 임의)
--   recompute_risk(graduate_id uuid) → jsonb                          내부·service_role: 한 명 (다른 RPC는 이것을 부른다)
--   recompute_risk_at(graduate_id uuid, now timestamptz) → jsonb      같은 계산을 정한 시각으로 (테스트·재처리용)
--   recompute_risk_all(now timestamptz default now()) → int           예약 작업 recompute_risk (매일 03:00)
--   refresh_recommendations(graduate_id uuid) → jsonb                 내부·service_role: 한 명
--   refresh_recommendations_at(graduate_id uuid, now timestamptz)     같은 계산을 정한 시각으로
--   refresh_recommendations_all(now timestamptz default now()) → int  예약 작업 refresh_recommendations (매일 04:00)
--   update_lifecycle(now timestamptz) → int                           예약 작업 update_lifecycle (매일 03:30)
--
-- 기준 구현: lib/scoring/risk.ts(computeRisk), lib/scoring/recommend.ts(recommend, pickHomeRecommendations,
-- recommendationReason). 같은 입력에 같은 결과를 내는지 tests/db/risk-*.test.ts, recommend-*.test.ts가 확인한다.
-- 코드 ↔ 라벨은 lib/codes.ts, SQL 쪽은 public.code_label.
--
-- 오류는 메시지에 코드만 넣는다: not_authenticated, forbidden, not_registered, invalid_answer(detail = 문항 키),
--   invalid_input, not_found, invalid_transition(detail = 'from->to').

-- ═════════════════════════════ 0. 스키마 추가 ═════════════════════════════

-- 추가(임의): 다음 체크인 예정 시각. 상태와 마지막 체크인 답으로 정한다(30일, 휴식 60일, 군 복무·해외 체류 90일).
-- send_checkin_reminders(E17)는 이 값이 지난 졸업생에게 리마인드를 보낸다. 취업 확인 대기·취업·종결·초대됨은 null.
alter table public.graduates add column next_checkin_at timestamptz;
create index graduates_next_checkin_idx on public.graduates (next_checkin_at) where next_checkin_at is not null;

-- 관리자 큐: 담당 상담사도 학과 기본 상담사도 없으면 counselor_id가 비어 있는 할 일로 만들고 관리자가 본다.
alter table public.counselor_tasks alter column counselor_id drop not null;
create policy counselor_tasks_select_admin_queue on public.counselor_tasks
  for select to authenticated
  using (counselor_id is null and (select public.is_admin()));

-- 추천: 규칙 점수 순위와 홈 노출, 노출 기록
alter table public.recommendations
  add column rank int, -- 추가(임의): 추천순 순위(1부터). 지금 추천 대상이 아니면 null
  add column home_rank smallint, -- 추가(임의): 홈 추천 3개 안의 순서. 아니면 null
  add column factors jsonb not null default '[]'::jsonb, -- 추가(임의): 점수 요소 [{code, points, values}]
  add column reason_source text not null default 'template' check (reason_source in ('template', 'ai')), -- 추가(임의)
  add column viewed_at timestamptz, -- 추가(임의): 처음 노출된 시각
  add column updated_at timestamptz not null default now(); -- 추가(임의)
create index recommendations_rank_idx on public.recommendations (graduate_id, rank) where rank is not null;

-- 위기 신호 (설계서 "위기 대응 프로토콜"). 추가 테이블(임의).
-- excerpt에는 자유 입력 중 위기 표현이 들어간 문장만 둔다. 담당 상담사만 읽는다(마음 상태·메모와 같은 칸, 관리자 불가).
create table public.crisis_signals (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  checkin_id uuid not null unique references public.checkins (id) on delete cascade,
  -- mood(마음 상태 1) / keyword(자유 입력 위기 표현)
  sources text[] not null check (cardinality(sources) > 0 and sources <@ array['mood', 'keyword']::text[]),
  matched_keywords text[] not null default '{}',
  excerpt text,
  counselor_id uuid references public.users (id) on delete set null, -- 알림 받은 담당. null이면 관리자 큐
  task_id uuid references public.counselor_tasks (id) on delete set null, -- 위기 연락 할 일. 완료되면 위기 신호 닫힘
  after_hours boolean not null, -- 영업시간 밖 신호 (다음 영업일 오전 기한)
  created_at timestamptz not null default now()
);
create index crisis_signals_graduate_idx on public.crisis_signals (graduate_id, created_at desc);
create index crisis_signals_task_idx on public.crisis_signals (task_id);

alter table public.crisis_signals enable row level security;
revoke all on table public.crisis_signals from anon, authenticated;
grant select on public.crisis_signals to authenticated;
create policy crisis_signals_select_assigned_counselor on public.crisis_signals
  for select to authenticated
  using ((select public.is_assigned_counselor(graduate_id)));

-- 규칙 설정값 (숫자를 코드에 박지 않는다). 설계서에 숫자가 없는 값은 "임의 값".
insert into public.settings (key, value, description) values
  ('risk.pause', '{"statuses": ["military", "abroad"], "items": ["unemployed"]}'::jsonb,
   '군 복무·해외 체류(체크인 답) 중 멈추는 경과 기간 점수 항목. unemployed(미취업 기간), no_response(무응답). lib/scoring RISK_DEFAULTS와 같음'),
  ('recommend.weights', '{
     "job_tag_points": 30, "job_tag_max": 60, "stage": 20, "need": 15, "region": 10,
     "employment_type": 5, "relaxed": 5, "closing_soon": 5, "closing_soon_days": 7, "dismissed": -20,
     "relaxed_below": 1, "home_limit": 3, "home_max_job_postings": 1, "reason_max_factors": 2
   }'::jsonb,
   '맞춤 추천 배점 (설계서 맞춤 추천 로직). reason_max_factors(템플릿 이유 문장에 넣는 요소 수)는 임의 값'),
  ('recommend.stage_kinds', '{
     "exploring": ["camp"], "documents": ["training"], "applying": ["job_referral", "job_posting"],
     "interviewing": ["job_referral", "job_posting"], "awaiting_result": []
   }'::jsonb,
   '준비 단계 → 맞는 추천 유형 (체크인 문항 표 3번). 최종 결과 대기는 매핑 없음(임의)'),
  ('recommend.need_kinds', '{
     "counseling": ["camp"], "document_review": ["training"], "interview_practice": ["training"],
     "job_training": ["training"], "job_info": ["job_referral", "job_posting"],
     "internship": ["internship", "field_practice"], "wellbeing": [], "unsure": ["camp"]
   }'::jsonb,
   '필요한 도움 → 맞는 추천 유형 (임의 값: 설계서에 매핑 없음)'),
  ('lifecycle.interview_followup_days', '14'::jsonb, '면접 중으로 바뀐 지 며칠 뒤 결과를 묻는지'),
  ('lifecycle.employed_close_months', '6'::jsonb, '취업 확인 몇 개월 뒤 사후관리 종료(종결)'),
  ('checkin.dedupe_seconds', '60'::jsonb, '같은 답의 체크인을 이 시간(초) 안에 다시 보내면 새로 저장하지 않음 (임의 값: 연타 방지)'),
  ('crisis.mood_max', '1'::jsonb, '마음 상태가 이 값 이하이면 위기 신호'),
  ('crisis.business_hours', '{"start": "09:00", "end": "18:00", "weekdays": [1, 2, 3, 4, 5], "next_day_due": "12:00", "tz": "Asia/Seoul"}'::jsonb,
   '위기 연락 기한 계산용 영업시간 (임의 값). 안이면 그날 영업 종료, 밖이면 다음 영업일 next_day_due. 공휴일은 아직 고려하지 않음'),
  ('crisis.help_contacts', '[
     {"name": "자살예방상담전화", "phone": "109"},
     {"name": "정신건강위기상담전화", "phone": "1577-0199"},
     {"name": "교내 학생상담센터", "phone": null}
   ]'::jsonb,
   '체크인 완료 화면 도움 연락처 카드. TODO(결정 필요) 교내 학생상담센터 부서명·연락처는 진로취업지원팀에 확인')
on conflict (key) do nothing;

-- ═════════════════════════════ 1. 코드 라벨 ═════════════════════════════

-- DB 코드 → 설계서 한국어 라벨 (lib/codes.ts와 같음, tests/db/checkin-validation.test.ts가 확인).
-- 체크인 답 검증과 추천 이유 문장에 쓴다. 모르는 코드면 null.
create function public.code_label(p_kind text, p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '{
    "checkin_status": {
      "job_seeking": "구직 중", "exam_prep": "취업 준비(시험·자격증)", "public_sector_prep": "공무원·공기업 준비",
      "further_study": "진학 준비", "startup_freelance": "창업·프리랜서", "military": "군 복무 중",
      "abroad": "해외 체류", "resting": "잠시 쉬는 중", "employed": "취업했어요",
      "employed_job_changing": "취업했지만 이직 준비 중"
    },
    "job": {
      "office": "경영·사무", "planning": "기획", "marketing": "마케팅", "sales": "영업", "it": "IT·개발",
      "design": "디자인", "production": "생산·제조", "research": "연구개발", "education": "교육",
      "healthcare": "보건·의료", "media": "미디어·문화", "public_service": "공공·복지"
    },
    "desired_region": {"daegu_gyeongbuk": "대구·경북", "capital": "수도권", "other": "기타 지역", "any": "무관"},
    "desired_employment_type": {"full_time": "정규직", "contract": "계약직", "intern": "인턴", "any": "무관"},
    "checkin_stage": {
      "exploring": "방향 탐색", "documents": "서류 준비", "applying": "지원 중",
      "interviewing": "면접 진행 중", "awaiting_result": "최종 결과 대기"
    },
    "checkin_need": {
      "counseling": "진로 상담", "document_review": "서류 첨삭", "interview_practice": "면접 연습",
      "job_training": "직무 교육", "job_info": "채용 정보", "internship": "인턴십·일경험",
      "wellbeing": "생활·심리 지원", "unsure": "아직 모르겠어요"
    },
    "contact_channel_pref": {"email": "메일", "phone": "전화"},
    "contact_time": {"morning": "오전 (9~12시)", "afternoon": "오후 (12~18시)", "evening": "저녁 (18~21시)", "any": "무관"},
    "degree": {"bachelor": "학사", "master": "석사", "doctor": "박사"}
  }'::jsonb -> p_kind ->> p_code
$$;

-- ═════════════════════════════ 2. scoring 공통 (lib/scoring/common.ts) ═════════════════════════════

-- monthsBetween: from부터 to까지 지난 달 수(내림), 한국 시간 달력 기준. from이 null이면 null
create function public.scoring_months_between(p_from date, p_to timestamptz)
returns int
language sql
stable
set search_path = ''
as $$
  select case
    when x.m > 0 and extract(day from x.b) < extract(day from x.a) then x.m - 1
    when x.m < 0 and extract(day from x.b) > extract(day from x.a) then x.m + 1
    else x.m
  end
  from (
    select p_from as a, (p_to at time zone 'Asia/Seoul')::date as b,
      ((extract(year from (p_to at time zone 'Asia/Seoul')) - extract(year from p_from)) * 12
        + extract(month from (p_to at time zone 'Asia/Seoul')) - extract(month from p_from))::int as m
  ) x
$$;

-- checkEligibility: programs.eligibility 판정. 불통과 항목 목록(grad_year, grad_within, dept, degree)
-- 졸업일이 없으면 졸업 연도·기간 조건은 불통과 (TS에서 빈 문자열 날짜가 NaN이 되는 것과 같은 결과)
create function public.scoring_eligibility_failures(
  p_dept text, p_degree text, p_grad_date date, p_eligibility jsonb, p_now timestamptz
) returns text[]
language plpgsql
stable
set search_path = ''
as $$
declare
  e jsonb := coalesce(p_eligibility, '{}'::jsonb);
  f text[] := '{}';
begin
  if jsonb_typeof(e -> 'grad_years') = 'array' and jsonb_array_length(e -> 'grad_years') > 0 then
    if p_grad_date is null or not exists (
      select 1 from jsonb_array_elements_text(e -> 'grad_years') y where y::int = extract(year from p_grad_date)::int
    ) then
      f := f || 'grad_year'::text;
    end if;
  end if;
  if jsonb_typeof(e -> 'grad_within_months') = 'number' then
    if p_grad_date is null
       or public.scoring_months_between(p_grad_date, p_now) > (e ->> 'grad_within_months')::numeric then
      f := f || 'grad_within'::text;
    end if;
  end if;
  if jsonb_typeof(e -> 'depts') = 'array' and jsonb_array_length(e -> 'depts') > 0 then
    if not exists (select 1 from jsonb_array_elements_text(e -> 'depts') d where d = coalesce(p_dept, '')) then
      f := f || 'dept'::text;
    end if;
  end if;
  if jsonb_typeof(e -> 'degrees') = 'array' and jsonb_array_length(e -> 'degrees') > 0 then
    if not exists (select 1 from jsonb_array_elements_text(e -> 'degrees') d where d = coalesce(p_degree, '')) then
      f := f || 'degree'::text;
    end if;
  end if;
  return f;
end;
$$;

-- periodsOverlap: 닫힌 구간. 끝이 없으면 시작 한 시점, 시작이 없으면 겹치지 않음
create function public.scoring_periods_overlap(
  p_a_start timestamptz, p_a_end timestamptz, p_b_start timestamptz, p_b_end timestamptz
) returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_a_start is not null and p_b_start is not null
    and p_a_start <= coalesce(p_b_end, p_b_start)
    and p_b_start <= coalesce(p_a_end, p_a_start)
$$;

-- ═════════════════════════════ 3. 상태 라이프사이클 (E23) ═════════════════════════════

-- 설계서 "졸업생 상태 라이프사이클" 전이표. 같은 상태로는 언제나 가능(변화 없음).
--   초대됨 → 활동 중(첫 체크인)
--   활동 중 → 휴식("쉬는 중") / 면접 중 / 연락 끊김(60일 무응답)
--   휴식 → 활동 중(재개, 구직 상태 선택)
--   면접 중 → 취업 확인 대기(최종 합격) / 활동 중(불합격)
--   연락 끊김 → 활동 중(체크인 응답)
--   취업 확인 대기 → 취업(상담사 확인) / 반려 → 이전 상태(초대됨·활동 중·휴식·면접 중·연락 끊김)
--   취업 → 종결(6개월 사후관리 종료) / 활동 중(퇴사)
--   종결 → 활동 중(본인이 다시 로그인해 체크인, "재가입")
--   어느 상태든 → 종결(연락 거부, 진학·창업 확인), 취업 확인 대기(취업 소식 등록 report_employment.
--     취업 중 이직·종결 뒤 다시 로그인해 등록하는 경우도 있어 모든 상태에서 허용)
create function public.is_valid_status_transition(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_from is not distinct from p_to
    or p_from is null
    or p_to = 'closed'
    or p_to = 'pending_employment'
    or (p_from, p_to) in (
      ('invited', 'active'),
      ('active', 'resting'), ('active', 'interviewing'), ('active', 'lost_contact'),
      ('resting', 'active'),
      ('interviewing', 'active'),
      ('lost_contact', 'active'),
      ('pending_employment', 'employed'), ('pending_employment', 'invited'), ('pending_employment', 'active'),
      ('pending_employment', 'resting'), ('pending_employment', 'interviewing'), ('pending_employment', 'lost_contact'),
      ('employed', 'active'),
      ('closed', 'active')
    )
$$;

-- 체크인 주기(일): 휴식 60일, 군 복무·해외 체류 90일, 나머지 30일 (settings reminder.*)
create function public.checkin_cycle_days(p_graduate_status text, p_checkin_status text)
returns int
language sql
stable
set search_path = ''
as $$
  select case
    when p_graduate_status = 'resting' or p_checkin_status = 'resting'
      then coalesce((public.get_setting('reminder.resting_days'))::text::int, 60)
    when p_checkin_status in ('military', 'abroad')
      then coalesce((public.get_setting('reminder.long_cycle_days'))::text::int, 90)
    else coalesce((public.get_setting('reminder.checkin_days'))::text::int, 30)
  end
$$;

-- 다음 체크인 예정 시각. 리마인드를 보내지 않는 상태(초대됨·취업 확인 대기·취업·종결)는 null
create function public.compute_next_checkin_at(p_graduate_id uuid, p_status text)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_base timestamptz;
  v_checkin_status text;
begin
  if p_status not in ('active', 'resting', 'interviewing', 'lost_contact') then
    return null;
  end if;
  select c.created_at, c.status into v_base, v_checkin_status
  from public.checkins c where c.graduate_id = p_graduate_id
  order by c.created_at desc limit 1;
  if v_base is null then
    select coalesce(g.consent_at, g.created_at) into v_base from public.graduates g where g.user_id = p_graduate_id;
  end if;
  return v_base + make_interval(days => public.checkin_cycle_days(p_status, v_checkin_status));
end;
$$;

-- 전이표 검사 + 다음 체크인 시각. 데이터 정리용으로만 set_config('itda.skip_status_transition_check', 'on', true)로 끌 수 있다.
create function public.graduates_before_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('itda.skip_status_transition_check', true), '') <> 'on'
     and not public.is_valid_status_transition(old.status, new.status) then
    raise exception 'invalid_transition' using detail = old.status || '->' || new.status;
  end if;
  new.next_checkin_at := public.compute_next_checkin_at(new.user_id, new.status);
  return new;
end;
$$;

create trigger graduates_status_transition before update of status on public.graduates
  for each row when (old.status is distinct from new.status)
  execute function public.graduates_before_status_change();

-- 종결: 알림 전부 중단(예약 알림 건너뜀), 상담사 대시보드에서 제외(위험도 행 삭제)
create function public.graduates_after_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.notifications set status = 'skipped' where user_id = new.user_id and status = 'pending';
  delete from public.risk_scores where graduate_id = new.user_id;
  return null;
end;
$$;

create trigger graduates_closed after update of status on public.graduates
  for each row when (new.status = 'closed' and old.status is distinct from 'closed')
  execute function public.graduates_after_closed();

-- 연락 거부(notification_prefs의 'all' 스위치를 끔) → 어느 상태에서든 종결.
-- update_notification_prefs(E17)가 'all'을 꺼도 같은 트리거로 종결된다.
create function public.notification_prefs_contact_refusal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.graduates set status = 'closed' where user_id = new.user_id and status <> 'closed';
  return null;
end;
$$;

create trigger notification_prefs_refusal after insert or update of enabled on public.notification_prefs
  for each row when (new.type = 'all' and not new.enabled)
  execute function public.notification_prefs_contact_refusal();

-- ═════════════════════════════ 4. 담당 상담사·할 일·직원 알림 ═════════════════════════════

-- 담당 상담사. 미배정이면 학과 기본 상담사(departments)를 담당으로 배정한다. 그것도 없으면 null(관리자 큐).
-- 배정된 담당이 비활성이면(재배정 대기) 바꾸지 않고 null을 돌려준다.
create function public.ensure_graduate_counselor(p_graduate_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_counselor uuid;
  v_dept text;
  v_default uuid;
begin
  select g.counselor_id, g.dept into v_counselor, v_dept from public.graduates g where g.user_id = p_graduate_id;
  if v_counselor is not null then
    if exists (select 1 from public.users u where u.id = v_counselor and u.is_active and u.role = 'counselor') then
      return v_counselor;
    end if;
    return null;
  end if;
  select d.default_counselor_id into v_default
  from public.departments d
  join public.users u on u.id = d.default_counselor_id and u.is_active and u.role = 'counselor'
  where d.dept = v_dept;
  if v_default is not null then
    update public.graduates set counselor_id = v_default where user_id = p_graduate_id and counselor_id is null;
  end if;
  return v_default;
end;
$$;

-- 상담사 할 일 만들기. 같은 졸업생·같은 종류의 열린 할 일이 있으면 새로 만들지 않고 기한만 당긴다(멱등).
-- (완료는 complete_task가 맡는다)
create function public.add_counselor_task(p_graduate_id uuid, p_kind text, p_due_at timestamptz)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_counselor uuid := public.ensure_graduate_counselor(p_graduate_id);
  v_id uuid;
begin
  select t.id into v_id
  from public.counselor_tasks t
  where t.graduate_id = p_graduate_id and t.kind = p_kind and t.done_at is null
  order by t.created_at
  limit 1
  for update;
  if v_id is not null then
    update public.counselor_tasks t
    set due_at = case when t.due_at is null or p_due_at < t.due_at then p_due_at else t.due_at end,
        counselor_id = coalesce(t.counselor_id, v_counselor)
    where t.id = v_id;
    return v_id;
  end if;
  insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at)
  values (v_counselor, p_graduate_id, p_kind, p_due_at)
  returning id into v_id;
  return v_id;
end;
$$;

-- 졸업생에 관한 직원 알림: 담당 상담사에게, 없으면 활성 관리자 전원에게(관리자 큐). 받은 사람 수를 돌려준다.
create function public.notify_graduate_staff(
  p_graduate_id uuid, p_type text, p_target_id text, p_payload jsonb, p_now timestamptz default now()
) returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_counselor uuid := public.ensure_graduate_counselor(p_graduate_id);
  v_admin uuid;
  n int := 0;
begin
  if v_counselor is not null then
    perform public.enqueue_notification(v_counselor, p_type, p_target_id, p_payload, p_now, 'email');
    return 1;
  end if;
  for v_admin in select u.id from public.users u where u.role = 'admin' and u.is_active order by u.created_at loop
    perform public.enqueue_notification(
      v_admin, p_type, p_target_id, p_payload || jsonb_build_object('admin_queue', true), p_now, 'email'
    );
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ═════════════════════════════ 5. 위험도 (E5, lib/scoring/risk.ts) ═════════════════════════════

-- 위기 신호가 열려 있나: 위기 연락 할 일이 아직 완료되지 않음
create function public.has_open_crisis(p_graduate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.crisis_signals s
    join public.counselor_tasks t on t.id = s.task_id
    where s.graduate_id = p_graduate_id and t.done_at is null
  )
$$;

-- computeRisk와 같은 계산 (저장하지 않음). {score, level, reasons: [{code, label, points}], paused}
-- 상담 이력은 완료(completed)된 counseling_sessions만 센다 (임의 규칙).
create function public.compute_risk(p_graduate_id uuid, p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.graduates%rowtype;
  c public.checkins%rowtype;
  has_c boolean;
  w jsonb := coalesce(public.get_setting('risk.weights'), '{}'::jsonb);
  cond jsonb := coalesce(public.get_setting('risk.conditions'), '{}'::jsonb);
  th jsonb := coalesce(public.get_setting('risk.thresholds'), '{}'::jsonb);
  pz jsonb := coalesce(public.get_setting('risk.pause'), '{"statuses": ["military", "abroad"], "items": ["unemployed"]}'::jsonb);
  reasons jsonb := '[]'::jsonb;
  paused text[] := '{}';
  v_months int;
  v_since timestamptz;
  v_crisis boolean;
  v_score int;
  v_level text;
begin
  select * into g from public.graduates where user_id = p_graduate_id;
  if not found then
    return null;
  end if;
  select * into c from public.checkins where graduate_id = p_graduate_id order by created_at desc limit 1;
  has_c := found;

  if has_c and c.status in (select jsonb_array_elements_text(pz -> 'statuses')) then
    paused := array(select jsonb_array_elements_text(pz -> 'items'));
  end if;

  -- 1. 졸업 후 6개월(12개월) 이상 미취업
  if g.status not in ('employed', 'closed')
     and not (has_c and c.status in ('employed', 'employed_job_changing'))
     and not ('unemployed' = any (paused)) then
    v_months := public.scoring_months_between(g.grad_date, p_now);
    if v_months >= coalesce((cond ->> 'unemployed_long_months')::int, 12) then
      reasons := reasons || jsonb_build_object('code', 'unemployed_12m', 'label', '12개월 이상 미취업',
        'points', coalesce((w ->> 'unemployed_12m')::int, 3));
    elsif v_months >= coalesce((cond ->> 'unemployed_months')::int, 6) then
      reasons := reasons || jsonb_build_object('code', 'unemployed_6m', 'label', '6개월 이상 미취업',
        'points', coalesce((w ->> 'unemployed_6m')::int, 2));
    end if;
  end if;

  -- 2. 마지막 체크인 후 60일 이상 무응답 (체크인이 없으면 가입 시각부터, 둘 다 없으면 적용 안 함)
  v_since := case when has_c then c.created_at else g.consent_at end;
  if v_since is not null and not ('no_response' = any (paused))
     and extract(epoch from (p_now - v_since)) >= coalesce((cond ->> 'no_response_days')::int, 60) * 86400 then
    reasons := reasons || jsonb_build_object('code', 'no_response_60d', 'label', '60일 이상 무응답',
      'points', coalesce((w ->> 'no_response_60d')::int, 2));
  end if;

  -- 3. 마음 상태 2 이하
  if has_c and c.mood is not null and c.mood <= coalesce((cond ->> 'mood_low_max')::int, 2) then
    reasons := reasons || jsonb_build_object('code', 'low_mood', 'label', '마음 상태 낮음',
      'points', coalesce((w ->> 'mood_low')::int, 3));
  end if;

  -- 4. 쉬는 중 (체크인 답 또는 라이프사이클 상태)
  if (has_c and c.status = 'resting') or g.status = 'resting' then
    reasons := reasons || jsonb_build_object('code', 'resting', 'label', '쉬는 중',
      'points', coalesce((w ->> 'resting')::int, 2));
  end if;

  -- 5. 상담 이력 없음
  if not exists (
    select 1 from public.counseling_sessions s where s.graduate_id = p_graduate_id and s.status = 'completed'
  ) then
    reasons := reasons || jsonb_build_object('code', 'no_counseling', 'label', '상담 이력 없음',
      'points', coalesce((w ->> 'no_counseling')::int, 1));
  end if;

  -- 6. 위기 신호 (점수 없음, 등급만 긴급)
  v_crisis := public.has_open_crisis(p_graduate_id);
  if v_crisis then
    reasons := reasons || jsonb_build_object('code', 'crisis_signal', 'label', '위기 신호', 'points', 0);
  end if;

  select coalesce(sum((r ->> 'points')::int), 0) into v_score from jsonb_array_elements(reasons) r;
  v_level := case
    when v_crisis or v_score >= coalesce((th ->> 'urgent')::int, 6) then 'urgent'
    when v_score >= coalesce((th ->> 'caution')::int, 3) then 'caution'
    else 'watch'
  end;
  return jsonb_build_object('score', v_score, 'level', v_level, 'reasons', reasons, 'paused', to_jsonb(paused));
end;
$$;

-- 한 명 재계산 후 risk_scores에 저장. 등급이 바뀌면 risk_level_changed 이벤트, 긴급으로 들어오면 담당 상담사 알림.
-- 종결된 졸업생은 대시보드에서 빼므로 행을 지운다.
-- 반환: {graduate_id, score, level, previous_level, reasons, paused} (종결이면 level null, excluded true)
create function public.recompute_risk_at(p_graduate_id uuid, p_now timestamptz)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_old text;
  r jsonb;
  v_level text;
begin
  select g.status into v_status from public.graduates g where g.user_id = p_graduate_id;
  if v_status is null then
    return null;
  end if;
  select s.level into v_old from public.risk_scores s where s.graduate_id = p_graduate_id for update;

  if v_status = 'closed' then
    delete from public.risk_scores where graduate_id = p_graduate_id;
    return jsonb_build_object('graduate_id', p_graduate_id, 'level', null, 'previous_level', v_old, 'excluded', true);
  end if;

  r := public.compute_risk(p_graduate_id, p_now);
  v_level := r ->> 'level';
  insert into public.risk_scores (graduate_id, score, level, reasons, computed_at)
  values (p_graduate_id, (r ->> 'score')::int, v_level, r -> 'reasons', p_now)
  on conflict (graduate_id) do update
    set score = excluded.score, level = excluded.level, reasons = excluded.reasons, computed_at = excluded.computed_at;

  if v_old is distinct from v_level then
    perform public.log_event('risk_level_changed', p_graduate_id, jsonb_build_object('from', v_old, 'to', v_level));
  end if;
  if v_level = 'urgent' and v_old is distinct from 'urgent' then
    -- 같은 날(KST) 다시 들어와도 알림은 한 번
    perform public.notify_graduate_staff(
      p_graduate_id, 'risk_urgent',
      p_graduate_id::text || ':' || to_char(p_now at time zone 'Asia/Seoul', 'YYYY-MM-DD'),
      jsonb_build_object(
        'graduate_id', p_graduate_id,
        'reasons', (select coalesce(jsonb_agg(x ->> 'code'), '[]'::jsonb) from jsonb_array_elements(r -> 'reasons') x)
      ),
      p_now
    );
  end if;
  return r || jsonb_build_object('graduate_id', p_graduate_id, 'previous_level', v_old);
end;
$$;

create function public.recompute_risk(p_graduate_id uuid)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select public.recompute_risk_at(p_graduate_id, now())
$$;

-- 예약 작업 recompute_risk (매일 03:00): 종결이 아닌 졸업생 전체. 처리한 졸업생 수를 돌려준다.
create function public.recompute_risk_all(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  n int := 0;
begin
  delete from public.risk_scores s
  using public.graduates g
  where g.user_id = s.graduate_id and g.status = 'closed';
  for v_id in select g.user_id from public.graduates g where g.status <> 'closed' order by g.user_id loop
    perform public.recompute_risk_at(v_id, p_now);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 위기 연락 할 일이 완료되면 위기 신호가 닫히므로 등급을 다시 계산한다 (complete_task가 어떻게 만들어지든)
create function public.counselor_tasks_crisis_done()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.graduate_id is not null then
    perform public.recompute_risk(new.graduate_id);
  end if;
  return null;
end;
$$;

create trigger counselor_tasks_crisis_done after update of done_at on public.counselor_tasks
  for each row when (new.kind = 'crisis_contact' and old.done_at is null and new.done_at is not null)
  execute function public.counselor_tasks_crisis_done();

-- ═════════════════════════════ 6. 위기 대응 (E24) ═════════════════════════════

-- 키워드 비교용: 소문자, 공백 제거
create function public.crisis_normalize(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(coalesce(p_text, ''), '\s+', '', 'g'))
$$;

-- 자유 입력에서 settings crisis.keywords를 찾는다(대소문자·공백 무시). AI는 쓰지 않는다.
-- {matched: [키워드...], excerpt: 키워드가 들어간 문장만 이은 것 | null}
create function public.detect_crisis_keywords(p_text text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_norm text := public.crisis_normalize(p_text);
  v_matched text[];
  v_keys text[];
  v_excerpt text;
begin
  if v_norm = '' then
    return jsonb_build_object('matched', '[]'::jsonb, 'excerpt', null);
  end if;
  select array_agg(k order by k), array_agg(public.crisis_normalize(k))
  into v_matched, v_keys
  from (
    select distinct btrim(k) as k
    from jsonb_array_elements_text(coalesce(public.get_setting('crisis.keywords'), '[]'::jsonb)) k
    where public.crisis_normalize(k) <> '' and strpos(v_norm, public.crisis_normalize(k)) > 0
  ) m;
  if v_matched is null then
    return jsonb_build_object('matched', '[]'::jsonb, 'excerpt', null);
  end if;
  -- 문장 단위(. ! ? 。 … 줄바꿈)로 나눠 키워드가 든 문장만 남긴다. 문장 경계에 걸쳐 있으면 전체를 남긴다.
  select string_agg(btrim(s), ' ' order by o)
  into v_excerpt
  from regexp_matches(p_text, '[^.!?。…\n]+[.!?。…]*', 'g') with ordinality as t(m, o),
       lateral (select t.m[1] as s) x
  where exists (select 1 from unnest(v_keys) k where strpos(public.crisis_normalize(x.s), k) > 0);
  return jsonb_build_object('matched', to_jsonb(v_matched), 'excerpt', coalesce(v_excerpt, btrim(p_text)));
end;
$$;

-- 위기 연락 기한: 영업시간 안이면 그날 영업 종료, 밖이면 다음 영업일 오전(next_day_due). {after_hours, due_at}
create function public.crisis_due(p_now timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cfg jsonb := coalesce(
    public.get_setting('crisis.business_hours'),
    '{"start": "09:00", "end": "18:00", "weekdays": [1, 2, 3, 4, 5], "next_day_due": "12:00", "tz": "Asia/Seoul"}'::jsonb
  );
  v_tz text := coalesce(cfg ->> 'tz', 'Asia/Seoul');
  v_local timestamp := p_now at time zone v_tz;
  v_days int[] := array(select jsonb_array_elements_text(cfg -> 'weekdays')::int);
  v_start time := (cfg ->> 'start')::time;
  v_end time := (cfg ->> 'end')::time;
  v_day date := v_local::date;
  i int := 0;
begin
  if extract(isodow from v_local)::int = any (v_days) and v_local::time >= v_start and v_local::time < v_end then
    return jsonb_build_object('after_hours', false, 'due_at', (v_day + v_end) at time zone v_tz);
  end if;
  -- 오늘 영업 시작 전이면 오늘, 아니면 다음 영업일
  if not (extract(isodow from v_local)::int = any (v_days) and v_local::time < v_start) then
    v_day := v_day + 1;
    while not (extract(isodow from v_day)::int = any (v_days)) and i < 7 loop
      v_day := v_day + 1;
      i := i + 1;
    end loop;
  end if;
  return jsonb_build_object(
    'after_hours', true,
    'due_at', (v_day + coalesce((cfg ->> 'next_day_due')::time, v_start)) at time zone v_tz
  );
end;
$$;

-- 위기 신호 기록: 담당 상담사(없으면 관리자 큐) 위기 연락 할 일 + 즉시 메일 알림. 체크인당 한 번.
create function public.raise_crisis_signal(
  p_graduate_id uuid, p_checkin_id uuid, p_sources text[], p_matched text[], p_excerpt text, p_now timestamptz
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_due jsonb := public.crisis_due(p_now);
  v_task uuid;
  v_counselor uuid;
  v_id uuid;
begin
  select s.id into v_id from public.crisis_signals s where s.checkin_id = p_checkin_id;
  if v_id is not null then
    return jsonb_build_object('signal_id', v_id, 'after_hours', (v_due ->> 'after_hours')::boolean);
  end if;
  v_task := public.add_counselor_task(p_graduate_id, 'crisis_contact', (v_due ->> 'due_at')::timestamptz);
  select t.counselor_id into v_counselor from public.counselor_tasks t where t.id = v_task;
  insert into public.crisis_signals (graduate_id, checkin_id, sources, matched_keywords, excerpt, counselor_id, task_id, after_hours, created_at)
  values (p_graduate_id, p_checkin_id, p_sources, coalesce(p_matched, '{}'), p_excerpt, v_counselor, v_task,
          (v_due ->> 'after_hours')::boolean, p_now)
  returning id into v_id;
  -- 메일에는 메모 문장을 넣지 않는다 (상담사가 화면에서 본다)
  perform public.notify_graduate_staff(
    p_graduate_id, 'crisis_signal', v_id::text,
    jsonb_build_object('graduate_id', p_graduate_id, 'signal_id', v_id, 'sources', to_jsonb(p_sources),
                       'due_at', v_due -> 'due_at', 'after_hours', v_due -> 'after_hours'),
    p_now
  );
  return jsonb_build_object('signal_id', v_id, 'task_id', v_task, 'after_hours', (v_due ->> 'after_hours')::boolean,
                            'due_at', v_due -> 'due_at');
end;
$$;

-- ═════════════════════════════ 7. 체크인 (E4) ═════════════════════════════

-- 체크인 답 검증 (설계서 "3분 체크인 문항"). 틀리면 invalid_answer, detail = 문항 키.
-- answers 모양:
--   status: 체크인 상태 코드 10개 중 하나            desired_jobs: 직무 코드 배열(중복 없이 최대 3개)
--   desired_region: 희망 지역 코드 | null            desired_employment_type: 희망 고용형태 코드 | null
--   stage: 단계 코드 | null                          needs: 도움 코드 배열(중복 없이)
--   mood: 1~5 정수                                   memo: 200자 이하 문자열 | null
--   profile (첫 회): {dept, degree, grad_date(YYYY-MM-DD), phone, contact_channel(email|phone), contact_time}
--   step: 화면 진행 단계 0~5 (임시 저장용, 제출 때 무시)   elapsed_seconds: 소요 초 (checkin_completed 이벤트용)
-- p_partial = true(임시 저장)면 필수 문항을 검사하지 않는다.
create function public.validate_checkin_answers(p_answers jsonb, p_partial boolean)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  k text;
  v jsonb;
  pk text;
  pv jsonb;
  t text;
  v_date date;
begin
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then
    raise exception 'invalid_answer' using detail = 'answers';
  end if;
  if octet_length(p_answers::text) > 8192 then
    raise exception 'invalid_answer' using detail = 'answers';
  end if;
  for k, v in select e.key, e.value from jsonb_each(p_answers) e loop
    t := jsonb_typeof(v);
    case k
      when 'status' then
        if not (t = 'null' or (t = 'string' and public.code_label('checkin_status', v #>> '{}') is not null)) then
          raise exception 'invalid_answer' using detail = k;
        end if;
      when 'desired_jobs' then
        if t = 'null' then
          null;
        elsif t <> 'array' or jsonb_array_length(v) > 3
           or exists (select 1 from jsonb_array_elements(v) x
                      where jsonb_typeof(x) <> 'string' or public.code_label('job', x #>> '{}') is null)
           or (select count(distinct x) <> count(*) from jsonb_array_elements_text(v) x) then
          raise exception 'invalid_answer' using detail = k;
        end if;
      when 'needs' then
        if t = 'null' then
          null;
        elsif t <> 'array'
           or exists (select 1 from jsonb_array_elements(v) x
                      where jsonb_typeof(x) <> 'string' or public.code_label('checkin_need', x #>> '{}') is null)
           or (select count(distinct x) <> count(*) from jsonb_array_elements_text(v) x) then
          raise exception 'invalid_answer' using detail = k;
        end if;
      when 'desired_region', 'desired_employment_type', 'stage' then
        if not (t = 'null' or (t = 'string' and public.code_label(
            case k when 'stage' then 'checkin_stage' else k end, v #>> '{}') is not null)) then
          raise exception 'invalid_answer' using detail = k;
        end if;
      when 'mood' then
        if not (t = 'null' or (t = 'number' and (v #>> '{}')::numeric in (1, 2, 3, 4, 5))) then
          raise exception 'invalid_answer' using detail = k;
        end if;
      when 'memo' then
        if not (t = 'null' or (t = 'string' and char_length(v #>> '{}') <= 200)) then
          raise exception 'invalid_answer' using detail = k;
        end if;
      when 'step' then
        if not (t = 'null' or (t = 'number' and (v #>> '{}')::numeric in (0, 1, 2, 3, 4, 5))) then
          raise exception 'invalid_answer' using detail = k;
        end if;
      when 'elapsed_seconds' then
        if not (t = 'null' or (t = 'number' and (v #>> '{}')::numeric >= 0 and (v #>> '{}')::numeric < 86400)) then
          raise exception 'invalid_answer' using detail = k;
        end if;
      when 'profile' then
        if t = 'null' then
          continue;
        end if;
        if t <> 'object' then
          raise exception 'invalid_answer' using detail = k;
        end if;
        for pk, pv in select e.key, e.value from jsonb_each(v) e loop
          if jsonb_typeof(pv) = 'null' then
            continue;
          end if;
          if jsonb_typeof(pv) <> 'string' then
            raise exception 'invalid_answer' using detail = 'profile.' || pk;
          end if;
          case pk
            when 'dept' then
              if char_length(btrim(pv #>> '{}')) not between 1 and 100 then
                raise exception 'invalid_answer' using detail = 'profile.dept';
              end if;
            when 'degree' then
              if public.code_label('degree', pv #>> '{}') is null then
                raise exception 'invalid_answer' using detail = 'profile.degree';
              end if;
            when 'grad_date' then
              begin
                v_date := (pv #>> '{}')::date;
              exception when others then
                raise exception 'invalid_answer' using detail = 'profile.grad_date';
              end;
              if (pv #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' or v_date < date '1950-01-01'
                 or v_date > (now() at time zone 'Asia/Seoul')::date + 366 then
                raise exception 'invalid_answer' using detail = 'profile.grad_date';
              end if;
            when 'phone' then
              if (pv #>> '{}') !~ '^\+?[0-9][0-9 -]{7,18}[0-9]$' then
                raise exception 'invalid_answer' using detail = 'profile.phone';
              end if;
            when 'contact_channel' then
              if public.code_label('contact_channel_pref', pv #>> '{}') is null then
                raise exception 'invalid_answer' using detail = 'profile.contact_channel';
              end if;
            when 'contact_time' then
              if public.code_label('contact_time', pv #>> '{}') is null then
                raise exception 'invalid_answer' using detail = 'profile.contact_time';
              end if;
            else
              raise exception 'invalid_answer' using detail = 'profile.' || pk;
          end case;
        end loop;
      else
        raise exception 'invalid_answer' using detail = k;
    end case;
  end loop;
end;
$$;

-- 호출자가 활성 졸업생인지 확인하고 graduates 행을 잠가 돌려준다
create function public.require_graduate_self()
returns public.graduates
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  g public.graduates%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not exists (select 1 from public.users u where u.id = v_uid and u.is_active and u.role = 'graduate') then
    raise exception 'forbidden';
  end if;
  select * into g from public.graduates where user_id = v_uid for update;
  if not found then
    raise exception 'not_registered';
  end if;
  return g;
end;
$$;

-- 체크인 중간 저장. 답한 데까지 통째로 덮어쓴다(멱등). 다음 접속 때 checkin_drafts를 읽어 이어서 한다.
-- 반환: {saved_at, answers}
create function public.save_checkin_draft(p_answers jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  v_at timestamptz;
begin
  g := public.require_graduate_self();
  perform public.validate_checkin_answers(p_answers, true);
  insert into public.checkin_drafts (graduate_id, answers, updated_at)
  values (g.user_id, p_answers, now())
  on conflict (graduate_id) do update set answers = excluded.answers, updated_at = excluded.updated_at
  returning updated_at into v_at;
  return jsonb_build_object('saved_at', v_at, 'answers', p_answers);
end;
$$;

-- 체크인 제출.
--  1) 답 검증 → 빠진 문항은 직전 체크인 답을 이어 쓴다("바뀐 항목만 다시 물음"). 메모는 이어 쓰지 않는다.
--  2) 첫 회면 profile 필수: 비어 있는 학과·학위·졸업일은 채우고(명단 값은 바꾸지 않고 profile_mismatch로 알림),
--     연락처·연락 선호는 덮어쓴다.
--  3) checkins에 새 행(하루 여러 번이면 모두 이력, 마지막이 현재). 같은 답을 60초 안에 다시 보내면 새로 저장하지 않음.
--  4) 상태: 초대됨·연락 끊김·종결 → 활동 중. 답에 따라 "취업했어요" → 취업 확인 대기, "잠시 쉬는 중" → 휴식,
--     단계 면접 진행 중·최종 결과 대기 → 면접 중, 그 밖 → 활동 중. 취업 확인 대기·취업은 체크인으로 바꾸지 않는다.
--  5) 위기 신호(마음 상태 1 또는 키워드) → 상담사 알림·할 일, 6) 위험도 재계산 → 추천 갱신
-- 반환:
--   {checkin_id, created_at, first_checkin, duplicate, graduate_status, status_changes: [{from, to}],
--    next_step: 'report_employment' | null, next_checkin_at, recommendation_count,
--    show_help_card, show_counseling_prompt, help_contacts, after_hours, profile_mismatch: [필드]}
--   show_help_card: 마음 상태 1 또는 위기 표현 → 도움 연락처 카드(맨 위, 닫을 때까지)
--   show_counseling_prompt: 마음 상태 2 또는 "생활·심리 지원" → 상담 버튼과 학생상담센터 연락처
--   after_hours: 지금이 영업시간 밖이면 true ("상담사가 바로 볼 수 없어요" 안내)
create function public.submit_checkin(p_answers jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  v_uid uuid;
  prev public.checkins%rowtype;
  v_first boolean;
  v_status text;
  v_jobs text[];
  v_region text;
  v_et text;
  v_stage text;
  v_needs text[];
  v_mood int;
  v_memo text;
  v_profile jsonb := p_answers -> 'profile';
  v_mismatch text[] := '{}';
  v_checkin_id uuid;
  v_created timestamptz;
  v_duplicate boolean := false;
  v_changes jsonb := '[]'::jsonb;
  v_cur text;
  v_target text;
  v_kw jsonb;
  v_sources text[] := '{}';
  v_crisis jsonb;
  v_risk jsonb;
  v_home int;
  v_after_hours boolean;
  v_help boolean;
  v_prompt boolean;
  v_next timestamptz;
begin
  g := public.require_graduate_self();
  v_uid := g.user_id;
  perform public.validate_checkin_answers(p_answers, false);

  select * into prev from public.checkins where graduate_id = v_uid order by created_at desc limit 1;
  v_first := not found;

  v_status := case when p_answers ? 'status' then p_answers ->> 'status' else prev.status end;
  v_jobs := case when p_answers ? 'desired_jobs'
                 then coalesce(array(select jsonb_array_elements_text(
                        case when jsonb_typeof(p_answers -> 'desired_jobs') = 'array' then p_answers -> 'desired_jobs' else '[]'::jsonb end)), '{}')
                 else coalesce(prev.desired_jobs, '{}') end;
  v_region := case when p_answers ? 'desired_region' then p_answers ->> 'desired_region' else prev.desired_region end;
  v_et := case when p_answers ? 'desired_employment_type' then p_answers ->> 'desired_employment_type' else prev.desired_employment_type end;
  v_stage := case when p_answers ? 'stage' then p_answers ->> 'stage' else prev.stage end;
  v_needs := case when p_answers ? 'needs'
                  then coalesce(array(select jsonb_array_elements_text(
                         case when jsonb_typeof(p_answers -> 'needs') = 'array' then p_answers -> 'needs' else '[]'::jsonb end)), '{}')
                  else coalesce(prev.needs, '{}') end;
  v_mood := case when p_answers ? 'mood' then (p_answers ->> 'mood')::numeric::int else prev.mood end;
  v_memo := nullif(btrim(coalesce(p_answers ->> 'memo', '')), '');

  if v_status is null then
    raise exception 'invalid_answer' using detail = 'status';
  end if;
  if v_mood is null then
    raise exception 'invalid_answer' using detail = 'mood';
  end if;

  -- 첫 회 프로필 확인
  if v_first and (v_profile is null or jsonb_typeof(v_profile) <> 'object') then
    raise exception 'invalid_answer' using detail = 'profile';
  end if;
  if v_profile is not null and jsonb_typeof(v_profile) = 'object' then
    if v_profile ? 'dept' and v_profile ->> 'dept' is not null and g.dept is not null
       and btrim(v_profile ->> 'dept') <> g.dept then
      v_mismatch := v_mismatch || 'dept'::text;
    end if;
    if v_profile ? 'degree' and v_profile ->> 'degree' is not null and g.degree is not null
       and v_profile ->> 'degree' <> g.degree then
      v_mismatch := v_mismatch || 'degree'::text;
    end if;
    if v_profile ? 'grad_date' and v_profile ->> 'grad_date' is not null and g.grad_date is not null
       and (v_profile ->> 'grad_date')::date <> g.grad_date then
      v_mismatch := v_mismatch || 'grad_date'::text;
    end if;
    update public.graduates gr
    set dept = coalesce(gr.dept, nullif(btrim(v_profile ->> 'dept'), '')),
        degree = coalesce(gr.degree, v_profile ->> 'degree'),
        grad_date = coalesce(gr.grad_date, (v_profile ->> 'grad_date')::date),
        phone = coalesce(nullif(btrim(v_profile ->> 'phone'), ''), gr.phone),
        contact_prefs = gr.contact_prefs
          || case when v_profile ->> 'contact_channel' is not null
                  then jsonb_build_object('channel', v_profile ->> 'contact_channel') else '{}'::jsonb end
          || case when v_profile ->> 'contact_time' is not null
                  then jsonb_build_object('available_time', v_profile ->> 'contact_time') else '{}'::jsonb end
    where gr.user_id = v_uid
    returning * into g;
    if g.dept is null then
      raise exception 'invalid_answer' using detail = 'profile.dept';
    end if;
    if g.grad_date is null then
      raise exception 'invalid_answer' using detail = 'profile.grad_date';
    end if;
  end if;

  -- 연타 방지: 같은 답을 짧은 시간 안에 다시 보내면 직전 체크인을 그대로 돌려준다
  if not v_first
     and prev.created_at > clock_timestamp()
         - make_interval(secs => coalesce((public.get_setting('checkin.dedupe_seconds'))::text::int, 60))
     and prev.status = v_status and prev.desired_jobs = v_jobs
     and prev.desired_region is not distinct from v_region
     and prev.desired_employment_type is not distinct from v_et
     and prev.stage is not distinct from v_stage and prev.needs = v_needs
     and prev.mood is not distinct from v_mood and prev.memo is not distinct from v_memo then
    v_duplicate := true;
    v_checkin_id := prev.id;
    v_created := prev.created_at;
  else
    v_created := clock_timestamp();
    insert into public.checkins (graduate_id, status, desired_jobs, desired_region, desired_employment_type, stage, needs, mood, memo, created_at)
    values (v_uid, v_status, v_jobs, v_region, v_et, v_stage, v_needs, v_mood, v_memo, v_created)
    returning id into v_checkin_id;
  end if;
  delete from public.checkin_drafts where graduate_id = v_uid;

  if not v_duplicate then
    -- 상태 전이 (전이표를 따라 한 칸씩, 이력에 모두 남는다)
    v_cur := g.status;
    if v_cur in ('invited', 'lost_contact', 'closed') then
      update public.graduates set status = 'active' where user_id = v_uid;
      v_changes := v_changes || jsonb_build_object('from', v_cur, 'to', 'active');
      v_cur := 'active';
    end if;
    if v_cur in ('active', 'resting', 'interviewing') then
      v_target := case
        when v_status = 'employed' then 'pending_employment'
        when v_status = 'resting' then 'resting'
        when v_stage in ('interviewing', 'awaiting_result') then 'interviewing'
        else 'active'
      end;
      if v_target <> v_cur then
        if not public.is_valid_status_transition(v_cur, v_target) then
          update public.graduates set status = 'active' where user_id = v_uid;
          v_changes := v_changes || jsonb_build_object('from', v_cur, 'to', 'active');
          v_cur := 'active';
        end if;
        if v_target <> v_cur then
          update public.graduates set status = v_target where user_id = v_uid;
          v_changes := v_changes || jsonb_build_object('from', v_cur, 'to', v_target);
          v_cur := v_target;
        end if;
      end if;
    end if;
    -- 다음 체크인 시각 (상태가 그대로여도 이번 답으로 주기가 바뀔 수 있다)
    update public.graduates set next_checkin_at = public.compute_next_checkin_at(v_uid, v_cur)
    where user_id = v_uid;

    -- 위기 신호: 마음 상태 1 또는 자유 입력 키워드
    v_kw := public.detect_crisis_keywords(v_memo);
    if v_mood <= coalesce((public.get_setting('crisis.mood_max'))::text::int, 1) then
      v_sources := v_sources || 'mood'::text;
    end if;
    if jsonb_array_length(v_kw -> 'matched') > 0 then
      v_sources := v_sources || 'keyword'::text;
    end if;
    if cardinality(v_sources) > 0 then
      v_crisis := public.raise_crisis_signal(
        v_uid, v_checkin_id, v_sources,
        array(select jsonb_array_elements_text(v_kw -> 'matched')), v_kw ->> 'excerpt', v_created
      );
    end if;

    v_risk := public.recompute_risk(v_uid);
    perform public.refresh_recommendations(v_uid);
    perform public.log_event('checkin_completed', v_uid, jsonb_build_object(
      'risk_level', v_risk ->> 'level',
      'first_checkin', v_first,
      'elapsed_seconds', p_answers -> 'elapsed_seconds'
    ));
  end if;

  select gr.status, gr.next_checkin_at into v_cur, v_next from public.graduates gr where gr.user_id = v_uid;
  select count(*) into v_home from public.recommendations r where r.graduate_id = v_uid and r.home_rank is not null;
  v_help := v_mood <= coalesce((public.get_setting('crisis.mood_max'))::text::int, 1)
    or exists (select 1 from public.crisis_signals s where s.checkin_id = v_checkin_id);
  v_prompt := v_mood = 2 or 'wellbeing' = any (v_needs);
  v_after_hours := (public.crisis_due(now()) ->> 'after_hours')::boolean;

  return jsonb_build_object(
    'checkin_id', v_checkin_id,
    'created_at', v_created,
    'first_checkin', v_first,
    'duplicate', v_duplicate,
    'graduate_status', v_cur,
    'status_changes', v_changes,
    'next_step', case when v_status = 'employed' then 'report_employment' end,
    'next_checkin_at', v_next,
    'recommendation_count', v_home,
    'show_help_card', v_help,
    'show_counseling_prompt', v_prompt,
    'help_contacts', case when v_help or v_prompt then public.get_setting('crisis.help_contacts') end,
    'after_hours', v_after_hours,
    'profile_mismatch', to_jsonb(v_mismatch)
  );
end;
$$;

-- ═════════════════════════════ 8. 맞춤 추천 (E15, lib/scoring/recommend.ts) ═════════════════════════════

-- 후보 하나의 점수 요소 [{code, points, values}] (scoreCandidate). values는 코드(직무·단계·도움·지역).
create function public.scoring_recommend_factors(
  p_has_checkin boolean, p_jobs text[], p_region text, p_et text, p_stage text, p_needs text[],
  p_kind text, p_tags text[], p_item_region text, p_item_et text, p_deadline timestamptz, p_ratio numeric,
  p_dismissed text[], p_cfg jsonb, p_stage_kinds jsonb, p_need_kinds jsonb, p_now timestamptz
) returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  f jsonb := '[]'::jsonb;
  v_matched text[];
  v_needs text[];
begin
  if p_has_checkin then
    v_matched := array(
      select x from unnest(coalesce(p_jobs, '{}')) with ordinality u(x, o)
      where x = any (coalesce(p_tags, '{}')) order by o
    );
    if cardinality(v_matched) > 0 then
      f := f || jsonb_build_object('code', 'job_match',
        'points', least(coalesce((p_cfg ->> 'job_tag_max')::int, 60),
                        cardinality(v_matched) * coalesce((p_cfg ->> 'job_tag_points')::int, 30)),
        'values', to_jsonb(v_matched));
    end if;
    if p_stage is not null and coalesce(p_stage_kinds -> p_stage, '[]'::jsonb) ? p_kind then
      f := f || jsonb_build_object('code', 'stage', 'points', coalesce((p_cfg ->> 'stage')::int, 20),
        'values', jsonb_build_array(p_stage));
    end if;
    v_needs := array(
      select x from unnest(coalesce(p_needs, '{}')) with ordinality u(x, o)
      where coalesce(p_need_kinds -> x, '[]'::jsonb) ? p_kind order by o
    );
    if cardinality(v_needs) > 0 then
      f := f || jsonb_build_object('code', 'need', 'points', coalesce((p_cfg ->> 'need')::int, 15),
        'values', to_jsonb(v_needs));
    end if;
    -- 지역: 온라인은 항상 일치, 희망 지역 무관도 항상 일치
    if p_item_region = 'online' then
      f := f || jsonb_build_object('code', 'region', 'points', coalesce((p_cfg ->> 'region')::int, 10),
        'values', jsonb_build_array('online'));
    elsif p_region = 'any' or (p_region is not null and p_item_region = p_region) then
      f := f || jsonb_build_object('code', 'region', 'points', coalesce((p_cfg ->> 'region')::int, 10),
        'values', case when p_item_region is null then '[]'::jsonb else jsonb_build_array(p_item_region) end);
    end if;
    -- 고용형태: 희망 무관은 항상 일치, 항목에 고용형태가 없으면 불일치
    if p_et = 'any' or (p_et is not null and p_item_et = p_et) then
      f := f || jsonb_build_object('code', 'employment_type', 'points', coalesce((p_cfg ->> 'employment_type')::int, 5),
        'values', case when p_item_et is null then '[]'::jsonb else jsonb_build_array(p_item_et) end);
    end if;
  end if;
  if p_ratio is not null and p_ratio < coalesce((p_cfg ->> 'relaxed_below')::numeric, 1) then
    f := f || jsonb_build_object('code', 'relaxed', 'points', coalesce((p_cfg ->> 'relaxed')::int, 5), 'values', '[]'::jsonb);
  end if;
  if p_deadline is not null and p_deadline > p_now
     and extract(epoch from (p_deadline - p_now)) <= coalesce((p_cfg ->> 'closing_soon_days')::int, 7) * 86400 then
    f := f || jsonb_build_object('code', 'closing_soon', 'points', coalesce((p_cfg ->> 'closing_soon')::int, 5), 'values', '[]'::jsonb);
  end if;
  if p_kind = any (coalesce(p_dismissed, '{}')) then
    f := f || jsonb_build_object('code', 'dismissed', 'points', coalesce((p_cfg ->> 'dismissed')::int, -20), 'values', '[]'::jsonb);
  end if;
  return f;
end;
$$;

-- 추천 후보 전체: 점수 요소와 제외 이유(closed, not_eligible, already_applied, schedule_conflict, penalized)
create function public.compute_recommendations(p_graduate_id uuid, p_now timestamptz default now())
returns table (
  item_type text, item_id uuid, kind text, score int, factors jsonb,
  deadline timestamptz, item_created_at timestamptz, exclusions text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.graduates%rowtype;
  c public.checkins%rowtype;
  has_c boolean;
  w jsonb := coalesce(public.get_setting('recommend.weights'), '{}'::jsonb);
  sk jsonb := coalesce(public.get_setting('recommend.stage_kinds'), '{}'::jsonb);
  nk jsonb := coalesce(public.get_setting('recommend.need_kinds'), '{}'::jsonb);
  v_dismissed text[];
  v_penalized boolean;
  p record;
  v_ex text[];
  v_ratio numeric;
  v_f jsonb;
begin
  select * into g from public.graduates where user_id = p_graduate_id;
  if not found then
    return;
  end if;
  select * into c from public.checkins where graduate_id = p_graduate_id order by created_at desc limit 1;
  has_c := found;
  v_dismissed := array(
    select distinct case when r.item_type = 'job_posting' then 'job_posting' else pr.type end
    from public.recommendations r
    left join public.programs pr on r.item_type = 'program' and pr.id = r.item_id
    where r.graduate_id = p_graduate_id and r.dismissed_at is not null
      and (r.item_type = 'job_posting' or pr.id is not null)
  );
  v_penalized := exists (
    select 1 from public.penalties pe
    where pe.graduate_id = p_graduate_id and pe.lifted_at is null and pe.until > p_now
  );

  for p in
    select pr.*, s.wish_count, s.applied_count
    from public.programs pr join public.program_stats s on s.program_id = pr.id
  loop
    v_ex := '{}';
    if p.status = 'cancelled' or p_now >= p.apply_closes_at then
      v_ex := v_ex || 'closed'::text;
    end if;
    if cardinality(public.scoring_eligibility_failures(g.dept, g.degree, g.grad_date, p.eligibility, p_now)) > 0 then
      v_ex := v_ex || 'not_eligible'::text;
    end if;
    if exists (
      select 1 from public.applications a
      where a.graduate_id = p_graduate_id and a.program_id = p.id
        and a.status not in ('cancelled', 'forfeited', 'op_cancelled')
    ) then
      v_ex := v_ex || 'already_applied'::text;
    end if;
    if exists (
      select 1 from public.applications a join public.programs q on q.id = a.program_id
      where a.graduate_id = p_graduate_id and a.status = 'confirmed' and a.program_id <> p.id
        and public.scoring_periods_overlap(q.starts_at, q.ends_at, p.starts_at, p.ends_at)
    ) then
      v_ex := v_ex || 'schedule_conflict'::text;
    end if;
    if v_penalized and p.selection_type = 'selective' then
      v_ex := v_ex || 'penalized'::text;
    end if;
    if cardinality(v_ex) > 0 then
      item_type := 'program'; item_id := p.id; kind := p.type; score := null; factors := null;
      deadline := p.apply_closes_at; item_created_at := p.created_at; exclusions := v_ex;
      return next;
      continue;
    end if;
    -- 오픈 전이면 예상 경쟁률(담기 수 / 정원), 오픈부터는 신청 수 / 정원
    v_ratio := case when p_now < p.apply_opens_at then p.wish_count::numeric / p.capacity
                    else p.applied_count::numeric / p.capacity end;
    v_f := public.scoring_recommend_factors(
      has_c, c.desired_jobs, c.desired_region, c.desired_employment_type, c.stage, c.needs,
      p.type, p.job_tags, p.region, p.employment_type, p.apply_closes_at, v_ratio,
      v_dismissed, w, sk, nk, p_now
    );
    item_type := 'program'; item_id := p.id; kind := p.type;
    score := (select coalesce(sum((x ->> 'points')::int), 0) from jsonb_array_elements(v_f) x);
    factors := v_f; deadline := p.apply_closes_at; item_created_at := p.created_at; exclusions := '{}';
    return next;
  end loop;

  for p in select j.* from public.job_postings j loop
    if p.deadline is not null and p_now >= p.deadline then
      item_type := 'job_posting'; item_id := p.id; kind := 'job_posting'; score := null; factors := null;
      deadline := p.deadline; item_created_at := p.created_at; exclusions := array['closed'];
      return next;
      continue;
    end if;
    v_f := public.scoring_recommend_factors(
      has_c, c.desired_jobs, c.desired_region, c.desired_employment_type, c.stage, c.needs,
      'job_posting', p.tags, p.region, null, p.deadline, null,
      v_dismissed, w, sk, nk, p_now
    );
    item_type := 'job_posting'; item_id := p.id; kind := 'job_posting';
    score := (select coalesce(sum((x ->> 'points')::int), 0) from jsonb_array_elements(v_f) x);
    factors := v_f; deadline := p.deadline; item_created_at := p.created_at; exclusions := '{}';
    return next;
  end loop;
end;
$$;

-- 템플릿 이유 문장 (recommendationReason). 일치 요소 앞 2개를 이어 붙인다. 졸업생 화면 문구라 "미취업" 같은 말은 없다.
create function public.recommendation_reason(p_kind text, p_factors jsonb, p_cfg jsonb default null)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_max int := coalesce((p_cfg ->> 'reason_max_factors')::int, 2);
  v_days int := coalesce((p_cfg ->> 'closing_soon_days')::int, 7);
  f jsonb;
  v text;
  conns text[] := '{}';
  adns text[] := '{}';
  v_noun text;
  v_code int;
  n int;
begin
  for f in select x from jsonb_array_elements(coalesce(p_factors, '[]'::jsonb)) x loop
    exit when cardinality(conns) >= v_max;
    continue when (f ->> 'points')::int <= 0;
    case f ->> 'code'
      when 'job_match' then
        select string_agg(coalesce(public.code_label('job', x), x), '·' order by o) into v
        from jsonb_array_elements_text(f -> 'values') with ordinality t(x, o);
        conns := conns || ('희망하신 ' || v || ' 직무와 같고'); adns := adns || ('희망하신 ' || v || ' 직무와 같은');
      when 'stage' then
        select string_agg(coalesce(public.code_label('checkin_stage', x), x), '·' order by o) into v
        from jsonb_array_elements_text(f -> 'values') with ordinality t(x, o);
        conns := conns || ('지금 ' || v || ' 단계에 맞고'); adns := adns || ('지금 ' || v || ' 단계에 맞는');
      when 'need' then
        select string_agg(coalesce(public.code_label('checkin_need', x), x), '·' order by o) into v
        from jsonb_array_elements_text(f -> 'values') with ordinality t(x, o);
        conns := conns || ('필요하신 ' || v || ' 도움과 이어지고'); adns := adns || ('필요하신 ' || v || ' 도움과 이어지는');
      when 'region' then
        if f -> 'values' ->> 0 = 'online' then
          conns := conns || '온라인으로 참여할 수 있고'::text; adns := adns || '온라인으로 참여할 수 있는'::text;
        else
          conns := conns || '희망 지역과 맞고'::text; adns := adns || '희망 지역과 맞는'::text;
        end if;
      when 'employment_type' then
        conns := conns || '희망 고용형태와 같고'::text; adns := adns || '희망 고용형태와 같은'::text;
      when 'relaxed' then
        conns := conns || '신청 인원이 여유 있고'::text; adns := adns || '신청 인원이 여유 있는'::text;
      when 'closing_soon' then
        conns := conns || (v_days || '일 안에 마감되고'); adns := adns || (v_days || '일 안에 마감되는');
      else
        null;
    end case;
  end loop;

  v_noun := case p_kind
    when 'internship' then '인턴십' when 'field_practice' then '현장실습' when 'job_referral' then '기업 채용추천'
    when 'training' then '교육 프로그램' when 'camp' then '캠프' when 'job_posting' then '채용공고'
    else p_kind end;
  v_code := ascii(right(v_noun, 1));
  v_noun := v_noun || case when v_code between 44032 and 55203 and (v_code - 44032) % 28 <> 0 then '이에요' else '예요' end;

  n := cardinality(conns);
  if n = 0 then
    return '살펴볼 만한 ' || v_noun || '.';
  end if;
  return coalesce((select string_agg(c || ', ', '' order by o) from unnest(conns[1:n - 1]) with ordinality u(c, o)), '')
    || adns[n] || ' ' || v_noun || '.';
end;
$$;

-- 한 명 추천 갱신: 추천순 순위(rank), 홈 3개(home_rank, 채용공고 최대 1개, 관심 없음 누른 항목 제외), 템플릿 이유.
-- AI가 쓴 이유(reason_source = 'ai')는 점수 요소가 그대로면 남긴다.
-- 이번 계산에서 빠진 항목은 노출·클릭·신청·관심 없음 기록이 있으면 순위만 비우고, 없으면 지운다.
-- 반환: {graduate_id, ranked, home: [{item_type, item_id, home_rank, score, reason}]}
create function public.refresh_recommendations_at(p_graduate_id uuid, p_now timestamptz)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  w jsonb := coalesce(public.get_setting('recommend.weights'), '{}'::jsonb);
  v_keys text[];
  v_home_limit int := coalesce((w ->> 'home_limit')::int, 3);
  v_home_jobs int := coalesce((w ->> 'home_max_job_postings')::int, 1);
  v_home int := 0;
  v_jobs int := 0;
  r record;
begin
  if not exists (select 1 from public.graduates g where g.user_id = p_graduate_id) then
    return null;
  end if;

  with calc as (
    select * from public.compute_recommendations(p_graduate_id, p_now) x where cardinality(x.exclusions) = 0
  ),
  ranked as (
    select calc.*, row_number() over (
      order by calc.score desc, calc.deadline asc nulls last, calc.item_created_at desc nulls last,
               calc.item_type collate "C", calc.item_id::text collate "C"
    ) as rn
    from calc
  ),
  up as (
    insert into public.recommendations as rec
      (graduate_id, item_type, item_id, score, factors, rank, home_rank, reason, reason_source, updated_at)
    select p_graduate_id, ranked.item_type, ranked.item_id, ranked.score, ranked.factors, ranked.rn, null,
           public.recommendation_reason(ranked.kind, ranked.factors, w), 'template', p_now
    from ranked
    on conflict (graduate_id, item_type, item_id) do update set
      score = excluded.score,
      rank = excluded.rank,
      home_rank = null,
      reason = case when rec.reason_source = 'ai' and rec.factors = excluded.factors then rec.reason else excluded.reason end,
      reason_source = case when rec.reason_source = 'ai' and rec.factors = excluded.factors then 'ai' else 'template' end,
      factors = excluded.factors,
      updated_at = excluded.updated_at
    returning rec.item_type || ':' || rec.item_id::text as k
  )
  select coalesce(array_agg(k), '{}') into v_keys from up;

  delete from public.recommendations rec
  where rec.graduate_id = p_graduate_id
    and not (rec.item_type || ':' || rec.item_id::text = any (v_keys))
    and rec.viewed_at is null and rec.clicked_at is null and rec.applied_at is null and rec.dismissed_at is null;
  update public.recommendations rec
  set rank = null, home_rank = null, updated_at = p_now
  where rec.graduate_id = p_graduate_id
    and not (rec.item_type || ':' || rec.item_id::text = any (v_keys))
    and (rec.rank is not null or rec.home_rank is not null);

  -- 홈 추천 (pickHomeRecommendations)
  for r in
    select rec.id, rec.item_type from public.recommendations rec
    where rec.graduate_id = p_graduate_id and rec.rank is not null and rec.dismissed_at is null
    order by rec.rank
  loop
    exit when v_home >= v_home_limit;
    if r.item_type = 'job_posting' then
      if v_jobs >= v_home_jobs then
        continue;
      end if;
      v_jobs := v_jobs + 1;
    end if;
    v_home := v_home + 1;
    update public.recommendations set home_rank = v_home where id = r.id;
  end loop;

  return jsonb_build_object(
    'graduate_id', p_graduate_id,
    'ranked', cardinality(v_keys),
    'home', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'item_type', rec.item_type, 'item_id', rec.item_id, 'home_rank', rec.home_rank,
        'score', rec.score, 'reason', rec.reason) order by rec.home_rank), '[]'::jsonb)
      from public.recommendations rec where rec.graduate_id = p_graduate_id and rec.home_rank is not null
    )
  );
end;
$$;

create function public.refresh_recommendations(p_graduate_id uuid)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select public.refresh_recommendations_at(p_graduate_id, now())
$$;

-- 예약 작업 refresh_recommendations (매일 04:00). 프로그램을 등록한 뒤(upsert_program)에도 부를 수 있다.
create function public.refresh_recommendations_all(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  n int := 0;
begin
  for v_id in select g.user_id from public.graduates g where g.status <> 'closed' order by g.user_id loop
    perform public.refresh_recommendations_at(v_id, p_now);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- "관심 없음": 그 항목을 홈에서 빼고, 같은 유형 추천 점수 -20. 같은 요청을 두 번 보내도 결과가 같다.
-- 반환: {item_type, item_id, kind, dismissed_at}
create function public.dismiss_recommendation(p_item_type text, p_item_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  v_kind text;
  v_at timestamptz;
begin
  g := public.require_graduate_self();
  if p_item_type = 'program' then
    select pr.type into v_kind from public.programs pr where pr.id = p_item_id;
  elsif p_item_type = 'job_posting' then
    select 'job_posting' into v_kind from public.job_postings j where j.id = p_item_id;
  else
    raise exception 'invalid_input' using detail = 'item_type';
  end if;
  if v_kind is null then
    raise exception 'not_found';
  end if;
  insert into public.recommendations (graduate_id, item_type, item_id, dismissed_at)
  values (g.user_id, p_item_type, p_item_id, now())
  on conflict (graduate_id, item_type, item_id) do update
    set dismissed_at = coalesce(public.recommendations.dismissed_at, excluded.dismissed_at)
  returning dismissed_at into v_at;
  perform public.refresh_recommendations(g.user_id);
  return jsonb_build_object('item_type', p_item_type, 'item_id', p_item_id, 'kind', v_kind, 'dismissed_at', v_at);
end;
$$;

-- 추천 카드 노출·클릭 기록 (효과 측정). 처음 시각만 남기고, 이벤트(recommendation_viewed / _clicked)는 매번 남긴다.
-- 클릭은 노출도 함께 표시한다. 반환: {item_type, item_id, rank, home_rank, viewed_at, clicked_at}
create function public.track_recommendation(p_item_type text, p_item_id uuid, p_action text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.recommendations%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_action not in ('viewed', 'clicked') then
    raise exception 'invalid_input' using detail = 'action';
  end if;
  update public.recommendations rec
  set viewed_at = coalesce(rec.viewed_at, now()),
      clicked_at = case when p_action = 'clicked' then coalesce(rec.clicked_at, now()) else rec.clicked_at end
  where rec.graduate_id = v_uid and rec.item_type = p_item_type and rec.item_id = p_item_id
  returning * into r;
  if not found then
    raise exception 'not_found';
  end if;
  perform public.log_event('recommendation_' || p_action, v_uid, jsonb_build_object(
    'item_type', r.item_type, 'item_id', r.item_id, 'rank', r.rank, 'home_rank', r.home_rank));
  return jsonb_build_object('item_type', r.item_type, 'item_id', r.item_id, 'rank', r.rank, 'home_rank', r.home_rank,
                            'viewed_at', r.viewed_at, 'clicked_at', r.clicked_at);
end;
$$;

-- 추천받은 프로그램에 신청하면 applied_at을 남긴다 (apply_to_program이 어떻게 만들어지든)
create function public.applications_mark_recommendation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.recommendations rec
  set applied_at = coalesce(rec.applied_at, new.applied_at)
  where rec.graduate_id = new.graduate_id and rec.item_type = 'program' and rec.item_id = new.program_id;
  return null;
end;
$$;

create trigger applications_mark_recommendation after insert on public.applications
  for each row execute function public.applications_mark_recommendation();

-- ═════════════════════════════ 9. 라이프사이클 예약 작업·연락 거부 (E23) ═════════════════════════════

-- 예약 작업 update_lifecycle (매일 03:30 KST 임의). 바꾼 건수(상태 전환 + 예약 알림 + 체크인 시각 갱신)를 돌려준다.
--  1) 활동 중 + 마지막 체크인 후 60일 무응답 → 연락 끊김
--  2) 면접 중으로 바뀐 지 14일 → 졸업생에게 결과 묻는 알림(interview_result_check) + 상담사 할 일(면접 결과), 한 번만
--  3) 취업 + 취업 확인 후 6개월 → 종결 (사후관리 종료)
--  4) 다음 체크인 시각을 상태·주기에 맞춘다 (휴식 60일, 군 복무·해외 체류 90일)
create function public.update_lifecycle(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_no_response int := coalesce((public.get_setting('reminder.no_response_days'))::text::int, 60);
  v_interview_days int := coalesce((public.get_setting('lifecycle.interview_followup_days'))::text::int, 14);
  v_close_months int := coalesce((public.get_setting('lifecycle.employed_close_months'))::text::int, 6);
  r record;
  n int := 0;
  v_target text;
begin
  -- 1) 60일 무응답 → 연락 끊김
  for r in
    select g.user_id,
      coalesce(
        (select max(c.created_at) from public.checkins c where c.graduate_id = g.user_id),
        (select max(h.created_at) from public.status_history h where h.graduate_id = g.user_id and h.to_status = 'active'),
        g.consent_at, g.created_at
      ) as last_at
    from public.graduates g
    where g.status = 'active'
  loop
    if extract(epoch from (p_now - r.last_at)) >= v_no_response * 86400 then
      update public.graduates set status = 'lost_contact' where user_id = r.user_id and status = 'active';
      n := n + 1;
    end if;
  end loop;

  -- 2) 면접 중 14일 뒤 결과 묻기 (면접 중으로 들어온 이력 1건당 한 번)
  for r in
    select g.user_id, h.id as history_id, h.created_at as entered_at
    from public.graduates g
    join lateral (
      select sh.id, sh.created_at from public.status_history sh
      where sh.graduate_id = g.user_id and sh.to_status = 'interviewing'
      order by sh.created_at desc limit 1
    ) h on true
    where g.status = 'interviewing'
      and extract(epoch from (p_now - h.created_at)) >= v_interview_days * 86400
  loop
    v_target := 'interview:' || r.history_id::text;
    if not exists (
      select 1 from public.notifications nt
      where nt.user_id = r.user_id and nt.type = 'interview_result_check' and nt.target_id = v_target
    ) then
      perform public.enqueue_notification(
        r.user_id, 'interview_result_check', v_target,
        jsonb_build_object('entered_at', r.entered_at), p_now, 'email'
      );
      perform public.add_counselor_task(r.user_id, 'interview_result', p_now);
      n := n + 1;
    end if;
  end loop;

  -- 3) 취업 확인 6개월 뒤 종결
  for r in
    select g.user_id,
      coalesce(
        (select max(e.verified_at) from public.employments e
         where e.graduate_id = g.user_id and e.verified_at is not null and e.end_date is null),
        (select max(h.created_at) from public.status_history h where h.graduate_id = g.user_id and h.to_status = 'employed')
      ) as verified_at
    from public.graduates g
    where g.status = 'employed'
  loop
    if r.verified_at is not null and p_now >= r.verified_at + make_interval(months => v_close_months) then
      update public.graduates set status = 'closed' where user_id = r.user_id and status = 'employed';
      n := n + 1;
    end if;
  end loop;

  -- 4) 다음 체크인 시각
  with upd as (
    update public.graduates g
    set next_checkin_at = public.compute_next_checkin_at(g.user_id, g.status)
    where g.next_checkin_at is distinct from public.compute_next_checkin_at(g.user_id, g.status)
    returning 1
  )
  select n + count(*) into n from upd;

  return n;
end;
$$;

-- 연락 거부: 알림 전체 스위치('all')를 끄고 종결로 옮긴다. 이후 시스템이 먼저 연락하지 않는다.
-- 본인(인자 없음) 또는 담당 상담사·관리자(졸업생 id)가 부른다. 반환: {graduate_id, status}
create function public.refuse_contact(p_graduate_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid;
  v_status text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_graduate_id is null or p_graduate_id = v_uid then
    v_target := (public.require_graduate_self()).user_id;
  else
    if not (public.is_assigned_counselor(p_graduate_id) or public.is_admin()) then
      raise exception 'forbidden';
    end if;
    v_target := p_graduate_id;
    if not exists (select 1 from public.graduates g where g.user_id = v_target) then
      raise exception 'not_found';
    end if;
  end if;
  insert into public.notification_prefs (user_id, type, enabled, channel)
  values (v_target, 'all', false, 'email')
  on conflict (user_id, type) do update set enabled = false;
  -- 이미 꺼져 있었으면 트리거가 다시 돌지 않으므로 직접 종결
  update public.graduates set status = 'closed' where user_id = v_target and status <> 'closed';
  select g.status into v_status from public.graduates g where g.user_id = v_target;
  if v_target <> v_uid then
    perform public.log_audit('contact_refused', v_target::text, '{}'::jsonb);
  end if;
  return jsonb_build_object('graduate_id', v_target, 'status', v_status);
end;
$$;

-- ═════════════════════════════ 10. 실행 권한 ═════════════════════════════
-- 새 함수는 기본 권한으로 PUBLIC·anon·authenticated에 열리므로 이 파일의 함수를 모두 거둔 뒤 필요한 것만 다시 준다.
revoke execute on function
  public.code_label(text, text),
  public.scoring_months_between(date, timestamptz),
  public.scoring_eligibility_failures(text, text, date, jsonb, timestamptz),
  public.scoring_periods_overlap(timestamptz, timestamptz, timestamptz, timestamptz),
  public.is_valid_status_transition(text, text),
  public.checkin_cycle_days(text, text),
  public.compute_next_checkin_at(uuid, text),
  public.graduates_before_status_change(),
  public.graduates_after_closed(),
  public.notification_prefs_contact_refusal(),
  public.ensure_graduate_counselor(uuid),
  public.add_counselor_task(uuid, text, timestamptz),
  public.notify_graduate_staff(uuid, text, text, jsonb, timestamptz),
  public.has_open_crisis(uuid),
  public.compute_risk(uuid, timestamptz),
  public.recompute_risk(uuid),
  public.recompute_risk_at(uuid, timestamptz),
  public.recompute_risk_all(timestamptz),
  public.counselor_tasks_crisis_done(),
  public.crisis_normalize(text),
  public.detect_crisis_keywords(text),
  public.crisis_due(timestamptz),
  public.raise_crisis_signal(uuid, uuid, text[], text[], text, timestamptz),
  public.validate_checkin_answers(jsonb, boolean),
  public.require_graduate_self(),
  public.save_checkin_draft(jsonb),
  public.submit_checkin(jsonb),
  public.scoring_recommend_factors(boolean, text[], text, text, text, text[], text, text[], text, text, timestamptz, numeric, text[], jsonb, jsonb, jsonb, timestamptz),
  public.compute_recommendations(uuid, timestamptz),
  public.recommendation_reason(text, jsonb, jsonb),
  public.refresh_recommendations(uuid),
  public.refresh_recommendations_at(uuid, timestamptz),
  public.refresh_recommendations_all(timestamptz),
  public.dismiss_recommendation(text, uuid),
  public.track_recommendation(text, uuid, text),
  public.applications_mark_recommendation(),
  public.update_lifecycle(timestamptz),
  public.refuse_contact(uuid)
from public, anon, authenticated;

-- 졸업생 화면이 부르는 함수 (안에서 본인·역할을 다시 확인)
grant execute on function
  public.save_checkin_draft(jsonb),
  public.submit_checkin(jsonb),
  public.dismiss_recommendation(text, uuid),
  public.track_recommendation(text, uuid, text),
  public.refuse_contact(uuid)
to authenticated;

-- 서버(service_role)·예약 작업이 부르는 함수
grant execute on function
  public.recompute_risk(uuid),
  public.recompute_risk_at(uuid, timestamptz),
  public.recompute_risk_all(timestamptz),
  public.refresh_recommendations(uuid),
  public.refresh_recommendations_at(uuid, timestamptz),
  public.refresh_recommendations_all(timestamptz),
  public.update_lifecycle(timestamptz),
  public.compute_risk(uuid, timestamptz),
  public.compute_recommendations(uuid, timestamptz),
  public.code_label(text, text),
  public.recommendation_reason(text, jsonb, jsonb)
to service_role;
