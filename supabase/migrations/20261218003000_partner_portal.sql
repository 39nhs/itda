-- X11 기업·기관 파트너 포털 (설계서 "기업·기관 파트너 포털", 권한 매트릭스 "기업 담당자 (확장)" 열)
--
-- 이 파일에 있는 것
--   1. 역할 partner(기업 담당자): users.role check 제약에 값 추가(교수 역할과 같은 방식), 도우미 is_partner 등
--   2. 테이블: partners(기업명, 협약 기간), partner_users(담당자, 마지막 로그인), partner_reviews(지원자별 서류·면접 결과)
--      + 설계서에 없는 보조 테이블(이름 임의): partner_postings(공고 등록 요청), partner_interview_slots(면접 가능 시간),
--        partner_consents(졸업생의 "이 기업에 이력서와 학과 정보를 제공합니다" 동의)
--   3. 흐름 6단계 RPC
--      1) 공고 등록: partner_save_posting → 관리자 review_partner_posting(게시 = programs 행을 upsert_program으로 만듦 / 수정 요청 + 사유)
--      2) 모집: partner_overview (지원자 수·경쟁률은 program_stats). 게시된 공고는 일반 프로그램이라 추천·오픈 알림을 그대로 탄다
--      3) 서류 검토: partner_posting_applicants(마감 뒤, 동의한 지원자만 이름·학과·이력서 버전), partner_set_doc_result,
--         연락처는 면접 확정(서류만 뽑는 공고는 최종 합격) 뒤 partner_reveal_contact로만 (감사 로그)
--      4) 면접 일정: partner_add_interview_slot / partner_delete_interview_slot → partner_request_interview_choice(통과자에게 선택 요청)
--         → 졸업생 choose_partner_interview_slot → 확정 메일(졸업생·기업 담당자)
--      5) 결과 회신: partner_set_final_result(불합격 사유는 정해진 항목 중) → 신청 상태 confirmed/rejected, 졸업생 알림.
--         마감 뒤 14일 안에 미입력이면 예약 작업 partner_result_overdue_check가 관리자에게 알림
--      6) 종료 보고: partner_report_outcome(인턴 수료 → 신청 상태 completed, 정규 전환) → admin_partner_postings 성과 집계.
--         같은 기업이 같은 직무로 다시 올린 공고는 programs.series_id로 묶어 "지난 경쟁률"(program_stats.prev_ratio)에 이어진다
--   4. 졸업생: set_partner_consent(동의·철회), my_partner_application(동의·면접 선택·결과)
--   5. 관리자: upsert_partner, set_partner_user(초대한 계정을 담당자로), unlock_partner_user, list_partners, admin_partner_postings
--   6. 예약 작업(등록은 PR 표): partner_result_overdue_check(14일 미입력), partner_lock_inactive(90일 미로그인 잠금)
--   7. 권한: 기업 담당자는 자기 기업의 공고·지원 정보만. programs·job_postings·program_stats에 "기업 담당자는 자기 공고만" 조건을 더한다
--
-- 권한 원칙
--   - 기업은 마음 상태, 위험도, 상담 기록, 미취업 기간(졸업일·상태 이력)을 볼 수 없다. 개인 행 테이블(graduates, checkins 등)에는
--     정책을 더하지 않는다(기존 정책이 본인·담당 상담사·관리자 기준이라 기업에게는 0행). 지원자 정보는 security definer RPC가
--     동의 여부를 확인한 뒤 이름·학과·이력서 버전만 돌려준다.
--   - 동의를 철회하면(withdrawn_at) 그 순간부터 partner_reviews 정책과 RPC가 그 지원자를 빼므로 기업 화면에서 바로 가려진다.
--
-- 숫자(14일, 90일)는 settings의 partner.* 키에서 읽는다. 오류는 메시지에 코드만 넣는다:
--   not_authenticated, forbidden, not_found, invalid_input(detail: 칸 이름), invalid_state(detail: 이유), reason_required,
--   agreement_inactive, not_closed, consent_required, contact_hidden, no_slots, slot_full, slot_booked

-- ═════════════ 1. 역할 ═════════════

-- users.role check 제약에 'partner'를 더한다. 다른 확장 작업이 먼저 값을 더했을 수 있으므로 지금 제약의 값을 읽어 그대로 두고 더한다.
do $$
declare
  v_con text;
  v_def text;
  v_vals text[];
begin
  select c.conname, pg_catalog.pg_get_constraintdef(c.oid)
    into v_con, v_def
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.users'::regclass
     and c.contype = 'c'
     and pg_catalog.pg_get_constraintdef(c.oid) like '%role%'
   order by c.conname
   limit 1;

  select coalesce(array_agg(distinct m.x[1]), '{}')
    into v_vals
    from regexp_matches(coalesce(v_def, ''), '''([a-z_]+)''', 'g') as m(x);
  v_vals := array(
    select distinct v from unnest(v_vals || array['graduate', 'counselor', 'admin', 'partner']) v order by v
  );

  if v_con is not null then
    execute format('alter table public.users drop constraint %I', v_con);
  end if;
  execute format(
    'alter table public.users add constraint users_role_check check (role in (%s))',
    (select string_agg(quote_literal(v), ', ') from unnest(v_vals) v)
  );
end;
$$;

comment on column public.users.role is
  'graduate(졸업생) / counselor(상담사) / admin(관리자) / professor(학과 교수·조교, X5) / partner(기업 담당자, X11) 등. 값 목록은 users_role_check';

-- ═════════════ 설정값 ═════════════

insert into public.settings (key, value, description) values
  ('partner.result_due_days', '14'::jsonb,
   '기업 공고 결과 회신 기한(일). 신청 마감 뒤 이 기간 안에 동의한 지원자의 최종 결과가 다 들어오지 않으면 관리자에게 알림 (설계서 14일)'),
  ('partner.inactive_lock_days', '90'::jsonb,
   '기업 담당자 계정 잠금(일). 이 기간 동안 로그인하지 않으면 잠그고 관리자에게 알림 (설계서 90일)')
on conflict (key) do nothing;

-- ═════════════ 2. 테이블 ═════════════

-- 협약 기업·기관
create table public.partners (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  agreement_starts_on date not null, -- 협약 기간 (한국 날짜)
  agreement_ends_on date not null,
  note text check (char_length(note) <= 500), -- 추가(임의): 관리자 메모 (협약 담당 부서 등)
  created_by uuid references public.users (id) on delete set null, -- 추가(임의)
  created_at timestamptz not null default now(), -- 추가(임의)
  updated_at timestamptz not null default now(), -- 추가(임의)
  check (agreement_starts_on <= agreement_ends_on)
);
create unique index partners_name_uniq on public.partners (lower(btrim(name)));

-- 기업 담당자 (계정 하나는 기업 하나에만 속한다)
create table public.partner_users (
  user_id uuid primary key references public.users (id) on delete cascade,
  partner_id uuid not null references public.partners (id) on delete cascade,
  invited_by uuid references public.users (id) on delete set null, -- 추가(임의)
  invited_at timestamptz not null default now(), -- 추가(임의): 로그인한 적이 없으면 잠금 기준 시각
  last_login_at timestamptz,
  locked_at timestamptz -- 추가(임의): 90일 미로그인 잠금 시각. 풀면 null
);
create index partner_users_partner_idx on public.partner_users (partner_id);

-- 공고 등록 요청 (이름 임의). 관리자가 게시하면 programs 행을 만들어 program_id에 잇는다.
create table public.partner_postings (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.partners (id) on delete cascade,
  -- pending(검토 대기) changes_requested(수정 요청) approved(게시) withdrawn(철회)
  status text not null default 'pending' check (status in ('pending', 'changes_requested', 'approved', 'withdrawn')),
  job_title text not null check (char_length(btrim(job_title)) between 1 and 100), -- 직무
  headcount int not null check (headcount between 1 and 1000), -- 인원
  -- intern(인턴) contract(계약직) full_time(정규직)
  employment_type text not null check (employment_type in ('intern', 'contract', 'full_time')),
  starts_on date, -- 기간
  ends_on date,
  location text not null check (char_length(btrim(location)) between 1 and 200), -- 근무지
  region text check (region in ('daegu_gyeongbuk', 'capital', 'other', 'online')), -- 추가(임의): 추천 점수용 지역
  qualifications text check (char_length(qualifications) <= 1000), -- 자격
  description text check (char_length(description) <= 2000), -- 추가(임의): 하는 일
  job_tags text[] not null default '{}' check (cardinality(job_tags) <= 5), -- 추가(임의): 추천용 직무 태그
  deadline timestamptz not null, -- 마감일 (= programs.apply_closes_at)
  -- 선발 방식: documents(서류) documents_interview(서류 + 면접)
  selection_method text not null check (selection_method in ('documents', 'documents_interview')),
  review_reason text check (char_length(review_reason) <= 500), -- 수정 요청 사유
  reviewed_by uuid references public.users (id) on delete set null,
  reviewed_at timestamptz,
  program_id uuid unique references public.programs (id) on delete set null,
  submitted_by uuid references public.users (id) on delete set null,
  submitted_at timestamptz not null default now(),
  result_overdue_notified_at timestamptz, -- 14일 미입력 관리자 알림을 보낸 시각
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (starts_on is null or ends_on is null or starts_on <= ends_on)
);
create index partner_postings_partner_idx on public.partner_postings (partner_id, created_at desc);
create index partner_postings_status_idx on public.partner_postings (status, submitted_at);

-- 면접 가능 시간 (이름 임의)
create table public.partner_interview_slots (
  id uuid primary key default gen_random_uuid(),
  posting_id uuid not null references public.partner_postings (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  place text not null check (char_length(btrim(place)) between 1 and 200), -- 장소 또는 화상 안내
  capacity int not null default 1 check (capacity between 1 and 20), -- 이 시간에 볼 수 있는 인원
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (starts_at < ends_at),
  unique (posting_id, starts_at)
);

-- 졸업생의 기업 정보 제공 동의 (이름 임의). 프로그램(= 게시된 공고)마다 따로. 철회하면 withdrawn_at
create table public.partner_consents (
  program_id uuid not null references public.programs (id) on delete cascade,
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  consented_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  primary key (program_id, graduate_id)
);
create index partner_consents_graduate_idx on public.partner_consents (graduate_id);

-- 지원자별 서류·면접 결과 (신청 하나에 하나, 기업이 처음 결과를 넣을 때 만든다)
create table public.partner_reviews (
  application_id uuid primary key references public.applications (id) on delete cascade,
  posting_id uuid not null references public.partner_postings (id) on delete cascade,
  doc_result text check (doc_result in ('pass', 'fail')), -- 서류 통과·불통과
  doc_reviewed_at timestamptz,
  doc_reviewed_by uuid references public.users (id) on delete set null,
  interview_requested_at timestamptz, -- 시간 선택 요청을 보낸 시각
  interview_slot_id uuid references public.partner_interview_slots (id) on delete set null, -- 지우기는 partner_delete_interview_slot이 막는다
  interview_confirmed_at timestamptz, -- 졸업생이 시간을 고른 시각 (= 면접 확정, 연락처 공개 기준)
  final_result text check (final_result in ('pass', 'fail')), -- 최종 결과
  -- 불합격 사유(선택, 정해진 항목 — 목록은 임의): job_fit(직무 적합도) experience(경험·역량) documents(서류 내용)
  -- interview(면접 내용) headcount(모집 인원 마감) schedule(일정 불일치) other(기타)
  reject_reason text check (reject_reason in ('job_fit', 'experience', 'documents', 'interview', 'headcount', 'schedule', 'other')),
  result_at timestamptz,
  result_by uuid references public.users (id) on delete set null,
  completion text check (completion in ('completed', 'not_completed')), -- 인턴 수료 여부
  converted boolean, -- 정규 전환 여부
  reported_at timestamptz,
  reported_by uuid references public.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (final_result = 'fail' or reject_reason is null),
  check (completion is null or final_result = 'pass')
);
create index partner_reviews_posting_idx on public.partner_reviews (posting_id);
create index partner_reviews_slot_idx on public.partner_reviews (interview_slot_id) where interview_slot_id is not null;

create trigger partners_set_updated_at before update on public.partners
  for each row execute function public.set_updated_at();
create trigger partner_postings_set_updated_at before update on public.partner_postings
  for each row execute function public.set_updated_at();
create trigger partner_reviews_set_updated_at before update on public.partner_reviews
  for each row execute function public.set_updated_at();

-- ═════════════ 3. 권한 도우미 ═════════════

create function public.is_partner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.current_user_role() = 'partner', false)
$$;

-- 현재 사용자의 기업 id (기업 담당자가 아니거나 비활성·잠금이면 null)
create function public.current_partner_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select pu.partner_id
  from public.partner_users pu
  where pu.user_id = auth.uid() and pu.locked_at is null and public.is_partner()
$$;

create function public.is_partner_of(p_partner_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_partner_id is not null and p_partner_id = public.current_partner_id()
$$;

-- 현재 사용자(기업 담당자)의 공고로 게시된 프로그램인가
create function public.is_partner_program(p_program_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.partner_postings pp
    where pp.program_id = p_program_id and pp.partner_id = public.current_partner_id()
  )
$$;

-- 졸업생이 이 프로그램의 기업 정보 제공에 동의한 상태인가 (내부용)
create function public.partner_consent_active(p_program_id uuid, p_graduate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.partner_consents c
    where c.program_id = p_program_id and c.graduate_id = p_graduate_id and c.withdrawn_at is null
  )
$$;

-- 현재 사용자(기업 담당자)가 이 신청을 볼 수 있는가: 자기 공고의 신청이고 동의가 살아 있을 때
create function public.partner_can_see_application(p_application_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.applications a
    join public.partner_postings pp on pp.program_id = a.program_id
    where a.id = p_application_id
      and pp.partner_id = public.current_partner_id()
      and public.partner_consent_active(a.program_id, a.graduate_id)
  )
$$;

-- ═════════════ 4. RLS ═════════════

alter table public.partners enable row level security;
alter table public.partner_users enable row level security;
alter table public.partner_postings enable row level security;
alter table public.partner_interview_slots enable row level security;
alter table public.partner_consents enable row level security;
alter table public.partner_reviews enable row level security;
revoke all on table public.partners, public.partner_users, public.partner_postings, public.partner_interview_slots,
  public.partner_consents, public.partner_reviews from anon, authenticated;
-- 쓰기는 모두 RPC로만 한다
grant select on table public.partners, public.partner_users, public.partner_postings, public.partner_interview_slots,
  public.partner_consents, public.partner_reviews to authenticated;

create policy partners_select_own on public.partners
  for select to authenticated
  using ((select public.is_partner_of(id)) or (select public.is_admin()));

create policy partner_users_select_own on public.partner_users
  for select to authenticated
  using ((user_id = (select auth.uid()) and (select public.is_partner())) or (select public.is_admin()));

create policy partner_postings_select_own on public.partner_postings
  for select to authenticated
  using ((select public.is_partner_of(partner_id)) or (select public.is_admin()));

create policy partner_interview_slots_select_own on public.partner_interview_slots
  for select to authenticated
  using (
    exists (select 1 from public.partner_postings pp where pp.id = posting_id)
  );

-- 동의 기록: 본인과 관리자만 (기업은 RPC가 동의 여부만 판단에 쓴다)
create policy partner_consents_select_self on public.partner_consents
  for select to authenticated
  using (graduate_id = (select auth.uid()) or (select public.is_admin()));

-- 서류·면접 결과: 관리자, 그 공고의 기업 담당자(동의가 살아 있는 지원자만)
create policy partner_reviews_select on public.partner_reviews
  for select to authenticated
  using ((select public.is_admin()) or public.partner_can_see_application(application_id));

-- 권한 매트릭스 "프로그램·공고: 자기 공고", "경쟁률·신청 수: 자기 공고 읽기".
-- 기존 programs_select_all·job_postings_select_all(모든 로그인 사용자)에 기업 담당자 제한을 restrictive로 겹친다.
create policy programs_partner_own_only on public.programs
  as restrictive
  for select to authenticated
  using (not (select public.is_partner()) or public.is_partner_program(id));

create policy job_postings_partner_none on public.job_postings
  as restrictive
  for select to authenticated
  using (not (select public.is_partner()));

-- program_stats는 소유자 권한으로 집계하는 뷰라 programs의 RLS가 걸리지 않는다. 같은 정의에 기업 담당자 조건만 더해 다시 만든다
-- (create or replace view는 열을 바꾸지 않으면 권한을 유지한다. 정의는 20261215001000_program_apply_engine.sql과 같다).
create or replace view public.program_stats with (security_barrier = true) as
select
  p.id as program_id,
  coalesce(w.wish_count, 0)::int as wish_count,
  coalesce(a.applied_count, 0)::int as applied_count,
  coalesce(a.confirmed_count, 0)::int as confirmed_count,
  coalesce(a.waitlist_count, 0)::int as waitlist_count,
  p.capacity,
  round(coalesce(a.applied_count, 0)::numeric / p.capacity, 2) as ratio,
  round(coalesce(w.wish_count, 0)::numeric / p.capacity, 2) as expected_ratio,
  greatest(p.capacity - coalesce(a.seat_count, 0), 0)::int as remaining,
  coalesce(p.series_id, p.id) as series_id,
  prev.id as prev_program_id,
  prev.ratio as prev_ratio,
  prev.cutoff_score as prev_cutoff_score,
  case when p.waitlist_limit is null then null
       else greatest(p.waitlist_limit - coalesce(a.waitlist_count, 0), 0)::int end as waitlist_remaining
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
) a on a.program_id = p.id
left join lateral (
  select
    pp.id,
    round((select count(*) from public.applications x
           where x.program_id = pp.id and x.status not in ('cancelled', 'op_cancelled'))::numeric / pp.capacity, 2) as ratio,
    (select min(x.score) from public.applications x
      where x.program_id = pp.id and x.score is not null
        and x.status in ('selected', 'confirmed', 'completed', 'no_show', 'forfeited')
        and not exists (select 1 from public.application_events e
                        where e.application_id = x.id and e.from_status = 'waitlisted' and e.to_status = 'selected')
    ) as cutoff_score
  from public.programs pp
  where coalesce(pp.series_id, pp.id) = coalesce(p.series_id, p.id)
    and pp.id <> p.id and pp.status <> 'cancelled' and pp.apply_opens_at < p.apply_opens_at
  order by pp.apply_opens_at desc
  limit 1
) prev on true
where not (select public.is_partner()) or public.is_partner_program(p.id);

-- ═════════════ 5. 내부 도우미 ═════════════

-- 감사 로그 (기업 담당자는 log_audit을 부를 수 없으므로 직접 넣는다. 내부용)
create function public.partner_audit(p_action text, p_target_id text, p_detail jsonb default '{}'::jsonb)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (auth.uid(), p_action, p_target_id, coalesce(p_detail, '{}'::jsonb))
$$;

-- 그 기업의 활성 담당자 모두에게 알림 (내부용). 반환: 보낸 수
create function public.notify_partner_users(p_partner_id uuid, p_type text, p_target_id text, p_payload jsonb)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_n int := 0;
begin
  for v_uid in
    select pu.user_id from public.partner_users pu
    join public.users u on u.id = pu.user_id
    where pu.partner_id = p_partner_id and pu.locked_at is null and u.is_active and u.role = 'partner'
  loop
    perform public.enqueue_notification(v_uid, p_type, p_target_id, coalesce(p_payload, '{}'::jsonb));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- 지원자의 이력서 버전 목록 (resumes 테이블은 X6 서류 첨삭이 만든다. 아직 없으면 빈 배열).
-- 파일 경로·본문은 넘기지 않고 id·버전·제목·고친 시각만 고른다 (열 이름은 X6 테이블에 맞춰 여러 후보를 본다).
create function public.partner_resume_versions(p_graduate_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if pg_catalog.to_regclass('public.resumes') is null then
    return '[]'::jsonb;
  end if;
  execute $q$
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', j -> 'id',
             'version', coalesce(j -> 'version', j -> 'version_no'),
             'title', coalesce(j -> 'title', j -> 'label', j -> 'name'),
             'updated_at', coalesce(j -> 'updated_at', j -> 'created_at')
           )) order by coalesce(j ->> 'updated_at', j ->> 'created_at') desc nulls last), '[]'::jsonb)
    from (select pg_catalog.to_jsonb(r) as j from public.resumes r) s
    where j ->> 'graduate_id' = $1::text and coalesce(j ->> 'deleted_at', '') = ''
  $q$ into v_out using p_graduate_id;
  return coalesce(v_out, '[]'::jsonb);
exception when others then
  -- X6 테이블 구조가 예상과 달라도 기업 화면이 깨지지 않게 한다
  return '[]'::jsonb;
end;
$$;

-- 공고 요약 (기업 대시보드·관리자 목록 공용). 지원자 수·경쟁률은 program_stats와 같은 셈이다.
-- 기업 담당자는 동의한 지원자 기준의 진행 숫자만, 관리자는 전부 본다(둘 다 개인을 알 수 없는 숫자만).
create function public.partner_posting_summary(p public.partner_postings)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_prog public.programs;
  v_stats jsonb := null;
  v_due_days int := coalesce((public.get_setting('partner.result_due_days'))::int, 14);
begin
  if p.program_id is not null then
    select * into v_prog from public.programs where id = p.program_id;
    select jsonb_build_object(
        'applied', count(*) filter (where a.status not in ('cancelled', 'op_cancelled')),
        'capacity', v_prog.capacity,
        'ratio', round(count(*) filter (where a.status not in ('cancelled', 'op_cancelled'))::numeric / v_prog.capacity, 2),
        'consented', count(*) filter (where a.status not in ('cancelled', 'op_cancelled') and c.graduate_id is not null),
        'doc_pending', count(*) filter (where a.status = 'submitted' and c.graduate_id is not null and r.doc_result is null),
        'doc_pass', count(*) filter (where c.graduate_id is not null and r.doc_result = 'pass'),
        'interview_confirmed', count(*) filter (where c.graduate_id is not null and r.interview_confirmed_at is not null),
        'results_missing', count(*) filter (where a.status = 'submitted' and c.graduate_id is not null and r.final_result is null),
        'final_pass', count(*) filter (where r.final_result = 'pass'),
        'final_fail', count(*) filter (where r.final_result = 'fail'),
        'completed', count(*) filter (where r.completion = 'completed'),
        'converted', count(*) filter (where r.converted)
      )
    into v_stats
    from public.applications a
    left join public.partner_consents c
      on c.program_id = a.program_id and c.graduate_id = a.graduate_id and c.withdrawn_at is null
    left join public.partner_reviews r on r.application_id = a.id
    where a.program_id = p.program_id;
  end if;

  return pg_catalog.to_jsonb(p)
    - 'result_overdue_notified_at' - 'submitted_by' - 'reviewed_by'
    || jsonb_build_object(
      'program', case when v_prog.id is null then null else jsonb_build_object(
        'id', v_prog.id,
        'status', v_prog.status,
        'apply_opens_at', v_prog.apply_opens_at,
        'apply_closes_at', v_prog.apply_closes_at,
        'closed', now() >= v_prog.apply_closes_at,
        'result_due_at', v_prog.apply_closes_at + make_interval(days => v_due_days)
      ) end,
      'stats', v_stats
    );
end;
$$;

-- 기업 담당자 본인이 부르는 RPC 공통 확인: 로그인, 역할, 자기 기업. 반환: partner_id
create function public.require_partner()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pid uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  v_pid := public.current_partner_id();
  if v_pid is null then
    raise exception 'forbidden';
  end if;
  return v_pid;
end;
$$;

-- 신청 하나를 기업 담당자 권한으로 잠가 읽는다 (내부용): 자기 공고, 동의 살아 있음, 마감 뒤.
-- 반환: {"application": 행, "posting": 행, "program": 행}
create function public.partner_lock_application(p_application_id uuid, p_require_closed boolean default true)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pid uuid := public.require_partner();
  v_app public.applications;
  v_post public.partner_postings;
  v_prog public.programs;
begin
  select * into v_app from public.applications where id = p_application_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  select * into v_post from public.partner_postings where program_id = v_app.program_id;
  if not found or v_post.partner_id <> v_pid then
    -- 남의 공고와 없는 신청을 구별하지 않는다
    raise exception 'not_found';
  end if;
  if not public.partner_consent_active(v_app.program_id, v_app.graduate_id) then
    raise exception 'consent_required';
  end if;
  select * into v_prog from public.programs where id = v_app.program_id;
  if p_require_closed and now() < v_prog.apply_closes_at then
    raise exception 'not_closed';
  end if;
  return jsonb_build_object('application', pg_catalog.to_jsonb(v_app), 'posting', pg_catalog.to_jsonb(v_post),
                            'program', pg_catalog.to_jsonb(v_prog));
end;
$$;

-- ═════════════ 6. 기업 담당자 RPC ═════════════

-- 포털에 들어올 때마다 부른다: 마지막 로그인 시각을 남기고(10분에 한 번, 임의) 기업 정보를 돌려준다.
-- 반환: {"partner": {id, name, agreement_starts_on, agreement_ends_on, agreement_active}, "last_login_at"}
create function public.partner_touch_login()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pid uuid := public.require_partner();
  v_p public.partners;
  v_last timestamptz;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  update public.partner_users
     set last_login_at = now()
   where user_id = auth.uid() and (last_login_at is null or last_login_at < now() - interval '10 minutes');
  select last_login_at into v_last from public.partner_users where user_id = auth.uid();
  select * into v_p from public.partners where id = v_pid;
  return jsonb_build_object(
    'partner', jsonb_build_object(
      'id', v_p.id, 'name', v_p.name,
      'agreement_starts_on', v_p.agreement_starts_on, 'agreement_ends_on', v_p.agreement_ends_on,
      'agreement_active', v_today between v_p.agreement_starts_on and v_p.agreement_ends_on
    ),
    'last_login_at', v_last
  );
end;
$$;

-- 기업 대시보드: 자기 기업의 공고 전부와 요약 숫자. 반환: {"partner": {...}, "postings": [요약...]}
create function public.partner_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pid uuid := public.require_partner();
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  return (
    select jsonb_build_object(
      'partner', jsonb_build_object(
        'id', p.id, 'name', p.name,
        'agreement_starts_on', p.agreement_starts_on, 'agreement_ends_on', p.agreement_ends_on,
        'agreement_active', v_today between p.agreement_starts_on and p.agreement_ends_on
      ),
      'postings', coalesce((
        select jsonb_agg(public.partner_posting_summary(pp) order by pp.created_at desc)
        from public.partner_postings pp where pp.partner_id = v_pid
      ), '[]'::jsonb)
    )
    from public.partners p where p.id = v_pid
  );
end;
$$;

-- 공고 등록 요청·수정 (기업 담당자). 검토 대기·수정 요청 상태에서만 고칠 수 있고, 고치면 다시 검토 대기가 된다.
-- p_data: {"id"(선택, 화면이 미리 만든 uuid), "job_title", "headcount", "employment_type", "starts_on", "ends_on",
--          "location", "region", "qualifications", "description", "job_tags": [...], "deadline"(ISO), "selection_method"}
-- 같은 내용으로 다시 보내면 바뀌는 것이 없다(멱등). 저장되면 관리자에게 알림(partner_posting_submitted).
-- 반환: 공고 요약. 오류: forbidden, invalid_input(detail: 칸), invalid_state, agreement_inactive
create function public.partner_save_posting(p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pid uuid := public.require_partner();
  v_partner public.partners;
  v_id uuid;
  v_title text := btrim(coalesce(p_data ->> 'job_title', ''));
  v_location text := btrim(coalesce(p_data ->> 'location', ''));
  v_quals text := nullif(btrim(coalesce(p_data ->> 'qualifications', '')), '');
  v_desc text := nullif(btrim(coalesce(p_data ->> 'description', '')), '');
  v_region text := nullif(btrim(coalesce(p_data ->> 'region', '')), '');
  v_type text := btrim(coalesce(p_data ->> 'employment_type', ''));
  v_method text := btrim(coalesce(p_data ->> 'selection_method', ''));
  v_headcount int;
  v_starts date;
  v_ends date;
  v_deadline timestamptz;
  v_tags text[];
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  r public.partner_postings;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_input';
  end if;
  begin
    v_id := coalesce(nullif(p_data ->> 'id', '')::uuid, gen_random_uuid());
  exception when others then
    raise exception 'invalid_input' using detail = 'id';
  end;
  if v_title = '' or char_length(v_title) > 100 or public.staff_text_has_html(v_title) then
    raise exception 'invalid_input' using detail = 'job_title';
  end if;
  begin
    v_headcount := (p_data ->> 'headcount')::int;
  exception when others then
    raise exception 'invalid_input' using detail = 'headcount';
  end;
  if v_headcount is null or v_headcount < 1 or v_headcount > 1000 then
    raise exception 'invalid_input' using detail = 'headcount';
  end if;
  if v_type not in ('intern', 'contract', 'full_time') then
    raise exception 'invalid_input' using detail = 'employment_type';
  end if;
  begin
    v_starts := nullif(p_data ->> 'starts_on', '')::date;
    v_ends := nullif(p_data ->> 'ends_on', '')::date;
  exception when others then
    raise exception 'invalid_input' using detail = 'period';
  end;
  if v_starts is not null and v_ends is not null and v_starts > v_ends then
    raise exception 'invalid_input' using detail = 'period';
  end if;
  if v_location = '' or char_length(v_location) > 200 or public.staff_text_has_html(v_location) then
    raise exception 'invalid_input' using detail = 'location';
  end if;
  if v_region is not null and v_region not in ('daegu_gyeongbuk', 'capital', 'other', 'online') then
    raise exception 'invalid_input' using detail = 'region';
  end if;
  if v_quals is not null and (char_length(v_quals) > 1000 or public.staff_text_has_html(v_quals)) then
    raise exception 'invalid_input' using detail = 'qualifications';
  end if;
  if v_desc is not null and (char_length(v_desc) > 2000 or public.staff_text_has_html(v_desc)) then
    raise exception 'invalid_input' using detail = 'description';
  end if;
  if p_data ? 'job_tags' and jsonb_typeof(p_data -> 'job_tags') = 'array' then
    select coalesce(array_agg(distinct t order by t), '{}') into v_tags
    from (select nullif(btrim(x), '') t from jsonb_array_elements_text(p_data -> 'job_tags') x) s
    where t is not null;
  else
    v_tags := '{}';
  end if;
  if cardinality(v_tags) > 5 or exists (select 1 from unnest(v_tags) t where char_length(t) > 30 or public.staff_text_has_html(t)) then
    raise exception 'invalid_input' using detail = 'job_tags';
  end if;
  begin
    v_deadline := (p_data ->> 'deadline')::timestamptz;
  exception when others then
    raise exception 'invalid_input' using detail = 'deadline';
  end;
  if v_deadline is null or v_deadline <= now() then
    raise exception 'invalid_input' using detail = 'deadline';
  end if;
  if v_method not in ('documents', 'documents_interview') then
    raise exception 'invalid_input' using detail = 'selection_method';
  end if;

  select * into v_partner from public.partners where id = v_pid;
  if not (v_today between v_partner.agreement_starts_on and v_partner.agreement_ends_on) then
    raise exception 'agreement_inactive';
  end if;

  select * into r from public.partner_postings where id = v_id for update;
  if found then
    if r.partner_id <> v_pid then
      raise exception 'forbidden';
    end if;
    if r.status not in ('pending', 'changes_requested') then
      raise exception 'invalid_state' using detail = r.status;
    end if;
    if r.status = 'pending'
       and (r.job_title, r.headcount, r.employment_type, r.starts_on, r.ends_on, r.location, r.region, r.qualifications,
            r.description, r.job_tags, r.deadline, r.selection_method)
           is not distinct from
           (v_title, v_headcount, v_type, v_starts, v_ends, v_location, v_region, v_quals,
            v_desc, v_tags, v_deadline, v_method) then
      return public.partner_posting_summary(r) || jsonb_build_object('changed', false);
    end if;
    update public.partner_postings set
      job_title = v_title, headcount = v_headcount, employment_type = v_type, starts_on = v_starts, ends_on = v_ends,
      location = v_location, region = v_region, qualifications = v_quals, description = v_desc, job_tags = v_tags,
      deadline = v_deadline, selection_method = v_method,
      status = 'pending', submitted_by = auth.uid(), submitted_at = now()
    where id = v_id
    returning * into r;
  else
    insert into public.partner_postings (
      id, partner_id, job_title, headcount, employment_type, starts_on, ends_on, location, region, qualifications,
      description, job_tags, deadline, selection_method, submitted_by
    ) values (
      v_id, v_pid, v_title, v_headcount, v_type, v_starts, v_ends, v_location, v_region, v_quals,
      v_desc, v_tags, v_deadline, v_method, auth.uid()
    )
    returning * into r;
  end if;

  perform public.notify_admins('partner_posting_submitted',
    'partner_posting:' || r.id || ':' || floor(extract(epoch from r.submitted_at) * 1000)::bigint,
    jsonb_build_object('posting_id', r.id, 'partner_name', v_partner.name, 'job_title', r.job_title,
                       'deadline', r.deadline));
  perform public.partner_audit('partner_posting_submitted', r.id::text, jsonb_build_object('partner_id', v_pid));
  return public.partner_posting_summary(r) || jsonb_build_object('changed', true);
end;
$$;

-- 게시 전 공고 철회 (기업 담당자). 이미 철회했으면 그대로(멱등). 반환: 공고 요약
create function public.partner_withdraw_posting(p_posting_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pid uuid := public.require_partner();
  r public.partner_postings;
begin
  select * into r from public.partner_postings where id = p_posting_id for update;
  if not found or r.partner_id <> v_pid then
    raise exception 'not_found';
  end if;
  if r.status = 'withdrawn' then
    return public.partner_posting_summary(r);
  end if;
  if r.status not in ('pending', 'changes_requested') then
    raise exception 'invalid_state' using detail = r.status;
  end if;
  update public.partner_postings set status = 'withdrawn' where id = p_posting_id returning * into r;
  perform public.partner_audit('partner_posting_withdrawn', r.id::text, '{}'::jsonb);
  return public.partner_posting_summary(r);
end;
$$;

-- 지원자·면접 일정 (기업 담당자, 관리자도 같은 화면 정보를 본다).
-- 마감 전에는 숫자만, 마감 뒤에는 동의한 지원자의 이름·학과·이력서 버전과 서류·면접·결과.
-- 연락처는 여기서 돌려주지 않는다(contact_available만). 마음 상태·위험도·상담·졸업일·상태는 넣지 않는다.
-- 반환: {"posting": 요약, "closed", "applicants": [...], "slots": [...]}
create function public.partner_posting_applicants(p_posting_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_post public.partner_postings;
  v_prog public.programs;
  v_closed boolean := false;
  v_applicants jsonb := '[]'::jsonb;
  v_slots jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_post from public.partner_postings where id = p_posting_id;
  if not found or not (public.is_partner_of(v_post.partner_id) or public.is_admin()) then
    raise exception 'not_found';
  end if;

  if v_post.program_id is not null then
    select * into v_prog from public.programs where id = v_post.program_id;
    v_closed := now() >= v_prog.apply_closes_at;
  end if;

  if v_closed then
    select coalesce(jsonb_agg(jsonb_build_object(
        'application_id', a.id,
        'status', a.status,
        'applied_at', a.applied_at,
        'name', u.name,
        'dept', g.dept,
        'resumes', public.partner_resume_versions(a.graduate_id),
        'doc_result', r.doc_result,
        'interview_requested_at', r.interview_requested_at,
        'interview', case when s.id is null then null else jsonb_build_object(
          'slot_id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'place', s.place) end,
        'interview_confirmed_at', r.interview_confirmed_at,
        'final_result', r.final_result,
        'reject_reason', r.reject_reason,
        'result_at', r.result_at,
        'completion', r.completion,
        'converted', r.converted,
        'contact_available', (r.interview_confirmed_at is not null
                              or (v_post.selection_method = 'documents'
                                  and r.final_result is not distinct from 'pass'))
      ) order by a.applied_at, a.id), '[]'::jsonb)
    into v_applicants
    from public.applications a
    join public.partner_consents c
      on c.program_id = a.program_id and c.graduate_id = a.graduate_id and c.withdrawn_at is null
    join public.graduates g on g.user_id = a.graduate_id
    join public.users u on u.id = a.graduate_id
    left join public.partner_reviews r on r.application_id = a.id
    left join public.partner_interview_slots s on s.id = r.interview_slot_id
    where a.program_id = v_post.program_id
      and a.status not in ('cancelled', 'op_cancelled');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'place', s.place, 'capacity', s.capacity,
      'booked', (select count(*) from public.partner_reviews r where r.interview_slot_id = s.id)
    ) order by s.starts_at), '[]'::jsonb)
  into v_slots
  from public.partner_interview_slots s where s.posting_id = p_posting_id;

  return jsonb_build_object(
    'posting', public.partner_posting_summary(v_post),
    'closed', v_closed,
    'applicants', v_applicants,
    'slots', v_slots
  );
end;
$$;

-- 서류 결과 (기업 담당자): 'pass'(통과) | 'fail'(불통과). 마감 뒤, 동의한 지원자, 최종 결과 전, 면접 확정 전에만 바꿀 수 있다.
-- 같은 값이면 바뀌는 것이 없다(멱등). 불통과로 바꾸면 보내지 않은 면접 선택 요청 표시를 지운다.
create function public.partner_set_doc_result(p_application_id uuid, p_result text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ctx jsonb;
  v_post_id uuid;
  r public.partner_reviews;
begin
  if p_result is null or p_result not in ('pass', 'fail') then
    raise exception 'invalid_input' using detail = 'doc_result';
  end if;
  v_ctx := public.partner_lock_application(p_application_id);
  if v_ctx #>> '{application,status}' <> 'submitted' then
    raise exception 'invalid_state' using detail = v_ctx #>> '{application,status}';
  end if;
  v_post_id := (v_ctx #>> '{posting,id}')::uuid;
  select * into r from public.partner_reviews where application_id = p_application_id for update;
  if found then
    if r.doc_result is not distinct from p_result then
      return pg_catalog.to_jsonb(r) || jsonb_build_object('changed', false);
    end if;
    if r.final_result is not null then
      raise exception 'invalid_state' using detail = 'final_result';
    end if;
    if r.interview_confirmed_at is not null then
      raise exception 'invalid_state' using detail = 'interview_confirmed';
    end if;
    update public.partner_reviews
       set doc_result = p_result, doc_reviewed_at = now(), doc_reviewed_by = auth.uid(),
           interview_requested_at = case when p_result = 'fail' then null else interview_requested_at end
     where application_id = p_application_id
    returning * into r;
  else
    insert into public.partner_reviews (application_id, posting_id, doc_result, doc_reviewed_at, doc_reviewed_by)
    values (p_application_id, v_post_id, p_result, now(), auth.uid())
    returning * into r;
  end if;
  return pg_catalog.to_jsonb(r) || jsonb_build_object('changed', true);
end;
$$;

-- 연락처 보기 (기업 담당자): 면접 확정 뒤(서류만 뽑는 공고는 최종 합격 뒤)에만. 볼 때마다 감사 로그.
-- 반환: {"application_id", "name", "email", "phone"}. 오류: contact_hidden, consent_required, not_found
create function public.partner_reveal_contact(p_application_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ctx jsonb := public.partner_lock_application(p_application_id);
  v_gid uuid := (v_ctx #>> '{application,graduate_id}')::uuid;
  r public.partner_reviews;
  v_u public.users;
begin
  select * into r from public.partner_reviews where application_id = p_application_id;
  if not found or not (r.interview_confirmed_at is not null
                       or (v_ctx #>> '{posting,selection_method}' = 'documents'
                           and r.final_result is not distinct from 'pass')) then
    raise exception 'contact_hidden';
  end if;
  select * into v_u from public.users where id = v_gid;
  perform public.partner_audit('partner_contact_view', p_application_id::text,
    jsonb_build_object('posting_id', v_ctx #>> '{posting,id}'));
  return jsonb_build_object(
    'application_id', p_application_id,
    'name', v_u.name,
    'email', v_u.email,
    'phone', public.graduate_phone_of(v_gid)
  );
end;
$$;

-- 면접 가능 시간 등록 (기업 담당자). 게시된 "서류 + 면접" 공고, 앞으로의 시간만. 같은 시작 시각이면 있던 것을 돌려준다(멱등).
create function public.partner_add_interview_slot(
  p_posting_id uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_place text, p_capacity int default 1
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pid uuid := public.require_partner();
  v_post public.partner_postings;
  v_place text := btrim(coalesce(p_place, ''));
  s public.partner_interview_slots;
begin
  select * into v_post from public.partner_postings where id = p_posting_id;
  if not found or v_post.partner_id <> v_pid then
    raise exception 'not_found';
  end if;
  if v_post.status <> 'approved' or v_post.selection_method <> 'documents_interview' then
    raise exception 'invalid_state' using detail = 'not_interview_posting';
  end if;
  if p_starts_at is null or p_ends_at is null or p_starts_at <= now() or p_ends_at <= p_starts_at
     or p_ends_at - p_starts_at > interval '8 hours' then
    raise exception 'invalid_input' using detail = 'time';
  end if;
  if v_place = '' or char_length(v_place) > 200 or public.staff_text_has_html(v_place) then
    raise exception 'invalid_input' using detail = 'place';
  end if;
  if p_capacity is null or p_capacity < 1 or p_capacity > 20 then
    raise exception 'invalid_input' using detail = 'capacity';
  end if;
  insert into public.partner_interview_slots (posting_id, starts_at, ends_at, place, capacity, created_by)
  values (p_posting_id, p_starts_at, p_ends_at, v_place, p_capacity, auth.uid())
  on conflict (posting_id, starts_at) do nothing
  returning * into s;
  if s.id is null then
    select * into s from public.partner_interview_slots where posting_id = p_posting_id and starts_at = p_starts_at;
    return pg_catalog.to_jsonb(s) || jsonb_build_object('created', false);
  end if;
  return pg_catalog.to_jsonb(s) || jsonb_build_object('created', true);
end;
$$;

-- 면접 가능 시간 지우기 (기업 담당자). 누가 고른 시간이면 지울 수 없다(slot_booked).
create function public.partner_delete_interview_slot(p_slot_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pid uuid := public.require_partner();
  s public.partner_interview_slots;
begin
  select s0.* into s
  from public.partner_interview_slots s0
  join public.partner_postings pp on pp.id = s0.posting_id
  where s0.id = p_slot_id and pp.partner_id = v_pid
  for update of s0;
  if not found then
    raise exception 'not_found';
  end if;
  if exists (select 1 from public.partner_reviews r where r.interview_slot_id = p_slot_id) then
    raise exception 'slot_booked';
  end if;
  delete from public.partner_interview_slots where id = p_slot_id;
  return jsonb_build_object('id', p_slot_id, 'deleted', true);
end;
$$;

-- 서류 통과자에게 면접 시간 선택 요청 (기업 담당자). 아직 요청하지 않은 통과자에게만 보낸다(다시 눌러도 두 번 가지 않음).
-- 고를 수 있는(앞으로의, 자리가 남은) 시간이 없으면 no_slots. 반환: {"requested": 이번에 보낸 수}
create function public.partner_request_interview_choice(p_posting_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pid uuid := public.require_partner();
  v_post public.partner_postings;
  v_partner public.partners;
  v_prog public.programs;
  v_n int := 0;
  r record;
begin
  select * into v_post from public.partner_postings where id = p_posting_id for update;
  if not found or v_post.partner_id <> v_pid then
    raise exception 'not_found';
  end if;
  if v_post.status <> 'approved' or v_post.selection_method <> 'documents_interview' or v_post.program_id is null then
    raise exception 'invalid_state' using detail = 'not_interview_posting';
  end if;
  select * into v_prog from public.programs where id = v_post.program_id;
  if now() < v_prog.apply_closes_at then
    raise exception 'not_closed';
  end if;
  if not exists (
    select 1 from public.partner_interview_slots s
    where s.posting_id = p_posting_id and s.starts_at > now()
      and (select count(*) from public.partner_reviews x where x.interview_slot_id = s.id) < s.capacity
  ) then
    raise exception 'no_slots';
  end if;
  select * into v_partner from public.partners where id = v_pid;

  for r in
    select rv.application_id, a.graduate_id
    from public.partner_reviews rv
    join public.applications a on a.id = rv.application_id
    where rv.posting_id = p_posting_id and rv.doc_result = 'pass' and rv.final_result is null
      and rv.interview_slot_id is null and rv.interview_requested_at is null
      and a.status = 'submitted'
      and public.partner_consent_active(a.program_id, a.graduate_id)
    for update of rv
  loop
    update public.partner_reviews set interview_requested_at = now() where application_id = r.application_id;
    perform public.enqueue_notification(r.graduate_id, 'partner_interview_choose', r.application_id::text,
      jsonb_build_object('application_id', r.application_id, 'program_id', v_prog.id, 'program_title', v_prog.title,
                         'partner_name', v_partner.name));
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('posting_id', p_posting_id, 'requested', v_n);
end;
$$;

-- 최종 결과 (기업 담당자): 'pass'(합격) | 'fail'(불합격, 사유는 정해진 항목 중 선택).
-- 합격은 서류 통과 + (서류 + 면접 공고면) 면접 확정 뒤에만. 신청 상태를 confirmed(합격) / rejected(불합격)로 바꾸고 졸업생에게 알린다.
-- 결과는 한 번만 정한다: 같은 값이면 그대로(멱등), 다른 값이면 invalid_state (정정은 관리자의 결과 정정 절차).
create function public.partner_set_final_result(p_application_id uuid, p_result text, p_reason text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ctx jsonb;
  v_app public.applications;
  v_post_id uuid;
  v_method text;
  v_title text;
  v_partner_name text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_status text;
  v_event uuid;
  r public.partner_reviews;
begin
  if p_result is null or p_result not in ('pass', 'fail') then
    raise exception 'invalid_input' using detail = 'final_result';
  end if;
  if p_result = 'pass' then
    v_reason := null;
  elsif v_reason is not null
        and v_reason not in ('job_fit', 'experience', 'documents', 'interview', 'headcount', 'schedule', 'other') then
    raise exception 'invalid_input' using detail = 'reject_reason';
  end if;
  v_ctx := public.partner_lock_application(p_application_id);
  v_app := jsonb_populate_record(null::public.applications, v_ctx -> 'application');
  v_post_id := (v_ctx #>> '{posting,id}')::uuid;
  v_method := v_ctx #>> '{posting,selection_method}';
  v_title := v_ctx #>> '{program,title}';
  select name into v_partner_name from public.partners where id = (v_ctx #>> '{posting,partner_id}')::uuid;

  select * into r from public.partner_reviews where application_id = p_application_id for update;
  if r.application_id is not null and r.final_result is not null then
    if r.final_result = p_result and r.reject_reason is not distinct from v_reason then
      return pg_catalog.to_jsonb(r) || jsonb_build_object('changed', false);
    end if;
    raise exception 'invalid_state' using detail = 'final_result';
  end if;
  if v_app.status <> 'submitted' then
    raise exception 'invalid_state' using detail = v_app.status;
  end if;
  if p_result = 'pass' then
    if r.application_id is null or r.doc_result is distinct from 'pass' then
      raise exception 'invalid_state' using detail = 'documents_required';
    end if;
    if v_method = 'documents_interview' and r.interview_confirmed_at is null then
      raise exception 'invalid_state' using detail = 'interview_required';
    end if;
  end if;

  insert into public.partner_reviews (application_id, posting_id, final_result, reject_reason, result_at, result_by)
  values (p_application_id, v_post_id, p_result, v_reason, now(), auth.uid())
  on conflict (application_id) do update
    set final_result = excluded.final_result, reject_reason = excluded.reject_reason,
        result_at = excluded.result_at, result_by = excluded.result_by
  returning * into r;

  v_status := case when p_result = 'pass' then 'confirmed' else 'rejected' end;
  update public.applications
     set status = v_status, decided_at = now(),
         confirmed_at = case when v_status = 'confirmed' then now() else confirmed_at end
   where id = p_application_id;
  v_event := public.record_application_event(p_application_id, v_app.status, v_status, auth.uid(), 'partner_result');
  perform public.enqueue_notification(v_app.graduate_id, 'partner_result', p_application_id::text,
    jsonb_build_object('application_id', p_application_id, 'program_id', v_app.program_id, 'program_title', v_title,
                       'partner_name', v_partner_name, 'result', p_result, 'reject_reason', v_reason));
  perform public.partner_audit('partner_final_result', p_application_id::text,
    jsonb_build_object('result', p_result, 'reason', v_reason, 'posting_id', v_post_id));
  return pg_catalog.to_jsonb(r) || jsonb_build_object('changed', true);
end;
$$;

-- 종료 보고 (기업 담당자): 합격자의 인턴 수료 여부('completed' | 'not_completed')와 정규 전환 여부.
-- 수료면 신청 상태를 completed로 바꾼다(프로그램 평가 요청이 따라간다). 수료 여부는 한 번 정하면 바꿀 수 없고 정규 전환은 나중에 고칠 수 있다.
-- 반환: 결과 행 + {"changed"}
create function public.partner_report_outcome(p_application_id uuid, p_completion text, p_converted boolean default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ctx jsonb;
  v_app public.applications;
  r public.partner_reviews;
begin
  if p_completion is null or p_completion not in ('completed', 'not_completed') then
    raise exception 'invalid_input' using detail = 'completion';
  end if;
  v_ctx := public.partner_lock_application(p_application_id);
  v_app := jsonb_populate_record(null::public.applications, v_ctx -> 'application');
  select * into r from public.partner_reviews where application_id = p_application_id for update;
  if not found or r.final_result is distinct from 'pass' then
    raise exception 'invalid_state' using detail = 'not_passed';
  end if;
  if r.completion is not null and r.completion <> p_completion then
    raise exception 'invalid_state' using detail = 'completion';
  end if;
  if r.completion is not distinct from p_completion and r.converted is not distinct from p_converted then
    return pg_catalog.to_jsonb(r) || jsonb_build_object('changed', false);
  end if;
  update public.partner_reviews
     set completion = p_completion, converted = p_converted, reported_at = now(), reported_by = auth.uid()
   where application_id = p_application_id
  returning * into r;
  if p_completion = 'completed' and v_app.status = 'confirmed' then
    update public.applications set status = 'completed' where id = p_application_id;
    perform public.record_application_event(p_application_id, 'confirmed', 'completed', auth.uid(), 'partner_outcome');
  end if;
  perform public.log_event('partner_outcome', v_app.graduate_id,
    jsonb_build_object('program_id', v_app.program_id, 'completion', p_completion, 'converted', p_converted));
  perform public.partner_audit('partner_outcome', p_application_id::text,
    jsonb_build_object('completion', p_completion, 'converted', p_converted));
  return pg_catalog.to_jsonb(r) || jsonb_build_object('changed', true);
end;
$$;

-- ═════════════ 7. 졸업생 RPC ═════════════

-- 기업 정보 제공 동의·철회 (졸업생 본인). 게시된 기업 공고(프로그램)에만. 같은 값이면 바뀌는 것이 없다(멱등).
-- 철회하면 기업 화면에서 바로 빠진다. 반환: {"program_id", "active", "consented_at", "withdrawn_at", "changed"}
create function public.set_partner_consent(p_program_id uuid, p_consent boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates := public.require_graduate_self();
  c public.partner_consents;
  v_changed boolean := false;
begin
  if p_consent is null then
    raise exception 'invalid_input';
  end if;
  if not exists (select 1 from public.partner_postings pp where pp.program_id = p_program_id and pp.status = 'approved') then
    raise exception 'not_found';
  end if;
  select * into c from public.partner_consents where program_id = p_program_id and graduate_id = g.user_id for update;
  if p_consent then
    if not found then
      insert into public.partner_consents (program_id, graduate_id) values (p_program_id, g.user_id) returning * into c;
      v_changed := true;
    elsif c.withdrawn_at is not null then
      update public.partner_consents set consented_at = now(), withdrawn_at = null
       where program_id = p_program_id and graduate_id = g.user_id returning * into c;
      v_changed := true;
    end if;
  elsif found and c.withdrawn_at is null then
    update public.partner_consents set withdrawn_at = now()
     where program_id = p_program_id and graduate_id = g.user_id returning * into c;
    v_changed := true;
  end if;
  if v_changed then
    perform public.log_event(case when p_consent then 'partner_consent_given' else 'partner_consent_withdrawn' end,
      g.user_id, jsonb_build_object('program_id', p_program_id));
  end if;
  return jsonb_build_object(
    'program_id', p_program_id,
    'active', c.graduate_id is not null and c.withdrawn_at is null,
    'consented_at', c.consented_at,
    'withdrawn_at', c.withdrawn_at,
    'changed', v_changed
  );
end;
$$;

-- 프로그램 상세 화면의 기업 공고 정보 (졸업생 본인). 기업 공고가 아니면 null.
-- 반환: {"program_id", "partner_name", "job_title", "employment_type", "selection_method", "qualifications",
--        "consent": {active, consented_at, withdrawn_at} | null, "application": {id, status} | null,
--        "interview": {"requested", "slot": {...} | null, "options": [...]}, "result": {final_result, reject_reason} | null}
create function public.my_partner_application(p_program_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.partner_postings;
  v_partner public.partners;
  c public.partner_consents;
  a public.applications;
  r public.partner_reviews;
  v_slot jsonb := null;
  v_options jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_post from public.partner_postings where program_id = p_program_id and status = 'approved';
  if not found then
    return null;
  end if;
  select * into v_partner from public.partners where id = v_post.partner_id;
  select * into c from public.partner_consents where program_id = p_program_id and graduate_id = v_uid;
  select * into a from public.applications where program_id = p_program_id and graduate_id = v_uid;
  if a.id is not null then
    select * into r from public.partner_reviews where application_id = a.id;
  end if;

  if r.interview_slot_id is not null then
    select jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'place', s.place)
      into v_slot from public.partner_interview_slots s where s.id = r.interview_slot_id;
  end if;
  if r.interview_requested_at is not null and r.final_result is null and a.status = 'submitted'
     and c.withdrawn_at is null and c.graduate_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'place', s.place)
                              order by s.starts_at), '[]'::jsonb)
      into v_options
      from public.partner_interview_slots s
     where s.posting_id = v_post.id and s.starts_at > now()
       and (s.id = r.interview_slot_id
            or (select count(*) from public.partner_reviews x where x.interview_slot_id = s.id) < s.capacity);
  end if;

  return jsonb_build_object(
    'program_id', p_program_id,
    'partner_name', v_partner.name,
    'job_title', v_post.job_title,
    'employment_type', v_post.employment_type,
    'selection_method', v_post.selection_method,
    'qualifications', v_post.qualifications,
    'consent', case when c.graduate_id is null then null else jsonb_build_object(
      'active', c.withdrawn_at is null, 'consented_at', c.consented_at, 'withdrawn_at', c.withdrawn_at) end,
    'application', case when a.id is null then null else jsonb_build_object('id', a.id, 'status', a.status) end,
    'interview', jsonb_build_object(
      'requested', r.interview_requested_at is not null,
      'confirmed_at', r.interview_confirmed_at,
      'slot', v_slot,
      'options', v_options
    ),
    'result', case when r.final_result is null then null else jsonb_build_object(
      'final_result', r.final_result, 'reject_reason', r.reject_reason, 'result_at', r.result_at) end
  );
end;
$$;

-- 면접 시간 고르기 (졸업생 본인). 시간 선택 요청을 받은 서류 통과자만, 앞으로의 자리가 남은 시간만.
-- 같은 시간이면 그대로(멱등), 다른 시간으로 바꿀 수 있다(최종 결과 전). 확정 메일을 졸업생과 기업 담당자에게 보낸다.
-- 오류: not_found, consent_required, invalid_state, slot_full
create function public.choose_partner_interview_slot(p_application_id uuid, p_slot_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates := public.require_graduate_self();
  a public.applications;
  r public.partner_reviews;
  s public.partner_interview_slots;
  v_post public.partner_postings;
  v_partner public.partners;
  v_title text;
  v_payload jsonb;
begin
  select * into a from public.applications where id = p_application_id and graduate_id = g.user_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  select * into r from public.partner_reviews where application_id = p_application_id for update;
  if not found or r.interview_requested_at is null or r.doc_result is distinct from 'pass' then
    raise exception 'invalid_state' using detail = 'not_requested';
  end if;
  if r.final_result is not null or a.status <> 'submitted' then
    raise exception 'invalid_state' using detail = 'decided';
  end if;
  if not public.partner_consent_active(a.program_id, a.graduate_id) then
    raise exception 'consent_required';
  end if;
  select * into s from public.partner_interview_slots where id = p_slot_id and posting_id = r.posting_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if r.interview_slot_id = p_slot_id then
    return jsonb_build_object('application_id', p_application_id, 'slot_id', p_slot_id,
                              'confirmed_at', r.interview_confirmed_at, 'changed', false);
  end if;
  if s.starts_at <= now() then
    raise exception 'invalid_state' using detail = 'past';
  end if;
  if (select count(*) from public.partner_reviews x where x.interview_slot_id = p_slot_id) >= s.capacity then
    raise exception 'slot_full';
  end if;

  update public.partner_reviews
     set interview_slot_id = p_slot_id, interview_confirmed_at = now()
   where application_id = p_application_id
  returning * into r;

  select * into v_post from public.partner_postings where id = r.posting_id;
  select * into v_partner from public.partners where id = v_post.partner_id;
  select title into v_title from public.programs where id = a.program_id;
  v_payload := jsonb_build_object('application_id', p_application_id, 'program_id', a.program_id, 'program_title', v_title,
                                  'partner_name', v_partner.name, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
                                  'place', s.place, 'posting_id', v_post.id);
  perform public.enqueue_notification(g.user_id, 'partner_interview_confirmed',
    p_application_id::text || ':' || p_slot_id::text, v_payload);
  perform public.notify_partner_users(v_partner.id, 'partner_interview_booked',
    p_application_id::text || ':' || p_slot_id::text, v_payload);
  return jsonb_build_object('application_id', p_application_id, 'slot_id', p_slot_id,
                            'confirmed_at', r.interview_confirmed_at, 'changed', true);
end;
$$;

-- ═════════════ 8. 관리자 RPC ═════════════

-- 협약 기업 등록·수정 (관리자). p_data: {"id"(선택), "name", "agreement_starts_on", "agreement_ends_on", "note"}
-- 같은 내용이면 바뀌는 것이 없다(멱등). 반환: 기업 행
create function public.upsert_partner(p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_data ->> 'name', ''));
  v_note text := nullif(btrim(coalesce(p_data ->> 'note', '')), '');
  v_start date;
  v_end date;
  r public.partners;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_input';
  end if;
  begin
    v_id := coalesce(nullif(p_data ->> 'id', '')::uuid, gen_random_uuid());
  exception when others then
    raise exception 'invalid_input' using detail = 'id';
  end;
  if v_name = '' or char_length(v_name) > 100 or public.staff_text_has_html(v_name) then
    raise exception 'invalid_input' using detail = 'name';
  end if;
  begin
    v_start := (p_data ->> 'agreement_starts_on')::date;
    v_end := (p_data ->> 'agreement_ends_on')::date;
  exception when others then
    raise exception 'invalid_input' using detail = 'agreement';
  end;
  if v_start is null or v_end is null or v_start > v_end then
    raise exception 'invalid_input' using detail = 'agreement';
  end if;
  if v_note is not null and (char_length(v_note) > 500 or public.staff_text_has_html(v_note)) then
    raise exception 'invalid_input' using detail = 'note';
  end if;
  if exists (select 1 from public.partners p where lower(btrim(p.name)) = lower(v_name) and p.id <> v_id) then
    raise exception 'invalid_input' using detail = 'name_taken';
  end if;

  select * into r from public.partners where id = v_id for update;
  if found then
    if (r.name, r.agreement_starts_on, r.agreement_ends_on, r.note) is not distinct from (v_name, v_start, v_end, v_note) then
      return pg_catalog.to_jsonb(r) || jsonb_build_object('changed', false);
    end if;
    update public.partners set name = v_name, agreement_starts_on = v_start, agreement_ends_on = v_end, note = v_note
     where id = v_id returning * into r;
  else
    insert into public.partners (id, name, agreement_starts_on, agreement_ends_on, note, created_by)
    values (v_id, v_name, v_start, v_end, v_note, auth.uid())
    returning * into r;
  end if;
  perform public.log_audit('partner_upserted', v_id::text,
    jsonb_build_object('name', v_name, 'agreement_starts_on', v_start, 'agreement_ends_on', v_end));
  return pg_catalog.to_jsonb(r) || jsonb_build_object('changed', true);
end;
$$;

-- 초대한 계정을 기업 담당자로 지정 (관리자). 계정 초대(auth 사용자 만들기)는 상담사 초대와 같이 서버가 하고 여기서는 이미 있는 계정을 받는다.
-- 관리자·상담사·교수·졸업생(graduates 행이 있는 계정)은 바꾸지 않는다(invalid_state). 같은 기업이면 바뀌는 것이 없다(멱등).
-- 반환: {"user_id", "partner_id", "changed"}
create function public.set_partner_user(p_user_id uuid, p_partner_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_u public.users;
  v_old public.partner_users;
  v_changed boolean;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_u from public.users where id = p_user_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not exists (select 1 from public.partners where id = p_partner_id) then
    raise exception 'not_found' using detail = 'partner';
  end if;
  if v_u.role not in ('graduate', 'partner') or exists (select 1 from public.graduates g where g.user_id = p_user_id) then
    raise exception 'invalid_state' using detail = v_u.role;
  end if;
  select * into v_old from public.partner_users where user_id = p_user_id for update;
  v_changed := v_u.role <> 'partner' or v_old.user_id is null or v_old.partner_id <> p_partner_id;
  if v_changed then
    update public.users set role = 'partner' where id = p_user_id;
    insert into public.partner_users (user_id, partner_id, invited_by)
    values (p_user_id, p_partner_id, auth.uid())
    on conflict (user_id) do update set partner_id = excluded.partner_id, invited_by = excluded.invited_by;
    perform public.log_audit('partner_user_set', p_user_id::text,
      jsonb_build_object('partner_id', p_partner_id, 'before', v_old.partner_id, 'role_before', v_u.role));
  end if;
  return jsonb_build_object('user_id', p_user_id, 'partner_id', p_partner_id, 'changed', v_changed);
end;
$$;

-- 잠긴(또는 비활성) 기업 담당자 계정 풀기 (관리자). 마지막 로그인 시각을 지금으로 맞춰 바로 다시 잠기지 않게 한다.
create function public.unlock_partner_user(p_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pu public.partner_users;
  v_active boolean;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  select * into v_pu from public.partner_users where user_id = p_user_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  select is_active into v_active from public.users where id = p_user_id;
  if v_pu.locked_at is null and v_active then
    return jsonb_build_object('user_id', p_user_id, 'changed', false);
  end if;
  update public.users set is_active = true where id = p_user_id;
  update public.partner_users set locked_at = null, last_login_at = now() where user_id = p_user_id;
  perform public.log_audit('partner_user_unlocked', p_user_id::text, jsonb_build_object('locked_at', v_pu.locked_at));
  return jsonb_build_object('user_id', p_user_id, 'changed', true);
end;
$$;

-- 협약 기업과 담당자 목록 (관리자).
-- 반환: [{"id", "name", "agreement_starts_on", "agreement_ends_on", "agreement_active", "note",
--         "users": [{"user_id", "name", "email", "is_active", "last_login_at", "locked_at", "invited_at"}],
--         "postings": {"pending", "approved", "total"}}]
create function public.list_partners()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name,
        'agreement_starts_on', p.agreement_starts_on, 'agreement_ends_on', p.agreement_ends_on,
        'agreement_active', v_today between p.agreement_starts_on and p.agreement_ends_on,
        'note', p.note,
        'users', coalesce((
          select jsonb_agg(jsonb_build_object(
              'user_id', u.id, 'name', u.name, 'email', u.email, 'is_active', u.is_active,
              'last_login_at', pu.last_login_at, 'locked_at', pu.locked_at, 'invited_at', pu.invited_at
            ) order by u.name nulls last, u.email)
          from public.partner_users pu join public.users u on u.id = pu.user_id
          where pu.partner_id = p.id
        ), '[]'::jsonb),
        'postings', (
          select jsonb_build_object(
            'pending', count(*) filter (where pp.status = 'pending'),
            'approved', count(*) filter (where pp.status = 'approved'),
            'total', count(*))
          from public.partner_postings pp where pp.partner_id = p.id
        )
      ) order by p.name)
    from public.partners p
  ), '[]'::jsonb);
end;
$$;

-- 기업 공고 목록 (관리자, 검토·성과 공용). p_status가 있으면 그 상태만.
-- 반환: [공고 요약 + {"partner_name"}] (검토 대기는 오래된 것부터, 나머지는 최근 것부터)
create function public.admin_partner_postings(p_status text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_status is not null and p_status not in ('pending', 'changes_requested', 'approved', 'withdrawn') then
    raise exception 'invalid_input';
  end if;
  return coalesce((
    select jsonb_agg(public.partner_posting_summary(pp) || jsonb_build_object('partner_name', p.name)
                     order by case when pp.status = 'pending' then 0 else 1 end,
                              case when pp.status = 'pending' then pp.submitted_at end asc,
                              pp.submitted_at desc)
    from public.partner_postings pp
    join public.partners p on p.id = pp.partner_id
    where p_status is null or pp.status = p_status
  ), '[]'::jsonb);
end;
$$;

-- 공고 검토 (관리자). p_decision: 'approved'(게시) | 'changes_requested'(수정 요청, 사유 필수).
-- 게시: 신청 엔진 upsert_program으로 programs 행을 만든다(추천형, 정원 = 인원, 마감 = 공고 마감일).
--   p_program: {"apply_opens_at"(필수), "wish_opens_at"(선택)}. 등록 기한·오픈 간격 규칙은 upsert_program이 그대로 확인한다.
--   같은 기업이 같은 직무명으로 전에 게시한 공고가 있으면 같은 묶음(series_id)으로 이어 지난 경쟁률이 보이게 한다.
-- 결과는 기업 담당자에게 알린다(partner_posting_reviewed). 같은 결정이 이미 났으면 그대로(멱등).
-- 오류: forbidden, not_found, invalid_input, invalid_state, reason_required, register_too_late 등 upsert_program 오류
create function public.review_partner_posting(
  p_posting_id uuid, p_decision text, p_reason text default null, p_program jsonb default null
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  r public.partner_postings;
  v_partner public.partners;
  v_series uuid;
  v_prog jsonb;
  v_program_id uuid;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_decision is null or p_decision not in ('approved', 'changes_requested') then
    raise exception 'invalid_input' using detail = 'decision';
  end if;
  if v_reason is not null and (char_length(v_reason) > 500 or public.staff_text_has_html(v_reason)) then
    raise exception 'invalid_input' using detail = 'reason';
  end if;
  select * into r from public.partner_postings where id = p_posting_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if r.status = p_decision then
    return public.partner_posting_summary(r) || jsonb_build_object('changed', false);
  end if;
  if r.status <> 'pending' then
    raise exception 'invalid_state' using detail = r.status;
  end if;
  if p_decision = 'changes_requested' and v_reason is null then
    raise exception 'reason_required';
  end if;
  select * into v_partner from public.partners where id = r.partner_id;

  if p_decision = 'approved' then
    if p_program is null or jsonb_typeof(p_program) <> 'object' or coalesce(p_program ->> 'apply_opens_at', '') = '' then
      raise exception 'invalid_input' using detail = 'apply_opens_at';
    end if;
    select coalesce(pg.series_id, pg.id) into v_series
    from public.partner_postings prev
    join public.programs pg on pg.id = prev.program_id
    where prev.partner_id = r.partner_id and prev.id <> r.id and prev.status = 'approved'
      and lower(btrim(prev.job_title)) = lower(btrim(r.job_title))
    order by pg.apply_opens_at desc
    limit 1;

    v_prog := public.upsert_program(jsonb_strip_nulls(jsonb_build_object(
      'type', case when r.employment_type = 'intern' then 'internship' else 'job_referral' end,
      'title', r.job_title,
      'org_name', v_partner.name,
      'job_tags', to_jsonb(r.job_tags),
      'selection_type', 'referral',
      'capacity', r.headcount,
      'wish_opens_at', nullif(p_program ->> 'wish_opens_at', ''),
      'apply_opens_at', p_program ->> 'apply_opens_at',
      'apply_closes_at', r.deadline,
      'starts_at', case when r.starts_on is null then null else (r.starts_on::timestamp at time zone 'Asia/Seoul') end,
      'ends_at', case when r.ends_on is null then null
                      else ((r.ends_on + 1)::timestamp at time zone 'Asia/Seoul') - interval '1 second' end,
      'description', r.description,
      'location', r.location,
      'region', r.region,
      'employment_type', r.employment_type,
      'series_id', v_series
    )));
    v_program_id := (v_prog ->> 'id')::uuid;
  end if;

  update public.partner_postings
     set status = p_decision, review_reason = v_reason, reviewed_by = auth.uid(), reviewed_at = now(),
         program_id = coalesce(v_program_id, program_id)
   where id = p_posting_id
  returning * into r;

  perform public.notify_partner_users(r.partner_id, 'partner_posting_reviewed',
    'partner_posting:' || r.id || ':' || floor(extract(epoch from r.reviewed_at) * 1000)::bigint,
    jsonb_build_object('posting_id', r.id, 'job_title', r.job_title, 'decision', p_decision, 'reason', v_reason,
                       'apply_opens_at', v_prog ->> 'apply_opens_at', 'partner_name', v_partner.name));
  perform public.log_audit('partner_posting_reviewed', r.id::text,
    jsonb_build_object('decision', p_decision, 'program_id', v_program_id, 'series_id', v_series));
  return public.partner_posting_summary(r) || jsonb_build_object('changed', true);
end;
$$;

-- ═════════════ 9. 예약 작업 (일정 등록은 PR 표) ═════════════

-- 결과 회신 기한 확인: 게시된 공고 중 신청 마감 + partner.result_due_days일이 지났는데 동의한 지원자(취소 제외)의 최종 결과가
-- 비어 있으면 관리자에게 한 번 알린다(partner_result_overdue). 서버(service_role)와 관리자만.
-- 반환: {"processed": 알린 공고 수, "admins": 받은 관리자 수 합}
create function public.partner_result_overdue_check(p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_days int := coalesce((public.get_setting('partner.result_due_days'))::int, 14);
  v_n int := 0;
  v_admins int := 0;
  r record;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    raise exception 'forbidden';
  end if;
  for r in
    select pp.id, pp.job_title, p.name as partner_name, pg.apply_closes_at,
           (select count(*) from public.applications a
             left join public.partner_reviews rv on rv.application_id = a.id
             where a.program_id = pg.id and a.status = 'submitted' and rv.final_result is null
               and public.partner_consent_active(a.program_id, a.graduate_id)) as missing
    from public.partner_postings pp
    join public.partners p on p.id = pp.partner_id
    join public.programs pg on pg.id = pp.program_id
    where pp.status = 'approved' and pp.result_overdue_notified_at is null and pg.status <> 'cancelled'
      and pg.apply_closes_at + make_interval(days => v_days) <= coalesce(p_now, now())
    for update of pp
  loop
    if r.missing > 0 then
      v_admins := v_admins + public.notify_admins('partner_result_overdue', 'partner_result_overdue:' || r.id,
        jsonb_build_object('posting_id', r.id, 'partner_name', r.partner_name, 'job_title', r.job_title,
                           'missing', r.missing, 'apply_closes_at', r.apply_closes_at, 'due_days', v_days));
      update public.partner_postings set result_overdue_notified_at = coalesce(p_now, now()) where id = r.id;
      v_n := v_n + 1;
    end if;
  end loop;
  return jsonb_build_object('processed', v_n, 'admins', v_admins);
end;
$$;

-- 미로그인 잠금: 마지막 로그인(없으면 초대 시각)에서 partner.inactive_lock_days일이 지난 기업 담당자 계정을 비활성으로 잠그고
-- 관리자에게 알린다(partner_account_locked). 이미 잠긴 계정은 건너뛴다(멱등). 서버(service_role)와 관리자만.
-- 반환: {"processed": 잠근 수}
create function public.partner_lock_inactive(p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_days int := coalesce((public.get_setting('partner.inactive_lock_days'))::int, 90);
  v_now timestamptz := coalesce(p_now, now());
  v_n int := 0;
  r record;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    raise exception 'forbidden';
  end if;
  for r in
    select pu.user_id, pu.partner_id, coalesce(pu.last_login_at, pu.invited_at) as last_seen, u.name, u.email,
           p.name as partner_name
    from public.partner_users pu
    join public.users u on u.id = pu.user_id
    join public.partners p on p.id = pu.partner_id
    where pu.locked_at is null and u.is_active and u.role = 'partner'
      and coalesce(pu.last_login_at, pu.invited_at) <= v_now - make_interval(days => v_days)
    for update of pu
  loop
    update public.partner_users set locked_at = v_now where user_id = r.user_id;
    update public.users set is_active = false where id = r.user_id;
    perform public.notify_admins('partner_account_locked',
      'partner_account_locked:' || r.user_id || ':' || to_char(v_now at time zone 'Asia/Seoul', 'YYYY-MM-DD'),
      jsonb_build_object('user_id', r.user_id, 'name', r.name, 'email', public.mask_email(r.email),
                         'partner_name', r.partner_name, 'last_login_at', r.last_seen, 'days', v_days));
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('processed', v_n);
end;
$$;

-- ═════════════ 함수 실행 권한 ═════════════

revoke all on function
  public.is_partner(),
  public.current_partner_id(),
  public.is_partner_of(uuid),
  public.is_partner_program(uuid),
  public.partner_consent_active(uuid, uuid),
  public.partner_can_see_application(uuid),
  public.partner_audit(text, text, jsonb),
  public.notify_partner_users(uuid, text, text, jsonb),
  public.partner_resume_versions(uuid),
  public.partner_posting_summary(public.partner_postings),
  public.require_partner(),
  public.partner_lock_application(uuid, boolean),
  public.partner_touch_login(),
  public.partner_overview(),
  public.partner_save_posting(jsonb),
  public.partner_withdraw_posting(uuid),
  public.partner_posting_applicants(uuid),
  public.partner_set_doc_result(uuid, text),
  public.partner_reveal_contact(uuid),
  public.partner_add_interview_slot(uuid, timestamptz, timestamptz, text, int),
  public.partner_delete_interview_slot(uuid),
  public.partner_request_interview_choice(uuid),
  public.partner_set_final_result(uuid, text, text),
  public.partner_report_outcome(uuid, text, boolean),
  public.set_partner_consent(uuid, boolean),
  public.my_partner_application(uuid),
  public.choose_partner_interview_slot(uuid, uuid),
  public.upsert_partner(jsonb),
  public.set_partner_user(uuid, uuid),
  public.unlock_partner_user(uuid),
  public.list_partners(),
  public.admin_partner_postings(text),
  public.review_partner_posting(uuid, text, text, jsonb),
  public.partner_result_overdue_check(timestamptz),
  public.partner_lock_inactive(timestamptz)
from public, anon, authenticated;

-- RLS 정책이 부르는 도우미
grant execute on function
  public.is_partner(),
  public.current_partner_id(),
  public.is_partner_of(uuid),
  public.is_partner_program(uuid),
  public.partner_consent_active(uuid, uuid),
  public.partner_can_see_application(uuid)
to authenticated, service_role;

grant execute on function
  public.partner_touch_login(),
  public.partner_overview(),
  public.partner_save_posting(jsonb),
  public.partner_withdraw_posting(uuid),
  public.partner_posting_applicants(uuid),
  public.partner_set_doc_result(uuid, text),
  public.partner_reveal_contact(uuid),
  public.partner_add_interview_slot(uuid, timestamptz, timestamptz, text, int),
  public.partner_delete_interview_slot(uuid),
  public.partner_request_interview_choice(uuid),
  public.partner_set_final_result(uuid, text, text),
  public.partner_report_outcome(uuid, text, boolean),
  public.set_partner_consent(uuid, boolean),
  public.my_partner_application(uuid),
  public.choose_partner_interview_slot(uuid, uuid),
  public.upsert_partner(jsonb),
  public.set_partner_user(uuid, uuid),
  public.unlock_partner_user(uuid),
  public.list_partners(),
  public.admin_partner_postings(text),
  public.review_partner_posting(uuid, text, text, jsonb),
  public.partner_result_overdue_check(timestamptz),
  public.partner_lock_inactive(timestamptz)
to authenticated;

grant execute on function
  public.partner_result_overdue_check(timestamptz),
  public.partner_lock_inactive(timestamptz)
to service_role;
