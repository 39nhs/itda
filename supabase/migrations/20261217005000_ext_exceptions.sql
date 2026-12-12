-- X15 예외 처리 확장 (설계서 "예외 상황과 엣지 케이스"에서 "확장"으로 표시한 행 전부)
--
--  1. 기업 사정 취소       applications.status 'company_cancelled' + cancel_by_company(application_id, reason)
--  2. 결과 정정            result_corrections(이력) + correct_result(application_id, status, reason, appeal_id?)
--  3. 선발 결과 이의 신청  submit_result_appeal(application_id, reason), answer_appeal의 not_supported 분기 확장,
--                          result_appeals(program_id?, status?) 목록. 답변 기한 7일(설계서)은 appeals.due_at
--  4. 졸업 유예생·수료생   졸업일(grad_date)이 아직 오지 않은 졸업생은 위험도 계산에서 뺀다(compute_risk·recompute_risk_at 감쌈).
--                          위기 신호만은 그대로 "긴급"으로 올린다(위기 대응 프로토콜이 우선, 임의 규칙)
--  5. 외국인 유학생        graduates.residence_status, programs.eligibility.residence_statuses, 실패 코드 'residence'
--                          (lib/scoring/common.ts checkEligibility와 같은 판정·문구)
--  6. 내 정보 내려받기     export_my_data(): 내 프로필·체크인·신청 기록 (화면 /settings/export)
--  7. 외부 요청 삭제       admin_delete_graduate(graduate_id, reason_code, reason): anonymize_graduates 재사용, 사유·처리자 감사 로그
--  8. 위험도 기준점        risk.thresholds(이미 있음)를 화면에서 바꾸는 risk_threshold_preview / apply_risk_thresholds
--  9. 신청 남용 자동 차단  security_events가 짧은 시간에 반복되면 application_blocks에 차단을 넣고, 차단 중 신청은 apply_blocked
--
-- 다른 에픽의 큰 함수(apply_to_program, toggle_wishlist, run_selection)를 다시 만들지 않으려고
--  - 신청·관심 담기의 체류 자격·자동 차단 검사는 applications·wishlists의 BEFORE 트리거로 하고
--  - 선발 점수·추천·위험도는 기존 함수 이름을 *_base로 바꾼 뒤 같은 이름의 감싸는 함수를 만든다.
-- 이 파일에서 새로 정한 테이블·컬럼·함수·오류 코드·알림 type·settings 키 이름은 모두 임의로 정했다.
-- 숫자는 settings에서 읽는다. 설계서에 없는 숫자는 설명에 (임의 값)으로 적었다.

-- ═════════════ 0. 설정값 ═════════════

insert into public.settings (key, value, description) values
  ('appeal.result_window_days', '7'::jsonb,
   '선발 결과 이의 신청을 받는 기간: 결과 발표 후 며칠 (임의 값)'),
  ('appeal.result_answer_days', '7'::jsonb,
   '선발 결과 이의 신청 답변 기한: 접수 후 며칠 (설계서 7일)'),
  ('security.auto_block', '{"window_minutes": 10, "min_events": 3, "block_minutes": 30}'::jsonb,
   '신청 남용 자동 차단: window_minutes분 안에 신청·관심 담기 속도 제한 초과·오픈 직후 반복 요청 기록이 min_events번 쌓이면 block_minutes분 동안 신청을 막는다 (모두 임의 값)')
on conflict (key) do nothing;

-- ═════════════ 1. 스키마 ═════════════

-- 신청 상태에 "기업 사정 취소"(company_cancelled)를 더한다. 제한·감점 없음.
alter table public.applications drop constraint applications_status_check;
alter table public.applications add constraint applications_status_check check (
  status in ('submitted', 'selected', 'confirmed', 'waitlisted', 'rejected', 'cancelled', 'forfeited', 'op_cancelled',
             'completed', 'no_show', 'company_cancelled')
);

-- 체류 자격. null이면 내국인(citizen)으로 본다.
-- citizen(내국인) d2(유학) d10(구직) e7(특정활동) f2(거주) f4(재외동포) f5(영주) f6(결혼이민) other(기타) — 목록은 임의 값
alter table public.graduates add column residence_status text check (
  residence_status in ('citizen', 'd2', 'd10', 'e7', 'f2', 'f4', 'f5', 'f6', 'other')
);

-- 선발 결과 이의 신청: 신청 하나에 하나, 답변 기한
alter table public.appeals add column due_at timestamptz;
create unique index appeals_application_uniq on public.appeals (application_id) where application_id is not null;

-- 보안 이벤트에 자동 차단 기록을 더한다
alter table public.security_events drop constraint security_events_kind_check;
alter table public.security_events add constraint security_events_kind_check check (
  kind in ('rate_limited', 'open_burst', 'login_locked', 'identity_locked', 'apply_blocked')
);

-- 결과 정정 이력 (발표 뒤 바꾼 결과는 모두 여기 남는다)
create table public.result_corrections (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete cascade,
  program_id uuid not null references public.programs (id) on delete cascade,
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  from_status text not null,
  to_status text not null,
  reason text not null,
  appeal_id uuid references public.appeals (id) on delete set null, -- 이의 신청을 받아들여 정정한 경우
  corrected_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index result_corrections_program_idx on public.result_corrections (program_id, created_at desc);
create index result_corrections_graduate_idx on public.result_corrections (graduate_id, created_at desc);

-- 신청 자동 차단
create table public.application_blocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  reason text not null default 'repeated_abuse',
  event_count int not null default 0,
  blocked_from timestamptz not null default now(),
  blocked_until timestamptz not null,
  lifted_at timestamptz,
  lifted_by uuid references public.users (id) on delete set null,
  lift_reason text,
  created_at timestamptz not null default now(),
  check (blocked_from < blocked_until)
);
create index application_blocks_user_idx on public.application_blocks (user_id, blocked_until desc);

alter table public.result_corrections enable row level security;
alter table public.application_blocks enable row level security;
revoke all on table public.result_corrections, public.application_blocks from anon, authenticated;
grant select on table public.result_corrections, public.application_blocks to authenticated;

-- 정정 이력: 본인, 그 프로그램 운영 상담사, 관리자
create policy result_corrections_select on public.result_corrections
  for select to authenticated
  using (
    graduate_id = (select auth.uid())
    or (select public.is_program_operator(program_id))
    or (select public.is_admin())
  );

-- 차단: 본인(언제까지 막혔는지), 관리자
create policy application_blocks_select on public.application_blocks
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- ═════════════ 2. 체류 자격 (자격 조건) ═════════════

-- 체류 자격 코드 → 화면 라벨 (lib/scoring/residence.ts RESIDENCE_LABELS와 같음)
create function public.residence_label(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_code
    when 'citizen' then '내국인'
    when 'd2' then 'D-2(유학)'
    when 'd10' then 'D-10(구직)'
    when 'e7' then 'E-7(특정활동)'
    when 'f2' then 'F-2(거주)'
    when 'f4' then 'F-4(재외동포)'
    when 'f5' then 'F-5(영주)'
    when 'f6' then 'F-6(결혼이민)'
    when 'other' then '기타 체류 자격'
    else p_code
  end
$$;

-- 체류 자격 조건을 못 맞추면 true. 조건이 없거나 비어 있으면 false. 체류 자격이 없으면 내국인으로 본다.
create function public.residence_ineligible(p_residence text, p_elig jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(p_elig) = 'object'
    and jsonb_typeof(p_elig -> 'residence_statuses') = 'array'
    and jsonb_array_length(p_elig -> 'residence_statuses') > 0
    and not ((p_elig -> 'residence_statuses') ? coalesce(p_residence, 'citizen')),
    false)
$$;

-- 체류 자격 미달 문구 ("D-10(구직)·F-2(거주) 체류 자격만 가능")
create function public.residence_message(p_elig jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select array_to_string(
    array(select public.residence_label(x) from jsonb_array_elements_text(p_elig -> 'residence_statuses') x),
    '·'
  ) || ' 체류 자격만 가능'
$$;

-- lib/scoring/common.ts checkEligibility 전체와 같은 판정: selection_check_eligibility + 체류 자격.
-- 반환: {eligible, failures: [...], messages: [...]}. 테스트(TS·SQL 일치)와 선발 점수가 쓴다.
create function public.check_eligibility_full(
  p_dept text, p_degree text, p_grad_date date, p_residence text, p_elig jsonb, p_at timestamptz
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v jsonb := public.selection_check_eligibility(p_dept, p_degree, p_grad_date, p_elig, p_at);
begin
  if public.residence_ineligible(p_residence, p_elig) then
    v := jsonb_build_object(
      'eligible', false,
      'failures', (v -> 'failures') || '["residence"]'::jsonb,
      'messages', (v -> 'messages') || to_jsonb(public.residence_message(p_elig))
    );
  end if;
  return v;
end;
$$;

-- ═════════════ 3. 신청·관심 담기 트리거: 자동 차단, 체류 자격 ═════════════

-- 지금 신청이 막혀 있으면 그 끝 시각, 아니면 null
create function public.active_application_block(p_user_id uuid, p_at timestamptz default now())
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(b.blocked_until)
  from public.application_blocks b
  where b.user_id = p_user_id and b.lifted_at is null
    and b.blocked_from <= p_at and b.blocked_until > p_at
$$;

-- 졸업생 본인이 신청을 넣거나(insert) 취소한 신청을 다시 살릴 때(update cancelled → 접수·확정·대기)만 본다.
-- 상담사·관리자·예약 작업이 바꾸는 상태(선발, 승격, 정정 등)에는 끼어들지 않는다.
-- 순서: 자동 차단(apply_blocked, DETAIL 끝 시각) → 체류 자격(not_eligible, DETAIL 'residence')
create function public.applications_exceptions_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_until timestamptz;
  v_res text;
  v_elig jsonb;
begin
  if auth.uid() is distinct from new.graduate_id then
    return new;
  end if;
  if tg_op = 'UPDATE' and not (old.status = 'cancelled' and new.status in ('submitted', 'confirmed', 'waitlisted')) then
    return new;
  end if;
  v_until := public.active_application_block(new.graduate_id, now());
  if v_until is not null then
    raise exception 'apply_blocked' using detail = v_until::text;
  end if;
  select g.residence_status into v_res from public.graduates g where g.user_id = new.graduate_id;
  select p.eligibility into v_elig from public.programs p where p.id = new.program_id;
  if public.residence_ineligible(v_res, v_elig) then
    raise exception 'not_eligible' using detail = 'residence';
  end if;
  return new;
end;
$$;

create trigger applications_exceptions_guard
before insert or update of status on public.applications
for each row execute function public.applications_exceptions_guard();

-- 관심 담기에도 체류 자격을 본다 (toggle_wishlist의 자격 검사와 같은 자리)
create function public.wishlists_residence_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res text;
  v_elig jsonb;
begin
  if auth.uid() is distinct from new.graduate_id then
    return new;
  end if;
  select g.residence_status into v_res from public.graduates g where g.user_id = new.graduate_id;
  select p.eligibility into v_elig from public.programs p where p.id = new.program_id;
  if public.residence_ineligible(v_res, v_elig) then
    raise exception 'not_eligible' using detail = 'residence';
  end if;
  return new;
end;
$$;

create trigger wishlists_residence_guard
before insert on public.wishlists
for each row execute function public.wishlists_residence_guard();

-- ═════════════ 4. 선발 점수·추천을 체류 자격까지 보게 감싼다 ═════════════

alter function public.selection_score(uuid, timestamptz, jsonb) rename to selection_score_base;

-- selection_score_base 결과에 체류 자격을 더한다 (lib/scoring/selection.ts selectionScore와 같은 결과).
-- 자격 미달이면 자격 점수를 0으로, 총점에서 그만큼 빼고, 이유 문구 끝에 체류 자격 문구를 붙인다.
create function public.selection_score(p_application_id uuid, p_as_of timestamptz, p_weights jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb := public.selection_score_base(p_application_id, p_as_of, p_weights);
  v_res text;
  v_elig jsonb;
  v_points int;
  v_total int;
begin
  select g.residence_status, p.eligibility into v_res, v_elig
  from public.applications a
  join public.graduates g on g.user_id = a.graduate_id
  join public.programs p on p.id = a.program_id
  where a.id = p_application_id;
  if not public.residence_ineligible(v_res, v_elig) then
    return v;
  end if;
  v_points := coalesce((v #>> '{score_detail,eligibility}')::int, 0);
  v_total := (v ->> 'score')::int - v_points;
  v := jsonb_set(v, '{score}', to_jsonb(v_total));
  v := jsonb_set(v, '{eligible}', 'false'::jsonb);
  v := jsonb_set(v, '{score_detail,eligibility}', '0'::jsonb);
  v := jsonb_set(v, '{score_detail,total}', to_jsonb(v_total));
  v := jsonb_set(v, '{score_detail,basis,eligible}', 'false'::jsonb);
  v := jsonb_set(v, '{score_detail,basis,eligibility_messages}',
                 coalesce(v #> '{score_detail,basis,eligibility_messages}', '[]'::jsonb)
                   || to_jsonb(public.residence_message(v_elig)));
  return v;
end;
$$;

alter function public.compute_recommendations(uuid, timestamptz) rename to compute_recommendations_base;

-- 체류 자격이 맞지 않는 프로그램은 not_eligible로 뺀다 (lib/scoring/recommend.ts의 제외 순서: closed 다음)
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
  v_res text;
begin
  select g.residence_status into v_res from public.graduates g where g.user_id = p_graduate_id;
  return query
  select b.item_type, b.item_id, b.kind,
         case when x.bad then null else b.score end,
         case when x.bad then null else b.factors end,
         b.deadline, b.item_created_at,
         case
           when not x.bad or 'not_eligible' = any (b.exclusions) then b.exclusions
           when 'closed' = any (b.exclusions)
             then array['closed', 'not_eligible'] || array(select e from unnest(b.exclusions) e where e <> 'closed')
           else array['not_eligible'] || b.exclusions
         end
  from public.compute_recommendations_base(p_graduate_id, p_now) b
  left join public.programs p on b.item_type = 'program' and p.id = b.item_id
  cross join lateral (
    select p.id is not null and public.residence_ineligible(v_res, p.eligibility) as bad
  ) x;
end;
$$;

-- ═════════════ 5. 졸업 예정자 위험도 제외 ═════════════

-- 졸업일이 한국 날짜로 아직 오지 않았으면 true (lib/scoring/pre-graduation.ts isBeforeGraduation)
create function public.is_before_graduation(p_grad_date date, p_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_grad_date is not null and p_grad_date > (p_at at time zone 'Asia/Seoul')::date
$$;

alter function public.compute_risk(uuid, timestamptz) rename to compute_risk_base;

-- 졸업 예정이면 점수를 매기지 않는다: {score 0, level null(위기 신호가 있으면 urgent), reasons, excluded: 'pre_graduation'}
create function public.compute_risk(p_graduate_id uuid, p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_grad date;
  v_crisis boolean;
begin
  select g.grad_date into v_grad from public.graduates g where g.user_id = p_graduate_id;
  if not found then
    return null;
  end if;
  if not public.is_before_graduation(v_grad, p_now) then
    return public.compute_risk_base(p_graduate_id, p_now);
  end if;
  v_crisis := public.has_open_crisis(p_graduate_id);
  return jsonb_build_object(
    'score', 0,
    'level', case when v_crisis then 'urgent' end,
    'reasons', case when v_crisis
                    then jsonb_build_array(jsonb_build_object('code', 'crisis_signal', 'label', '위기 신호', 'points', 0))
                    else '[]'::jsonb end,
    'paused', '[]'::jsonb,
    'excluded', 'pre_graduation'
  );
end;
$$;

alter function public.recompute_risk_at(uuid, timestamptz) rename to recompute_risk_at_base;

-- 졸업 예정이고 위기 신호가 없으면 risk_scores 행을 지운다(대시보드에서 빠짐). 나머지는 그대로.
create function public.recompute_risk_at(p_graduate_id uuid, p_now timestamptz)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_grad date;
  v_status text;
  v_old text;
begin
  select g.grad_date, g.status into v_grad, v_status from public.graduates g where g.user_id = p_graduate_id;
  if v_status is null then
    return null;
  end if;
  if v_status <> 'closed' and public.is_before_graduation(v_grad, p_now)
     and not public.has_open_crisis(p_graduate_id) then
    select s.level into v_old from public.risk_scores s where s.graduate_id = p_graduate_id for update;
    delete from public.risk_scores where graduate_id = p_graduate_id;
    return jsonb_build_object('graduate_id', p_graduate_id, 'level', null, 'previous_level', v_old,
                              'excluded', true, 'exclusion', 'pre_graduation');
  end if;
  return public.recompute_risk_at_base(p_graduate_id, p_now);
end;
$$;

-- ═════════════ 6. 기업 사정 취소 ═════════════

-- cancel_by_company(application_id, reason): 운영 상담사·관리자. 선발·확정된 신청을 "기업 사정 취소"로 바꾼다.
-- 신청 제한·늦은 취소·선발 점수 감점이 생기지 않는다(최근 참여 감점은 확정·수료만 센다).
-- 빈자리를 대기자에게 자동으로 넘기지 않는다(기업이 채용을 접은 경우가 많음, 임의 규칙). 필요하면 대기 승격을 따로 부른다.
-- 반환: {application_id, program_id, previous_status, status, changed}
-- 오류: not_authenticated, not_found, forbidden, reason_required, invalid_input, invalid_transition
create function public.cancel_by_company(p_application_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_app public.applications;
  v_prog public.programs;
  v_event uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_app from public.applications where id = p_application_id;
  if not found then
    raise exception 'not_found';
  end if;
  if not (public.is_program_operator(v_app.program_id) or public.is_admin()) then
    raise exception 'forbidden';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;
  if char_length(v_reason) > 500 or public.staff_text_has_html(v_reason) then
    raise exception 'invalid_input';
  end if;
  -- 잠금 순서: 프로그램 → 신청
  select * into v_prog from public.programs where id = v_app.program_id for update;
  select * into v_app from public.applications where id = p_application_id for update;

  if v_app.status = 'company_cancelled' then
    return jsonb_build_object('application_id', v_app.id, 'program_id', v_app.program_id,
                              'previous_status', v_app.status, 'status', v_app.status, 'changed', false);
  end if;
  if v_app.status not in ('selected', 'confirmed') then
    raise exception 'invalid_transition' using detail = v_app.status || ' -> company_cancelled';
  end if;

  update public.applications
     set status = 'company_cancelled', confirm_due_at = null, waitlist_no = null
   where id = v_app.id;
  perform public.skip_confirm_reminders(v_app.id);
  v_event := public.record_application_event(v_app.id, v_app.status, 'company_cancelled', auth.uid(), v_reason);
  perform public.enqueue_notification(
    v_app.graduate_id, 'company_cancelled', v_app.id::text || ':' || v_event,
    jsonb_build_object('application_id', v_app.id, 'program_id', v_prog.id, 'program_title', v_prog.title,
                       'org_name', v_prog.org_name, 'reason', v_reason));
  perform public.log_audit('application_company_cancelled', v_app.id::text,
    jsonb_build_object('program_id', v_prog.id, 'graduate_id', v_app.graduate_id, 'from_status', v_app.status,
                       'reason', v_reason));

  return jsonb_build_object('application_id', v_app.id, 'program_id', v_app.program_id,
                            'previous_status', v_app.status, 'status', 'company_cancelled', 'changed', true);
end;
$$;

-- ═════════════ 7. 결과 정정 ═════════════

-- correct_result(application_id, status, reason, appeal_id?): 운영 상담사·관리자. 발표된 결과(선발·대기·탈락)를 바꾼다.
--  - 확정·수료·불참·취소된 신청과 시작한 프로그램은 정정하지 않는다(임의 규칙).
--  - 선발로 바꿀 때 자리가 정원만큼 차 있으면 over_capacity. 다른 사람을 먼저 정정해 자리를 비운다.
--  - 선발로 바꾸면 지금부터 확정 시간(confirm_hours)을 다시 준다. 대기로 바꾸면 대기 맨 뒤.
--  - 해당자에게 정정 알림(result_corrected), 이력(result_corrections, application_events), 감사 로그.
--  - 같은 상태로 다시 부르면 바꾸지 않는다(멱등).
-- 반환: {application_id, program_id, previous_status, status, waitlist_no, confirm_due_at, correction_id, changed}
-- 오류: not_authenticated, not_found, forbidden, reason_required, invalid_input, invalid_status, not_published,
--       invalid_transition, program_started, over_capacity
create function public.correct_result(p_application_id uuid, p_status text, p_reason text, p_appeal_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_app public.applications;
  v_prog public.programs;
  v_published timestamptz;
  v_seats int;
  v_wait_no int;
  v_due timestamptz;
  v_event uuid;
  v_corr uuid;
  v_from text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_app from public.applications where id = p_application_id;
  if not found then
    raise exception 'not_found';
  end if;
  if not (public.is_program_operator(v_app.program_id) or public.is_admin()) then
    raise exception 'forbidden';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;
  if char_length(v_reason) > 500 or public.staff_text_has_html(v_reason) then
    raise exception 'invalid_input';
  end if;
  if p_status is null or p_status not in ('selected', 'waitlisted', 'rejected') then
    raise exception 'invalid_status';
  end if;
  if p_appeal_id is not null and not exists (
    select 1 from public.appeals ap where ap.id = p_appeal_id and ap.application_id = p_application_id
  ) then
    raise exception 'invalid_input' using detail = 'appeal';
  end if;

  select * into v_prog from public.programs where id = v_app.program_id for update;
  select * into v_app from public.applications where id = p_application_id for update;
  select r.published_at into v_published from public.selection_runs r where r.program_id = v_app.program_id;
  if v_published is null then
    raise exception 'not_published';
  end if;

  if v_app.status = p_status then
    return jsonb_build_object('application_id', v_app.id, 'program_id', v_app.program_id,
      'previous_status', v_app.status, 'status', v_app.status, 'waitlist_no', v_app.waitlist_no,
      'confirm_due_at', v_app.confirm_due_at, 'correction_id', null, 'changed', false);
  end if;
  if v_app.status not in ('selected', 'waitlisted', 'rejected') then
    raise exception 'invalid_transition' using detail = v_app.status || ' -> ' || p_status;
  end if;
  if v_prog.starts_at is not null and clock_timestamp() >= v_prog.starts_at then
    raise exception 'program_started';
  end if;

  if p_status = 'selected' then
    select count(*) into v_seats from public.applications
     where program_id = v_prog.id and status in ('selected', 'confirmed', 'completed', 'no_show');
    if v_seats >= v_prog.capacity then
      raise exception 'over_capacity' using detail = v_seats || ' >= ' || v_prog.capacity;
    end if;
    v_due := now() + make_interval(hours => v_prog.confirm_hours);
  elsif p_status = 'waitlisted' then
    select coalesce(max(waitlist_no), 0) + 1 into v_wait_no from public.applications
     where program_id = v_prog.id and status = 'waitlisted';
  end if;

  v_from := v_app.status;
  update public.applications
     set status = p_status, waitlist_no = v_wait_no, decided_at = now(), confirm_due_at = v_due
   where id = v_app.id
  returning * into v_app;
  if v_app.status <> 'selected' then
    perform public.skip_confirm_reminders(v_app.id);
  end if;

  v_event := public.record_application_event(v_app.id, v_from, p_status, auth.uid(), v_reason);
  insert into public.result_corrections (application_id, program_id, graduate_id, from_status, to_status, reason,
                                         appeal_id, corrected_by)
  values (v_app.id, v_prog.id, v_app.graduate_id, v_from, p_status, v_reason, p_appeal_id, auth.uid())
  returning id into v_corr;

  if p_status = 'selected' then
    perform public.schedule_confirm_reminders(v_app, v_prog.title, 'correction:' || v_corr);
  end if;
  perform public.renumber_waitlist(v_prog.id);
  select * into v_app from public.applications where id = v_app.id;

  perform public.enqueue_notification(
    v_app.graduate_id, 'result_corrected', v_app.id::text || ':' || v_corr,
    jsonb_build_object('application_id', v_app.id, 'program_id', v_prog.id, 'program_title', v_prog.title,
                       'from_status', v_from,
                       'result', p_status, 'reason', v_reason,
                       'waitlist_no', v_app.waitlist_no, 'confirm_due_at', v_app.confirm_due_at));
  perform public.log_audit('result_corrected', v_app.id::text,
    jsonb_build_object('program_id', v_prog.id, 'graduate_id', v_app.graduate_id, 'correction_id', v_corr,
                       'from_status', v_from, 'to_status', p_status, 'reason', v_reason, 'appeal_id', p_appeal_id));

  return jsonb_build_object('application_id', v_app.id, 'program_id', v_app.program_id,
    'previous_status', v_from,
    'status', v_app.status, 'waitlist_no', v_app.waitlist_no, 'confirm_due_at', v_app.confirm_due_at,
    'correction_id', v_corr, 'changed', true);
end;
$$;

-- ═════════════ 8. 선발 결과 이의 신청 ═════════════

-- 선발 결과 이의 신청을 다룰 수 있는 사람: 관리자, 그 프로그램 운영 상담사 (담당 상담사는 알림만 받는다, 임의 규칙)
create function public.can_handle_result_appeal(p_application_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.applications a
    where a.id = p_application_id
      and (public.is_admin() or public.is_program_operator(a.program_id))
  )
$$;

-- submit_result_appeal(application_id, reason): 졸업생 본인. 발표된 결과가 탈락·대기일 때, 발표 후 appeal.result_window_days일 안.
-- 답변 기한은 접수 후 appeal.result_answer_days일(설계서 7일). 운영 상담사·담당 상담사에게 알린다.
-- 반환: {appeal_id, application_id, status, due_at}
-- 오류: not_authenticated, not_found, reason_required, invalid_input, not_published, invalid_state, appeal_closed, appeal_exists
create function public.submit_result_appeal(p_application_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_app public.applications;
  v_prog public.programs;
  v_published timestamptz;
  v_window int := coalesce((public.get_setting('appeal.result_window_days'))::int, 7);
  v_answer int := coalesce((public.get_setting('appeal.result_answer_days'))::int, 7);
  v_appeal public.appeals;
  v_staff uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_app from public.applications where id = p_application_id and graduate_id = v_uid for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'invalid_input' using detail = 'reason_too_long';
  end if;
  select r.published_at into v_published from public.selection_runs r where r.program_id = v_app.program_id;
  if v_published is null then
    raise exception 'not_published';
  end if;
  if exists (select 1 from public.appeals where application_id = p_application_id) then
    raise exception 'appeal_exists';
  end if;
  if v_app.status not in ('rejected', 'waitlisted') then
    raise exception 'invalid_state' using detail = v_app.status;
  end if;
  if now() > v_published + make_interval(days => v_window) then
    raise exception 'appeal_closed' using detail = (v_published + make_interval(days => v_window))::text;
  end if;

  begin
    insert into public.appeals (graduate_id, application_id, reason, due_at)
    values (v_uid, p_application_id, v_reason, now() + make_interval(days => v_answer))
    returning * into v_appeal;
  exception when unique_violation then
    raise exception 'appeal_exists';
  end;

  select * into v_prog from public.programs where id = v_app.program_id;
  for v_staff in
    select g.counselor_id from public.graduates g where g.user_id = v_uid and g.counselor_id is not null
    union
    select po.counselor_id from public.program_operators po where po.program_id = v_app.program_id
  loop
    perform public.enqueue_notification(
      v_staff, 'result_appeal_submitted', v_appeal.id::text,
      jsonb_build_object('appeal_id', v_appeal.id, 'application_id', p_application_id, 'program_id', v_prog.id,
                         'program_title', v_prog.title, 'graduate_id', v_uid, 'due_at', v_appeal.due_at));
  end loop;

  return jsonb_build_object('appeal_id', v_appeal.id, 'application_id', p_application_id,
                            'status', v_appeal.status, 'due_at', v_appeal.due_at);
end;
$$;

-- answer_appeal: 불참 제한 이의(20261215002000)는 그대로, 선발 결과 이의(application_id)를 더한다.
-- 선발 결과 이의를 받아들여도 결과를 저절로 바꾸지 않는다. 화면에서 correct_result(…, appeal_id)로 정정한다.
create or replace function public.answer_appeal(p_appeal_id uuid, p_decision text, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_appeal public.appeals;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_lifted boolean := false;
  v_result boolean;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_appeal from public.appeals where id = p_appeal_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  v_result := v_appeal.penalty_id is null;
  if v_result then
    if not public.can_handle_result_appeal(v_appeal.application_id) then
      raise exception 'forbidden';
    end if;
  elsif not public.can_handle_penalty(v_appeal.penalty_id) then
    raise exception 'forbidden';
  end if;
  if p_decision is null or p_decision not in ('accepted', 'rejected') then
    raise exception 'invalid_decision';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;

  if v_appeal.status <> 'pending' then
    if v_appeal.status <> p_decision then
      raise exception 'already_answered';
    end if;
    return jsonb_build_object(
      'appeal_id', p_appeal_id,
      'penalty_id', v_appeal.penalty_id,
      'application_id', v_appeal.application_id,
      'status', v_appeal.status,
      'penalty_lifted', not v_result and v_appeal.status = 'accepted',
      'already_answered', true
    );
  end if;

  update public.appeals
  set status = p_decision, answered_by = auth.uid(), answer_reason = v_reason, answered_at = now()
  where id = p_appeal_id;

  if not v_result and p_decision = 'accepted' then
    perform public.lift_penalty(v_appeal.penalty_id, v_reason);
    v_lifted := true;
  end if;

  if v_result then
    perform public.enqueue_notification(
      v_appeal.graduate_id,
      'result_appeal_answered',
      p_appeal_id::text,
      jsonb_build_object(
        'appeal_id', p_appeal_id,
        'application_id', v_appeal.application_id,
        'program_title', (select p.title from public.applications a join public.programs p on p.id = a.program_id
                          where a.id = v_appeal.application_id),
        'decision', p_decision,
        'reason', v_reason
      )
    );
    perform public.log_audit('result_appeal_answered', p_appeal_id::text,
      jsonb_build_object('application_id', v_appeal.application_id, 'decision', p_decision,
                         'overdue', v_appeal.due_at is not null and now() > v_appeal.due_at));
  else
    perform public.enqueue_notification(
      v_appeal.graduate_id,
      'appeal_answered',
      p_appeal_id::text,
      jsonb_build_object(
        'appeal_id', p_appeal_id,
        'penalty_id', v_appeal.penalty_id,
        'decision', p_decision,
        'reason', v_reason
      )
    );
  end if;

  return jsonb_build_object(
    'appeal_id', p_appeal_id,
    'penalty_id', v_appeal.penalty_id,
    'application_id', v_appeal.application_id,
    'status', p_decision,
    'penalty_lifted', v_lifted,
    'already_answered', false
  );
end;
$$;

-- 상담사·관리자: 내가 답할 수 있는 선발 결과 이의 신청 (p_program_id가 null이면 전체, p_status가 null이면 모든 상태)
create function public.result_appeals(p_program_id uuid default null, p_status text default 'pending')
returns table (
  appeal_id uuid,
  application_id uuid,
  program_id uuid,
  program_title text,
  graduate_id uuid,
  graduate_name text,
  application_status text,
  reason text,
  status text,
  answer_reason text,
  answered_at timestamptz,
  created_at timestamptz,
  due_at timestamptz,
  overdue boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  return query
  select ap.id, a.id, p.id, p.title, ap.graduate_id, u.name, a.status, ap.reason, ap.status,
         ap.answer_reason, ap.answered_at, ap.created_at, ap.due_at,
         ap.status = 'pending' and ap.due_at is not null and now() > ap.due_at
  from public.appeals ap
  join public.applications a on a.id = ap.application_id
  join public.programs p on p.id = a.program_id
  left join public.users u on u.id = ap.graduate_id
  where (p_program_id is null or a.program_id = p_program_id)
    and (p_status is null or ap.status = p_status)
    and public.can_handle_result_appeal(a.id)
  order by ap.status = 'pending' desc, ap.due_at nulls last, ap.created_at;
end;
$$;

-- 상담사·관리자: 프로그램의 결과 정정 이력
create function public.program_result_corrections(p_program_id uuid)
returns table (
  correction_id uuid,
  application_id uuid,
  graduate_name text,
  from_status text,
  to_status text,
  reason text,
  appeal_id uuid,
  corrected_by_name text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.is_program_operator(p_program_id) or public.is_admin()) then
    raise exception 'forbidden';
  end if;
  return query
  select c.id, c.application_id, u.name, c.from_status, c.to_status, c.reason, c.appeal_id, s.name, c.created_at
  from public.result_corrections c
  left join public.users u on u.id = c.graduate_id
  left join public.users s on s.id = c.corrected_by
  where c.program_id = p_program_id
  order by c.created_at desc;
end;
$$;

-- ═════════════ 9. 내 정보 내려받기 ═════════════

-- export_my_data(): 졸업생 본인의 프로필·체크인·신청 기록. 감사 로그(self_export)를 남긴다.
-- 반환: {generated_at, profile: {...}, checkins: [...], applications: [{..., events: [...]}]}
-- 오류: not_authenticated, not_registered
create function public.export_my_data()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile jsonb;
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select jsonb_build_object(
           'name', u.name, 'email', u.email, 'student_no', g.student_no, 'dept', g.dept, 'degree', g.degree,
           'grad_date', g.grad_date, 'residence_status', g.residence_status, 'phone', g.phone, 'status', g.status,
           'approval_status', g.approval_status, 'consent_at', g.consent_at, 'consent_optional', g.consent_optional,
           'contact_prefs', g.contact_prefs, 'created_at', g.created_at)
    into v_profile
  from public.graduates g join public.users u on u.id = g.user_id
  where g.user_id = v_uid and g.student_no not like 'purged:%';
  if v_profile is null then
    raise exception 'not_registered';
  end if;

  v_out := jsonb_build_object(
    'generated_at', now(),
    'profile', v_profile,
    'checkins', coalesce((
      select jsonb_agg(jsonb_build_object(
               'created_at', c.created_at, 'status', c.status, 'desired_jobs', to_jsonb(c.desired_jobs),
               'desired_region', c.desired_region, 'desired_employment_type', c.desired_employment_type,
               'stage', c.stage, 'needs', to_jsonb(c.needs), 'mood', c.mood, 'memo', c.memo)
             order by c.created_at)
      from public.checkins c where c.graduate_id = v_uid), '[]'::jsonb),
    'applications', coalesce((
      select jsonb_agg(jsonb_build_object(
               'application_id', a.id, 'program_title', p.title, 'program_type', p.type,
               'selection_type', p.selection_type, 'org_name', p.org_name, 'status', a.status,
               'applied_at', a.applied_at, 'decided_at', a.decided_at, 'confirmed_at', a.confirmed_at,
               'waitlist_no', a.waitlist_no, 'late_cancel', a.late_cancel, 'score', a.score,
               'score_detail', a.score_detail,
               'events', coalesce((
                 select jsonb_agg(jsonb_build_object('from_status', e.from_status, 'to_status', e.to_status,
                                                     'created_at', e.created_at) order by e.created_at)
                 from public.application_events e where e.application_id = a.id and not e.draft), '[]'::jsonb))
             order by a.applied_at)
      from public.applications a join public.programs p on p.id = a.program_id
      where a.graduate_id = v_uid), '[]'::jsonb)
  );

  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (v_uid, 'self_export', v_uid::text,
          jsonb_build_object('checkins', jsonb_array_length(v_out -> 'checkins'),
                             'applications', jsonb_array_length(v_out -> 'applications')));
  return v_out;
end;
$$;

-- ═════════════ 10. 외부 요청에 의한 삭제 (관리자) ═════════════

-- 관리자·담당 상담사: 학번으로 졸업생 찾기 (예외 처리 화면). 파기된 졸업생은 찾지 않는다.
-- 반환: {graduate_id, name, student_no, dept, degree, grad_date, status, residence_status, before_graduation, can_delete} 또는 null
create function public.exception_graduate_lookup(p_student_no text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  select jsonb_build_object(
           'graduate_id', g.user_id, 'name', u.name, 'student_no', g.student_no, 'dept', g.dept,
           'degree', g.degree, 'grad_date', g.grad_date, 'status', g.status,
           'residence_status', g.residence_status,
           'before_graduation', public.is_before_graduation(g.grad_date, now()),
           'can_delete', public.is_admin())
    into v
  from public.graduates g join public.users u on u.id = g.user_id
  where g.student_no = btrim(coalesce(p_student_no, ''))
    and g.student_no not like 'purged:%'
    and (public.is_admin() or public.is_assigned_counselor(g.user_id));
  return v;
end;
$$;

-- set_residence_status(graduate_id, status): 관리자·담당 상담사가 체류 자격을 기록한다(증빙 확인 뒤). null이면 내국인.
-- 반환: {graduate_id, residence_status, changed}. 오류: not_authenticated, forbidden, invalid_input
create function public.set_residence_status(p_graduate_id uuid, p_status text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_status text := nullif(btrim(coalesce(p_status, '')), '');
  v_old text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not (public.is_admin() or public.is_assigned_counselor(p_graduate_id)) then
    raise exception 'forbidden';
  end if;
  if v_status is not null and v_status not in ('citizen', 'd2', 'd10', 'e7', 'f2', 'f4', 'f5', 'f6', 'other') then
    raise exception 'invalid_input' using detail = 'residence_status';
  end if;
  select g.residence_status into v_old from public.graduates g where g.user_id = p_graduate_id for update;
  if not found then
    raise exception 'forbidden';
  end if;
  if v_old is not distinct from v_status then
    return jsonb_build_object('graduate_id', p_graduate_id, 'residence_status', v_status, 'changed', false);
  end if;
  update public.graduates set residence_status = v_status where user_id = p_graduate_id;
  perform public.log_audit('residence_status_set', p_graduate_id::text,
    jsonb_build_object('from', v_old, 'to', v_status));
  return jsonb_build_object('graduate_id', p_graduate_id, 'residence_status', v_status, 'changed', true);
end;
$$;

-- admin_delete_graduate(graduate_id, reason_code, reason): 사망 등 외부 요청에 의한 삭제. 관리자만.
--  reason_code: deceased(사망) / legal_request(법적 요청) / representative_request(가족·대리인 요청) / other(기타) — 임의 값
--  진행 중 신청·상담 예약 취소, 관심 담기·할 일 정리, anonymize_graduates(탈퇴·보존 기간 파기와 같은 파기),
--  감사 로그(graduate_deleted_external: 처리자 = actor_id, 사유 = detail). 로그인 계정과 증빙 파일은 서버 액션이 지운다.
-- 반환: {graduate_id, deleted, already_deleted, cancelled_applications, cancelled_sessions}
-- 오류: not_authenticated, forbidden, not_found, invalid_input(detail: reason_code / reason_required / reason_too_long)
create function public.admin_delete_graduate(p_graduate_id uuid, p_reason_code text, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_purged boolean;
  v_ref record;
  v_prog public.programs;
  v_app public.applications;
  v_s record;
  v_apps int := 0;
  v_sessions int := 0;
  v_auth_error text;
begin
  if v_actor is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_reason_code is null or p_reason_code not in ('deceased', 'legal_request', 'representative_request', 'other') then
    raise exception 'invalid_input' using detail = 'reason_code';
  end if;
  if char_length(v_reason) < 2 then
    raise exception 'invalid_input' using detail = 'reason_required';
  end if;
  if char_length(v_reason) > 500 or public.staff_text_has_html(v_reason) then
    raise exception 'invalid_input' using detail = 'reason_too_long';
  end if;

  select g.student_no like 'purged:%' into v_purged from public.graduates g where g.user_id = p_graduate_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_purged then
    return jsonb_build_object('graduate_id', p_graduate_id, 'deleted', true, 'already_deleted', true,
                              'cancelled_applications', 0, 'cancelled_sessions', 0);
  end if;

  -- 1. 진행 중 신청 취소 (졸업생 → 프로그램 → 신청 순서로 잠근다)
  for v_ref in
    select a.id, a.program_id from public.applications a
     where a.graduate_id = p_graduate_id and a.status in ('submitted', 'selected', 'confirmed', 'waitlisted')
     order by a.applied_at, a.id
  loop
    select * into v_prog from public.programs where id = v_ref.program_id for update;
    select * into v_app from public.applications where id = v_ref.id for update;
    if v_app.status in ('submitted', 'selected', 'confirmed', 'waitlisted') then
      perform public.cancel_application_core(v_app, v_prog, 'cancelled', v_actor, 'external_deletion');
      v_apps := v_apps + 1;
    end if;
  end loop;

  -- 2. 앞으로 있을 상담 예약 취소, 슬롯 비우기
  for v_s in
    select s.id from public.counseling_sessions s
     where s.graduate_id = p_graduate_id and s.status = 'booked' and s.scheduled_at > now()
     for update
  loop
    update public.counseling_sessions set status = 'cancelled', cancelled_at = now(), cancelled_by = v_actor
     where id = v_s.id;
    update public.counselor_slots set booked_session_id = null where booked_session_id = v_s.id;
    perform public.skip_counseling_reminders(v_s.id);
    v_sessions := v_sessions + 1;
  end loop;

  -- 3. 앞으로의 의사 표시와 상담사 할 일 정리
  delete from public.wishlists w where w.graduate_id = p_graduate_id;
  delete from public.next_round_alerts n where n.graduate_id = p_graduate_id;
  update public.counselor_tasks t set done_at = now() where t.graduate_id = p_graduate_id and t.done_at is null;
  delete from public.risk_scores r where r.graduate_id = p_graduate_id;

  -- 4. 개인 식별 정보 파기 (알림도 지워진다)
  v_auth_error := public.anonymize_graduates(array[p_graduate_id]);

  -- 5. 감사 로그: 처리자(actor_id)와 사유
  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (v_actor, 'graduate_deleted_external', p_graduate_id::text,
          jsonb_build_object('reason_code', p_reason_code, 'reason', v_reason, 'cancelled_applications', v_apps,
                             'cancelled_sessions', v_sessions, 'auth_error', v_auth_error));

  return jsonb_build_object('graduate_id', p_graduate_id, 'deleted', true, 'already_deleted', false,
                            'cancelled_applications', v_apps, 'cancelled_sessions', v_sessions);
end;
$$;

-- ═════════════ 11. 위험도 기준점 조정 ═════════════

-- 기준점을 바꾸면 등급이 어떻게 나뉘는지 미리 본다 (지금 저장된 점수 기준). 관리자만.
-- 위기 신호가 있는 사람은 점수와 상관없이 긴급이다.
-- 반환: {current: {caution, urgent}, counts_now: {watch, caution, urgent}, counts_new: {...}, scores: [{score, count}], total}
create function public.risk_threshold_preview(p_caution int, p_urgent int)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  th jsonb := coalesce(public.get_setting('risk.thresholds'), '{}'::jsonb);
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_caution is null or p_urgent is null or p_caution < 1 or p_urgent <= p_caution or p_urgent > 100 then
    raise exception 'invalid_input' using detail = 'thresholds';
  end if;
  return (
    with s as (
      select r.score, r.level,
             exists (select 1 from jsonb_array_elements(r.reasons) x where x ->> 'code' = 'crisis_signal') as crisis
      from public.risk_scores r
    ), n as (
      select score, level,
             case when crisis or score >= p_urgent then 'urgent' when score >= p_caution then 'caution' else 'watch' end
               as new_level
      from s
    )
    select jsonb_build_object(
      'current', jsonb_build_object('caution', coalesce((th ->> 'caution')::int, 3), 'urgent', coalesce((th ->> 'urgent')::int, 6)),
      'proposed', jsonb_build_object('caution', p_caution, 'urgent', p_urgent),
      'total', (select count(*) from n),
      'counts_now', jsonb_build_object(
        'watch', (select count(*) from n where level = 'watch'),
        'caution', (select count(*) from n where level = 'caution'),
        'urgent', (select count(*) from n where level = 'urgent')),
      'counts_new', jsonb_build_object(
        'watch', (select count(*) from n where new_level = 'watch'),
        'caution', (select count(*) from n where new_level = 'caution'),
        'urgent', (select count(*) from n where new_level = 'urgent')),
      'scores', coalesce((select jsonb_agg(jsonb_build_object('score', score, 'count', c) order by score)
                          from (select score, count(*) as c from n group by score) g), '[]'::jsonb)
    )
  );
end;
$$;

-- apply_risk_thresholds(caution, urgent): 기준점 저장(update_setting, 변경 전후는 settings 감사 트리거가 남김)과
-- 저장된 점수로 등급이 바뀌는 사람만 바로 다시 계산한다(recompute_risk_at: 새로 긴급이 된 사람은 담당 상담사 알림).
-- 반환: {caution, urgent, changed, recomputed}
create function public.apply_risk_thresholds(p_caution int, p_urgent int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_set jsonb;
  v_id uuid;
  n int := 0;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_caution is null or p_urgent is null or p_caution < 1 or p_urgent <= p_caution or p_urgent > 100 then
    raise exception 'invalid_input' using detail = 'thresholds';
  end if;
  v_set := public.update_setting('risk.thresholds', jsonb_build_object('caution', p_caution, 'urgent', p_urgent));
  for v_id in
    select r.graduate_id from public.risk_scores r
    where r.level is distinct from (
      case when exists (select 1 from jsonb_array_elements(r.reasons) x where x ->> 'code' = 'crisis_signal')
                or r.score >= p_urgent then 'urgent'
           when r.score >= p_caution then 'caution' else 'watch' end)
    order by r.graduate_id
  loop
    perform public.recompute_risk_at(v_id, now());
    n := n + 1;
  end loop;
  return jsonb_build_object('caution', p_caution, 'urgent', p_urgent, 'changed', v_set -> 'changed', 'recomputed', n);
end;
$$;

-- ═════════════ 12. 신청 남용 자동 차단 ═════════════

-- 신청·관심 담기의 속도 제한 초과(rate_limited)나 오픈 직후 반복 요청(open_burst)이 기록될 때마다,
-- 같은 사람의 최근 window_minutes분 기록이 min_events번 이상이면 block_minutes분 동안 신청을 막는다.
-- 이미 막혀 있으면 새로 만들지 않는다. 차단도 security_events(apply_blocked)에 남긴다.
create function public.security_events_auto_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cfg jsonb := coalesce(public.get_setting('security.auto_block'), '{}'::jsonb);
  v_window int := greatest(coalesce((v_cfg ->> 'window_minutes')::int, 10), 1);
  v_min int := greatest(coalesce((v_cfg ->> 'min_events')::int, 3), 1);
  v_minutes int := greatest(coalesce((v_cfg ->> 'block_minutes')::int, 30), 1);
  v_count int;
  v_until timestamptz;
  v_block uuid;
begin
  if new.user_id is null or new.kind not in ('rate_limited', 'open_burst')
     or coalesce(new.action, '') not in ('apply', 'wishlist') then
    return null;
  end if;
  if not exists (select 1 from public.users u where u.id = new.user_id and u.role = 'graduate') then
    return null;
  end if;
  if public.active_application_block(new.user_id, new.created_at) is not null then
    return null;
  end if;
  select count(*) into v_count
  from public.security_events e
  where e.user_id = new.user_id
    and e.kind in ('rate_limited', 'open_burst')
    and e.action in ('apply', 'wishlist')
    and e.created_at > new.created_at - make_interval(mins => v_window)
    and e.created_at <= new.created_at;
  if v_count < v_min then
    return null;
  end if;
  v_until := new.created_at + make_interval(mins => v_minutes);
  insert into public.application_blocks (user_id, reason, event_count, blocked_from, blocked_until)
  values (new.user_id, 'repeated_abuse', v_count, new.created_at, v_until)
  returning id into v_block;
  insert into public.security_events (user_id, kind, action, detail, created_at)
  values (new.user_id, 'apply_blocked', 'apply',
          jsonb_build_object('block_id', v_block, 'event_count', v_count, 'blocked_until', v_until,
                             'window_minutes', v_window), new.created_at);
  return null;
end;
$$;

create trigger security_events_auto_block
after insert on public.security_events
for each row execute function public.security_events_auto_block();

-- 관리자: 차단 목록 (p_active_only면 지금 막힌 것만)
create function public.list_application_blocks(p_active_only boolean default true)
returns table (
  block_id uuid,
  user_id uuid,
  user_name text,
  student_no text,
  reason text,
  event_count int,
  blocked_from timestamptz,
  blocked_until timestamptz,
  lifted_at timestamptz,
  lift_reason text,
  active boolean
)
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
  select b.id, b.user_id, u.name, g.student_no, b.reason, b.event_count, b.blocked_from, b.blocked_until,
         b.lifted_at, b.lift_reason, b.lifted_at is null and b.blocked_until > now()
  from public.application_blocks b
  left join public.users u on u.id = b.user_id
  left join public.graduates g on g.user_id = b.user_id
  where not coalesce(p_active_only, true) or (b.lifted_at is null and b.blocked_until > now())
  order by b.blocked_from desc
  limit 200;
end;
$$;

-- 관리자: 차단 풀기 (사유 필수, 감사 로그). 이미 풀렸으면 그대로.
create function public.lift_application_block(p_block_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v public.application_blocks;
  v_already boolean;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if v_reason is null then
    raise exception 'reason_required';
  end if;
  if char_length(v_reason) > 500 or public.staff_text_has_html(v_reason) then
    raise exception 'invalid_input';
  end if;
  select * into v from public.application_blocks where id = p_block_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  v_already := v.lifted_at is not null;
  if not v_already then
    update public.application_blocks
       set lifted_at = now(), lifted_by = auth.uid(), lift_reason = v_reason
     where id = p_block_id
    returning * into v;
    perform public.log_audit('application_block_lifted', p_block_id::text,
      jsonb_build_object('user_id', v.user_id, 'reason', v_reason));
  end if;
  return jsonb_build_object('block_id', p_block_id, 'lifted_at', v.lifted_at, 'already_lifted', v_already);
end;
$$;

-- ═════════════ 13. 실행 권한 (anon에는 열지 않는다) ═════════════

revoke all on function
  public.residence_label(text),
  public.residence_ineligible(text, jsonb),
  public.residence_message(jsonb),
  public.check_eligibility_full(text, text, date, text, jsonb, timestamptz),
  public.active_application_block(uuid, timestamptz),
  public.applications_exceptions_guard(),
  public.wishlists_residence_guard(),
  public.selection_score(uuid, timestamptz, jsonb),
  public.compute_recommendations(uuid, timestamptz),
  public.is_before_graduation(date, timestamptz),
  public.compute_risk(uuid, timestamptz),
  public.recompute_risk_at(uuid, timestamptz),
  public.cancel_by_company(uuid, text),
  public.correct_result(uuid, text, text, uuid),
  public.can_handle_result_appeal(uuid),
  public.submit_result_appeal(uuid, text),
  public.result_appeals(uuid, text),
  public.program_result_corrections(uuid),
  public.export_my_data(),
  public.exception_graduate_lookup(text),
  public.set_residence_status(uuid, text),
  public.admin_delete_graduate(uuid, text, text),
  public.risk_threshold_preview(int, int),
  public.apply_risk_thresholds(int, int),
  public.security_events_auto_block(),
  public.list_application_blocks(boolean),
  public.lift_application_block(uuid, text)
from public, anon, authenticated;

-- 클라이언트가 부르는 RPC (안에서 본인·역할을 다시 확인)
grant execute on function
  public.cancel_by_company(uuid, text),
  public.correct_result(uuid, text, text, uuid),
  public.submit_result_appeal(uuid, text),
  public.result_appeals(uuid, text),
  public.program_result_corrections(uuid),
  public.export_my_data(),
  public.exception_graduate_lookup(text),
  public.set_residence_status(uuid, text),
  public.admin_delete_graduate(uuid, text, text),
  public.risk_threshold_preview(int, int),
  public.apply_risk_thresholds(int, int),
  public.list_application_blocks(boolean),
  public.lift_application_block(uuid, text)
to authenticated;

-- 서버(service_role)·예약 작업이 부르던 함수는 감싼 뒤에도 그대로 부를 수 있게
grant execute on function
  public.compute_risk(uuid, timestamptz),
  public.recompute_risk_at(uuid, timestamptz),
  public.compute_recommendations(uuid, timestamptz),
  public.check_eligibility_full(text, text, date, text, jsonb, timestamptz)
to service_role;
