-- 확장 X7 스터디·동료 그룹, 동기부여 장치 (설계서 "스터디·동료 그룹", "동기부여 장치")
--
-- 스터디·동료 그룹
--   - study_groups, study_members (설계서 "추가 테이블" 이름), study_attendance (주 1회 출석과 한 줄 진행 상황, 이름 임의)
--   - 그룹 유형 4가지, 인원 4~6명(개설자가 정원), 공개 그룹 바로 가입·비공개는 개설자 승인
--   - 표시 이름: 닉네임을 고르면 실명 대신 닉네임. 학과·졸업연도는 본인이 공개 여부를 고른다(기본 비공개, 임의)
--   - 휴면: 마지막 활동(출석·개설·계속하기) 뒤 4주 동안 출석이 없으면 예약 작업 study_groups_dormancy가 휴면으로 바꾸고
--     멤버에게 해산 여부를 묻는다. 한 명이라도 "계속할게요"를 누르거나 출석하면 다시 활동, 해산 표가 멤버 과반이면 해산(임의 규칙).
--   - 상담사는 그룹 목록과 활동 수만 본다(staff_study_groups). 멤버 이름·진행 상황 문장은 돌려주지 않는다.
--   - 채팅은 만들지 않는다. 그룹이 쓰는 메신저 주소(messenger_url, 임의)를 멤버에게만 보여 준다.
--   - 시스템 제안(suggest_study_groups): 최근 체크인의 희망 직무 +3, 희망 지역 +1 (점수는 임의 값, 멘토 매칭 규칙을 따름)
--   - TODO(설계서 검토 항목): 그룹 출석을 위험도 "최근 활동"으로 인정해 체크인 무응답 가점(+2)을 빼 줄지는 정하지 않았다.
--     위험도 계산(compute_risk 계열)은 이 파일에서 건드리지 않는다.
--
-- 동기부여 장치
--   - weekly_goals (이름 임의): 체크인 끝에 이번 주 할 일 1~3개, 다음 주 첫 접속 때 완료 체크
--   - cheer_messages (이름 임의): 수료·면접 진행 때 담당 상담사의 짧은 응원 메시지
--   - my_progress(): 연속 체크인 계산용 월 목록, 배지 4개(첫 체크인·첫 신청·첫 상담·첫 수료), 진행 타임라인, 이번 주 할 일, 응원 메시지
--   - 만들지 않는 것: 순위표, 학과별 비교, 연속 기록 끊김 알림, 미취업 기간 강조. my_progress는 다른 졸업생 정보와
--     졸업일·경과 기간을 돌려주지 않는다.
--
-- 이 파일은 이미 있는 함수를 다시 만들지 않는다 (새 함수만 create function). 예약 작업 study_groups_dormancy는
-- job_kind·invoke_job_function·lib/jobs/registry.ts에 등록이 필요하다 (PR 설명의 표).
--
-- 오류 코드: not_authenticated, forbidden, not_registered, invalid_input(detail = 칸 이름), not_found,
--   group_full, group_closed, group_limit, not_member, not_owner, not_dormant, not_eligible, invalid_state

-- ═════════════════════════════ 0. 설정값 ═════════════════════════════

insert into public.settings (key, value, description) values
  ('community.group_min_size', '4'::jsonb, '스터디 그룹 정원 최소 (설계서 "4~6명")'),
  ('community.group_max_size', '6'::jsonb, '스터디 그룹 정원 최대 (설계서 "4~6명")'),
  ('community.dormant_weeks', '4'::jsonb, '출석 기록 없이 몇 주가 지나면 휴면 처리하는지 (설계서 "4주")'),
  ('community.max_groups_per_graduate', '3'::jsonb, '한 사람이 동시에 들어가거나 신청할 수 있는 그룹 수 (임의 값)'),
  ('community.suggest_limit', '3'::jsonb, '시스템이 제안하는 그룹 수 (임의 값)'),
  ('motivation.weekly_goal_max', '3'::jsonb, '이번 주 할 일 최대 개수 (설계서 "1~3개")'),
  ('motivation.cheer_max_length', '200'::jsonb, '응원 메시지 최대 글자 수 (설계서 "짧은 메시지", 200은 임의 값)')
on conflict (key) do nothing;

-- ═════════════════════════════ 1. 스키마 ═════════════════════════════

create table public.study_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 40), -- 추가(임의): 그룹 이름
  -- 그룹 유형: job_study(직무 스터디) / interview_study(면접 스터디) / cert_study(자격증 스터디) / life_share(근황 나눔)
  kind text not null check (kind in ('job_study', 'interview_study', 'cert_study', 'life_share')),
  -- public(공개: 바로 가입) / private(비공개: 개설자 승인)
  visibility text not null check (visibility in ('public', 'private')),
  capacity int not null check (capacity > 0), -- 개설자가 정한 정원. 범위(4~6)는 RPC가 settings로 확인
  job_tag text check (job_tag ~ '^[a-z_]{1,40}$'), -- 추가(임의): 직무 대분류 코드 (시스템 제안용)
  -- 추가(임의): 모이는 지역. 체크인 희망 지역 코드 + online(온라인)
  region text check (region in ('daegu_gyeongbuk', 'capital', 'other', 'online')),
  description text check (char_length(description) <= 300), -- 추가(임의)
  messenger_url text check (messenger_url ~ '^https://[^\s]+$' and char_length(messenger_url) <= 300), -- 추가(임의): 멤버에게만 보임
  owner_id uuid references public.graduates (user_id) on delete set null,
  -- active(활동) / dormant(휴면: 해산 여부 묻는 중) / disbanded(해산)
  status text not null default 'active' check (status in ('active', 'dormant', 'disbanded')),
  last_active_at timestamptz not null default now(), -- 추가(임의): 휴면 판정 기준 (개설·출석·계속하기)
  dormant_at timestamptz,
  disbanded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index study_groups_status_idx on public.study_groups (status, last_active_at);
create index study_groups_job_idx on public.study_groups (job_tag) where status = 'active';

create table public.study_members (
  group_id uuid not null references public.study_groups (id) on delete cascade,
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  -- owner(개설자) / member(멤버)
  role text not null default 'member' check (role in ('owner', 'member')),
  -- pending(승인 대기) / active(멤버) / declined(함께하지 못함) / left(나감)
  status text not null check (status in ('pending', 'active', 'declined', 'left')),
  nickname text check (char_length(nickname) between 1 and 20), -- 있으면 실명 대신 보임
  show_dept boolean not null default false,
  show_grad_year boolean not null default false,
  -- 휴면 그룹의 해산 여부 답 (disband만 기록, 계속하기는 그룹을 바로 다시 활동으로 돌린다)
  dormancy_vote text check (dormancy_vote in ('disband')),
  requested_at timestamptz not null default now(),
  joined_at timestamptz,
  left_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (group_id, graduate_id)
);
create index study_members_graduate_idx on public.study_members (graduate_id, status);

-- 주 1회 출석과 한 줄 진행 상황 (이름 임의). 한 주(한국 시간 월요일 시작)에 한 줄, 다시 보내면 문장만 바뀐다.
create table public.study_attendance (
  group_id uuid not null references public.study_groups (id) on delete cascade,
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  week_start date not null,
  progress text check (char_length(progress) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (group_id, graduate_id, week_start)
);
create index study_attendance_group_week_idx on public.study_attendance (group_id, week_start desc);

-- 이번 주 할 일 (이름 임의). code 목록은 lib/community/codes.ts GOAL_CODES와 같다.
create table public.weekly_goals (
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  week_start date not null,
  -- view_postings(공고 3개 보기) write_essay(자소서 1개 쓰기) update_resume(이력서 다듬기) apply_one(한 곳 지원하기)
  -- practice_interview(면접 연습 1번) browse_programs(프로그램 둘러보기) study_plan(공부 계획 지키기)
  -- take_rest(충분히 쉬기) custom(직접 쓰기)
  code text not null check (code in ('view_postings', 'write_essay', 'update_resume', 'apply_one', 'practice_interview',
                                     'browse_programs', 'study_plan', 'take_rest', 'custom')),
  custom_text text check (char_length(custom_text) between 1 and 40),
  done boolean,
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (graduate_id, week_start, code),
  check ((code = 'custom') = (custom_text is not null))
);

-- 응원 메시지 (이름 임의)
create table public.cheer_messages (
  id uuid primary key default gen_random_uuid(),
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  counselor_id uuid references public.users (id) on delete set null,
  -- completion(수료) / interview(면접 진행)
  occasion text not null check (occasion in ('completion', 'interview')),
  -- 같은 일에 두 번 보내지 않게: 수료는 신청 id, 면접은 'interview:<한국 날짜>'
  target_key text not null,
  application_id uuid references public.applications (id) on delete set null,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now(),
  unique (graduate_id, occasion, target_key)
);
create index cheer_messages_graduate_idx on public.cheer_messages (graduate_id, created_at desc);

-- 모두 RPC로만 읽고 쓴다 (닉네임·공개 범위를 함수가 적용). 직접 권한은 주지 않는다.
alter table public.study_groups enable row level security;
alter table public.study_members enable row level security;
alter table public.study_attendance enable row level security;
alter table public.weekly_goals enable row level security;
alter table public.cheer_messages enable row level security;
revoke all on table public.study_groups, public.study_members, public.study_attendance,
  public.weekly_goals, public.cheer_messages from anon, authenticated;

-- ═════════════════════════════ 2. 도우미 ═════════════════════════════

-- 한국 시간 기준 그 주의 월요일
create function public.community_week_start(p_at timestamptz default now())
returns date
language sql
immutable
set search_path = ''
as $$
  select (pg_catalog.date_trunc('week', p_at at time zone 'Asia/Seoul'))::date
$$;

create function public.community_setting_int(p_key text, p_default int)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((public.get_setting(p_key))::text::int, p_default)
$$;

-- 화면이 쓰는 규칙 숫자 (settings는 상담사·관리자만 읽으므로 졸업생 화면은 이 함수로 읽는다)
create function public.community_limits()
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
  return jsonb_build_object(
    'group_min_size', public.community_setting_int('community.group_min_size', 4),
    'group_max_size', public.community_setting_int('community.group_max_size', 6),
    'max_groups_per_graduate', public.community_setting_int('community.max_groups_per_graduate', 3),
    'dormant_weeks', public.community_setting_int('community.dormant_weeks', 4),
    'weekly_goal_max', public.community_setting_int('motivation.weekly_goal_max', 3),
    'cheer_max_length', public.community_setting_int('motivation.cheer_max_length', 200)
  );
end;
$$;

-- 그룹 화면용 졸업생 확인: 졸업생이고 가입 승인이 끝났는가
create function public.community_require_graduate()
returns public.graduates
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
begin
  g := public.require_graduate_self();
  if g.approval_status <> 'approved' then
    raise exception 'forbidden' using detail = 'approval';
  end if;
  return g;
end;
$$;

-- 프로필 입력 검사 → (nickname, show_dept, show_grad_year)
create function public.community_parse_profile(p jsonb, out nickname text, out show_dept boolean, out show_grad_year boolean)
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p is null then
    p := '{}'::jsonb;
  end if;
  if jsonb_typeof(p) <> 'object' then
    raise exception 'invalid_input' using detail = 'profile';
  end if;
  nickname := nullif(btrim(coalesce(p ->> 'nickname', '')), '');
  if nickname is not null and char_length(nickname) > 20 then
    raise exception 'invalid_input' using detail = 'nickname';
  end if;
  if p ? 'show_dept' and jsonb_typeof(p -> 'show_dept') <> 'boolean' then
    raise exception 'invalid_input' using detail = 'show_dept';
  end if;
  if p ? 'show_grad_year' and jsonb_typeof(p -> 'show_grad_year') <> 'boolean' then
    raise exception 'invalid_input' using detail = 'show_grad_year';
  end if;
  show_dept := coalesce((p ->> 'show_dept')::boolean, false);
  show_grad_year := coalesce((p ->> 'show_grad_year')::boolean, false);
end;
$$;

-- 그룹 안에서 보이는 이름·학과·졸업연도 (본인이 고른 공개 범위 적용)
create function public.study_member_card(p_group_id uuid, p_graduate_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'display_name', coalesce(m.nickname, u.name, '멤버'),
    'nickname', m.nickname is not null,
    'dept', case when m.show_dept then g.dept end,
    'grad_year', case when m.show_grad_year then extract(year from g.grad_date)::int end
  )
  from public.study_members m
  join public.graduates g on g.user_id = m.graduate_id
  left join public.users u on u.id = m.graduate_id
  where m.group_id = p_group_id and m.graduate_id = p_graduate_id
$$;

create function public.study_active_count(p_group_id uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from public.study_members m where m.group_id = p_group_id and m.status = 'active'
$$;

-- 지금 들어가 있거나 신청한(해산하지 않은) 그룹 수
create function public.study_open_membership_count(p_graduate_id uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.study_members m
  join public.study_groups sg on sg.id = m.group_id
  where m.graduate_id = p_graduate_id and m.status in ('active', 'pending') and sg.status <> 'disbanded'
$$;

-- 목록 카드 한 장
create function public.study_group_summary(p_group_id uuid, p_viewer uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', sg.id,
    'name', sg.name,
    'kind', sg.kind,
    'visibility', sg.visibility,
    'capacity', sg.capacity,
    'member_count', public.study_active_count(sg.id),
    'job_tag', sg.job_tag,
    'region', sg.region,
    'description', sg.description,
    'status', sg.status,
    'is_owner', sg.owner_id = p_viewer,
    'my_status', (select m.status from public.study_members m where m.group_id = sg.id and m.graduate_id = p_viewer),
    'attended_this_week', exists (
      select 1 from public.study_attendance a
      where a.group_id = sg.id and a.graduate_id = p_viewer and a.week_start = public.community_week_start(now())
    ),
    'created_at', sg.created_at
  )
  from public.study_groups sg
  where sg.id = p_group_id
$$;

-- ═════════════════════════════ 3. 그룹 RPC (졸업생) ═════════════════════════════

-- 그룹 만들기. p_data: {id?, name, kind, visibility, capacity, job_tag?, region?, description?, messenger_url?, profile?}
-- id를 보내면 같은 요청을 두 번 보내도 그룹이 하나만 생긴다(멱등). 반환: 그룹 요약
create function public.create_study_group(p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  v_id uuid;
  v_name text;
  v_kind text;
  v_visibility text;
  v_capacity int;
  v_job text;
  v_region text;
  v_desc text;
  v_url text;
  v_min int := public.community_setting_int('community.group_min_size', 4);
  v_max int := public.community_setting_int('community.group_max_size', 6);
  v_limit int := public.community_setting_int('community.max_groups_per_graduate', 3);
  v_owner uuid;
  pr record;
begin
  g := public.community_require_graduate();
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_input' using detail = 'data';
  end if;

  if nullif(p_data ->> 'id', '') is not null then
    begin
      v_id := (p_data ->> 'id')::uuid;
    exception when others then
      raise exception 'invalid_input' using detail = 'id';
    end;
    select owner_id into v_owner from public.study_groups where id = v_id;
    if found then
      if v_owner is distinct from g.user_id then
        raise exception 'invalid_input' using detail = 'id';
      end if;
      return public.study_group_summary(v_id, g.user_id);
    end if;
  end if;

  v_name := btrim(coalesce(p_data ->> 'name', ''));
  if char_length(v_name) not between 2 and 40 then
    raise exception 'invalid_input' using detail = 'name';
  end if;
  v_kind := p_data ->> 'kind';
  if v_kind is null or v_kind not in ('job_study', 'interview_study', 'cert_study', 'life_share') then
    raise exception 'invalid_input' using detail = 'kind';
  end if;
  v_visibility := p_data ->> 'visibility';
  if v_visibility is null or v_visibility not in ('public', 'private') then
    raise exception 'invalid_input' using detail = 'visibility';
  end if;
  begin
    v_capacity := (p_data ->> 'capacity')::int;
  exception when others then
    raise exception 'invalid_input' using detail = 'capacity';
  end;
  if v_capacity is null or v_capacity not between v_min and v_max then
    raise exception 'invalid_input' using detail = 'capacity';
  end if;
  v_job := nullif(btrim(coalesce(p_data ->> 'job_tag', '')), '');
  if v_job is not null and v_job !~ '^[a-z_]{1,40}$' then
    raise exception 'invalid_input' using detail = 'job_tag';
  end if;
  v_region := nullif(btrim(coalesce(p_data ->> 'region', '')), '');
  if v_region is not null and v_region not in ('daegu_gyeongbuk', 'capital', 'other', 'online') then
    raise exception 'invalid_input' using detail = 'region';
  end if;
  v_desc := nullif(btrim(coalesce(p_data ->> 'description', '')), '');
  if v_desc is not null and char_length(v_desc) > 300 then
    raise exception 'invalid_input' using detail = 'description';
  end if;
  v_url := nullif(btrim(coalesce(p_data ->> 'messenger_url', '')), '');
  if v_url is not null and (v_url !~ '^https://[^\s]+$' or char_length(v_url) > 300) then
    raise exception 'invalid_input' using detail = 'messenger_url';
  end if;
  select * into pr from public.community_parse_profile(p_data -> 'profile');

  if public.study_open_membership_count(g.user_id) >= v_limit then
    raise exception 'group_limit' using detail = v_limit::text;
  end if;

  insert into public.study_groups (id, name, kind, visibility, capacity, job_tag, region, description, messenger_url, owner_id)
  values (coalesce(v_id, gen_random_uuid()), v_name, v_kind, v_visibility, v_capacity, v_job, v_region, v_desc, v_url, g.user_id)
  returning id into v_id;

  insert into public.study_members (group_id, graduate_id, role, status, nickname, show_dept, show_grad_year, joined_at)
  values (v_id, g.user_id, 'owner', 'active', pr.nickname, pr.show_dept, pr.show_grad_year, now());

  perform public.log_event('study_group_created', g.user_id, jsonb_build_object('kind', v_kind, 'visibility', v_visibility));
  return public.study_group_summary(v_id, g.user_id);
end;
$$;

-- 가입: 공개 그룹은 바로 멤버, 비공개 그룹은 승인 대기 + 개설자 알림. 이미 멤버·대기면 그대로 돌려준다(멱등).
create function public.join_study_group(p_group_id uuid, p_profile jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  sg public.study_groups;
  m public.study_members;
  pr record;
  v_status text;
  v_limit int := public.community_setting_int('community.max_groups_per_graduate', 3);
begin
  g := public.community_require_graduate();
  select * into sg from public.study_groups where id = p_group_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  select * into m from public.study_members where group_id = p_group_id and graduate_id = g.user_id;
  if found and m.status in ('active', 'pending') then
    return public.study_group_summary(p_group_id, g.user_id);
  end if;
  if sg.status <> 'active' then
    raise exception 'group_closed';
  end if;
  select * into pr from public.community_parse_profile(p_profile);
  if public.study_active_count(p_group_id) >= sg.capacity then
    raise exception 'group_full';
  end if;
  if public.study_open_membership_count(g.user_id) >= v_limit then
    raise exception 'group_limit' using detail = v_limit::text;
  end if;

  v_status := case when sg.visibility = 'public' then 'active' else 'pending' end;
  insert into public.study_members as sm (group_id, graduate_id, role, status, nickname, show_dept, show_grad_year,
                                          requested_at, joined_at, left_at, dormancy_vote, updated_at)
  values (p_group_id, g.user_id, 'member', v_status, pr.nickname, pr.show_dept, pr.show_grad_year,
          now(), case when v_status = 'active' then now() end, null, null, now())
  on conflict (group_id, graduate_id) do update
    set status = excluded.status, role = 'member', nickname = excluded.nickname, show_dept = excluded.show_dept,
        show_grad_year = excluded.show_grad_year, requested_at = excluded.requested_at, joined_at = excluded.joined_at,
        left_at = null, dormancy_vote = null, updated_at = excluded.updated_at;

  if v_status = 'pending' and sg.owner_id is not null then
    perform public.enqueue_notification(
      sg.owner_id, 'study_join_requested', p_group_id::text || ':' || g.user_id::text,
      jsonb_build_object('group_id', p_group_id, 'group_name', sg.name)
    );
  end if;
  perform public.log_event('study_group_joined', g.user_id, jsonb_build_object('visibility', sg.visibility, 'status', v_status));
  return public.study_group_summary(p_group_id, g.user_id);
end;
$$;

-- 비공개 그룹 가입 승인·거절 (개설자. 개설자가 없으면 멤버 누구나). 같은 결정을 다시 보내면 그대로(멱등).
create function public.decide_study_join(p_group_id uuid, p_graduate_id uuid, p_approve boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  sg public.study_groups;
  m public.study_members;
begin
  g := public.community_require_graduate();
  if p_approve is null then
    raise exception 'invalid_input' using detail = 'approve';
  end if;
  select * into sg from public.study_groups where id = p_group_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not (sg.owner_id = g.user_id or (sg.owner_id is null and exists (
    select 1 from public.study_members x where x.group_id = p_group_id and x.graduate_id = g.user_id and x.status = 'active'
  ))) then
    raise exception 'not_owner';
  end if;
  select * into m from public.study_members where group_id = p_group_id and graduate_id = p_graduate_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if (p_approve and m.status = 'active') or (not p_approve and m.status = 'declined') then
    return jsonb_build_object('status', m.status, 'member_count', public.study_active_count(p_group_id));
  end if;
  if m.status <> 'pending' then
    raise exception 'invalid_state' using detail = m.status;
  end if;
  if p_approve then
    if sg.status = 'disbanded' then
      raise exception 'group_closed';
    end if;
    if public.study_active_count(p_group_id) >= sg.capacity then
      raise exception 'group_full';
    end if;
    update public.study_members set status = 'active', joined_at = now(), updated_at = now()
     where group_id = p_group_id and graduate_id = p_graduate_id;
    perform public.enqueue_notification(
      p_graduate_id, 'study_join_approved', p_group_id::text,
      jsonb_build_object('group_id', p_group_id, 'group_name', sg.name)
    );
  else
    update public.study_members set status = 'declined', updated_at = now()
     where group_id = p_group_id and graduate_id = p_graduate_id;
  end if;
  return jsonb_build_object(
    'status', case when p_approve then 'active' else 'declined' end,
    'member_count', public.study_active_count(p_group_id)
  );
end;
$$;

-- 나가기 (승인 대기 취소 포함). 개설자가 나가면 가장 먼저 들어온 멤버에게 넘기고, 남은 멤버가 없으면 해산.
create function public.leave_study_group(p_group_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  sg public.study_groups;
  m public.study_members;
  v_next uuid;
begin
  g := public.community_require_graduate();
  select * into sg from public.study_groups where id = p_group_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  select * into m from public.study_members where group_id = p_group_id and graduate_id = g.user_id for update;
  if not found then
    raise exception 'not_member';
  end if;
  if m.status in ('left', 'declined') then
    return jsonb_build_object('status', m.status, 'group_status', sg.status);
  end if;

  update public.study_members
     set status = 'left', role = 'member', left_at = now(), dormancy_vote = null, updated_at = now()
   where group_id = p_group_id and graduate_id = g.user_id;

  if sg.owner_id = g.user_id then
    select x.graduate_id into v_next
      from public.study_members x
     where x.group_id = p_group_id and x.status = 'active'
     order by x.joined_at, x.graduate_id
     limit 1;
    update public.study_groups set owner_id = v_next, updated_at = now() where id = p_group_id;
    if v_next is not null then
      update public.study_members set role = 'owner', updated_at = now()
       where group_id = p_group_id and graduate_id = v_next;
    end if;
  end if;

  if public.study_active_count(p_group_id) = 0 and sg.status <> 'disbanded' then
    update public.study_groups set status = 'disbanded', disbanded_at = now(), updated_at = now() where id = p_group_id;
    -- 남은 승인 대기도 정리한다
    update public.study_members set status = 'declined', updated_at = now()
     where group_id = p_group_id and status = 'pending';
  end if;

  select * into sg from public.study_groups where id = p_group_id;
  return jsonb_build_object('status', 'left', 'group_status', sg.status);
end;
$$;

-- 내 표시 이름·공개 범위 바꾸기
create function public.update_study_profile(p_group_id uuid, p_profile jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  pr record;
begin
  g := public.community_require_graduate();
  select * into pr from public.community_parse_profile(p_profile);
  update public.study_members
     set nickname = pr.nickname, show_dept = pr.show_dept, show_grad_year = pr.show_grad_year, updated_at = now()
   where group_id = p_group_id and graduate_id = g.user_id and status in ('active', 'pending');
  if not found then
    raise exception 'not_member';
  end if;
  return public.study_member_card(p_group_id, g.user_id);
end;
$$;

-- 이번 주 출석과 한 줄 진행 상황. 같은 주에 다시 보내면 문장만 바뀐다(멱등). 휴면 그룹이면 다시 활동으로.
create function public.check_in_study_group(p_group_id uuid, p_progress text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  sg public.study_groups;
  v_week date := public.community_week_start(now());
  v_progress text := nullif(btrim(coalesce(p_progress, '')), '');
begin
  g := public.community_require_graduate();
  if v_progress is not null and char_length(v_progress) > 100 then
    raise exception 'invalid_input' using detail = 'progress';
  end if;
  select * into sg from public.study_groups where id = p_group_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not exists (
    select 1 from public.study_members m where m.group_id = p_group_id and m.graduate_id = g.user_id and m.status = 'active'
  ) then
    raise exception 'not_member';
  end if;
  if sg.status = 'disbanded' then
    raise exception 'group_closed';
  end if;

  insert into public.study_attendance as a (group_id, graduate_id, week_start, progress)
  values (p_group_id, g.user_id, v_week, v_progress)
  on conflict (group_id, graduate_id, week_start) do update
    set progress = excluded.progress, updated_at = now();

  update public.study_groups
     set last_active_at = now(), status = 'active', dormant_at = null, updated_at = now()
   where id = p_group_id;
  if sg.status = 'dormant' then
    update public.study_members set dormancy_vote = null where group_id = p_group_id;
  end if;

  return jsonb_build_object(
    'week_start', v_week,
    'progress', v_progress,
    'attended_count', (select count(*)::int from public.study_attendance a where a.group_id = p_group_id and a.week_start = v_week)
  );
end;
$$;

-- 휴면 그룹의 해산 여부 답. keep(계속할게요) → 바로 다시 활동. disband(해산해도 괜찮아요) → 멤버 과반이면 해산(임의 규칙).
create function public.vote_study_group(p_group_id uuid, p_choice text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  sg public.study_groups;
  v_members int;
  v_votes int;
begin
  g := public.community_require_graduate();
  if p_choice is null or p_choice not in ('keep', 'disband') then
    raise exception 'invalid_input' using detail = 'choice';
  end if;
  select * into sg from public.study_groups where id = p_group_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not exists (
    select 1 from public.study_members m where m.group_id = p_group_id and m.graduate_id = g.user_id and m.status = 'active'
  ) then
    raise exception 'not_member';
  end if;
  -- 같은 답을 다시 보낸 경우 (이미 그 상태)
  if (p_choice = 'keep' and sg.status = 'active') or (p_choice = 'disband' and sg.status = 'disbanded') then
    return jsonb_build_object('status', sg.status);
  end if;
  if sg.status <> 'dormant' then
    raise exception 'not_dormant';
  end if;

  if p_choice = 'keep' then
    update public.study_groups
       set status = 'active', dormant_at = null, last_active_at = now(), updated_at = now()
     where id = p_group_id;
    update public.study_members set dormancy_vote = null where group_id = p_group_id;
    return jsonb_build_object('status', 'active');
  end if;

  update public.study_members set dormancy_vote = 'disband', updated_at = now()
   where group_id = p_group_id and graduate_id = g.user_id;
  v_members := public.study_active_count(p_group_id);
  select count(*)::int into v_votes
    from public.study_members m
   where m.group_id = p_group_id and m.status = 'active' and m.dormancy_vote = 'disband';
  if v_votes * 2 > v_members then
    update public.study_groups set status = 'disbanded', disbanded_at = now(), updated_at = now() where id = p_group_id;
    update public.study_members set status = 'declined', updated_at = now()
     where group_id = p_group_id and status = 'pending';
    return jsonb_build_object('status', 'disbanded', 'disband_votes', v_votes, 'member_count', v_members);
  end if;
  return jsonb_build_object('status', 'dormant', 'disband_votes', v_votes, 'member_count', v_members);
end;
$$;

-- 내 그룹 (멤버·승인 대기, 최근 30일 안에 함께하지 못하게 된 신청)
create function public.my_study_groups()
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
  return coalesce((
    select jsonb_agg(public.study_group_summary(m.group_id, v_uid) order by m.status, m.updated_at desc)
    from public.study_members m
    join public.study_groups sg on sg.id = m.group_id
    where m.graduate_id = v_uid
      and (
        (m.status in ('active', 'pending') and sg.status <> 'disbanded')
        or (m.status = 'declined' and m.updated_at > now() - interval '30 days')
      )
  ), '[]'::jsonb);
end;
$$;

-- 함께할 그룹 찾기: 활동 중인 그룹 (자리 있는 것 먼저). p_kind로 유형을 고른다.
create function public.list_study_groups(p_kind text default null)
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
  if p_kind is not null and p_kind not in ('job_study', 'interview_study', 'cert_study', 'life_share') then
    raise exception 'invalid_input' using detail = 'kind';
  end if;
  return coalesce((
    select jsonb_agg(public.study_group_summary(x.id, v_uid) order by x.has_seat desc, x.created_at desc)
    from (
      select sg.id, sg.created_at, public.study_active_count(sg.id) < sg.capacity as has_seat
      from public.study_groups sg
      where sg.status = 'active' and (p_kind is null or sg.kind = p_kind)
      order by 3 desc, sg.created_at desc
      limit 50
    ) x
  ), '[]'::jsonb);
end;
$$;

-- 시스템 제안: 최근 체크인의 희망 직무(+3)·희망 지역(+1)이 맞고 자리가 있는 그룹 (점수는 임의 값)
create function public.suggest_study_groups(p_limit int default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, public.community_setting_int('community.suggest_limit', 3)), 1), 10);
  c record;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  select ck.desired_jobs, ck.desired_region into c
    from public.checkins ck
   where ck.graduate_id = v_uid
   order by ck.created_at desc
   limit 1;
  if not found then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(public.study_group_summary(x.id, v_uid) || jsonb_build_object('reasons', x.reasons)
                     order by x.score desc, x.created_at desc)
    from (
      select sg.id, sg.created_at,
             (case when sg.job_tag = any (c.desired_jobs) then 3 else 0 end)
               + (case when sg.region = c.desired_region then 1 else 0 end) as score,
             to_jsonb(array_remove(array[
               case when sg.job_tag = any (c.desired_jobs) then 'job' end,
               case when sg.region = c.desired_region then 'region' end
             ], null)) as reasons
      from public.study_groups sg
      where sg.status = 'active'
        and public.study_active_count(sg.id) < sg.capacity
        and not exists (
          select 1 from public.study_members m
          where m.group_id = sg.id and m.graduate_id = v_uid and m.status in ('active', 'pending', 'declined')
        )
        and (sg.job_tag = any (c.desired_jobs) or sg.region = c.desired_region)
      order by 3 desc, sg.created_at desc
      limit v_limit
    ) x
  ), '[]'::jsonb);
end;
$$;

-- 그룹 상세. 멤버 목록·출석·진행 상황·메신저 주소는 멤버에게만, 승인 대기 목록은 개설자에게만.
create function public.study_group_detail(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  sg public.study_groups;
  m public.study_members;
  v_member boolean;
  v_manager boolean;
  v_week date := public.community_week_start(now());
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  select * into sg from public.study_groups where id = p_group_id;
  if not found then
    raise exception 'not_found';
  end if;
  select * into m from public.study_members where group_id = p_group_id and graduate_id = v_uid;
  v_member := found and m.status = 'active';
  v_manager := sg.owner_id = v_uid or (sg.owner_id is null and v_member);

  v_out := public.study_group_summary(p_group_id, v_uid) || jsonb_build_object(
    'week_start', v_week,
    'dormant_at', sg.dormant_at,
    'can_manage', v_manager,
    'my_profile', case when m.graduate_id is not null and m.status in ('active', 'pending') then jsonb_build_object(
      'nickname', m.nickname, 'show_dept', m.show_dept, 'show_grad_year', m.show_grad_year) end,
    'my_vote', case when v_member then m.dormancy_vote end
  );

  if not v_member then
    return v_out;
  end if;

  return v_out || jsonb_build_object(
    'messenger_url', sg.messenger_url,
    'members', coalesce((
      select jsonb_agg(
        public.study_member_card(p_group_id, x.graduate_id) || jsonb_build_object(
          'is_owner', x.graduate_id = sg.owner_id,
          'is_me', x.graduate_id = v_uid,
          'attended_this_week', exists (
            select 1 from public.study_attendance a
            where a.group_id = p_group_id and a.graduate_id = x.graduate_id and a.week_start = v_week
          )
        ) order by x.joined_at, x.graduate_id)
      from public.study_members x
      where x.group_id = p_group_id and x.status = 'active'
    ), '[]'::jsonb),
    -- 최근 4주(임의) 출석과 한 줄 진행 상황. 지금 멤버인 사람의 것만.
    'weeks', coalesce((
      select jsonb_agg(jsonb_build_object('week_start', w.week_start, 'entries', w.entries) order by w.week_start desc)
      from (
        select a.week_start,
               jsonb_agg(jsonb_build_object(
                 'display_name', public.study_member_card(p_group_id, a.graduate_id) ->> 'display_name',
                 'is_me', a.graduate_id = v_uid,
                 'progress', a.progress
               ) order by a.created_at) as entries
        from public.study_attendance a
        join public.study_members x on x.group_id = a.group_id and x.graduate_id = a.graduate_id and x.status = 'active'
        where a.group_id = p_group_id and a.week_start > v_week - 28
        group by a.week_start
      ) w
    ), '[]'::jsonb),
    'disband_votes', (
      select count(*)::int from public.study_members x
      where x.group_id = p_group_id and x.status = 'active' and x.dormancy_vote = 'disband'
    ),
    'pending', case when v_manager then coalesce((
      select jsonb_agg(
        public.study_member_card(p_group_id, x.graduate_id) || jsonb_build_object(
          'graduate_id', x.graduate_id, 'requested_at', x.requested_at
        ) order by x.requested_at)
      from public.study_members x
      where x.group_id = p_group_id and x.status = 'pending'
    ), '[]'::jsonb) end
  );
end;
$$;

-- ═════════════════════════════ 4. 상담사 화면 ═════════════════════════════

-- 그룹 목록과 활동 수만 (설계서 "상담사 역할"). 멤버 이름·진행 상황 문장·메신저 주소는 돌려주지 않는다.
create function public.staff_study_groups()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_week date := public.community_week_start(now());
begin
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', sg.id,
      'name', sg.name,
      'kind', sg.kind,
      'visibility', sg.visibility,
      'status', sg.status,
      'capacity', sg.capacity,
      'member_count', public.study_active_count(sg.id),
      'pending_count', (select count(*)::int from public.study_members m where m.group_id = sg.id and m.status = 'pending'),
      'attendance_4w', (select count(*)::int from public.study_attendance a where a.group_id = sg.id and a.week_start > v_week - 28),
      'attendance_total', (select count(*)::int from public.study_attendance a where a.group_id = sg.id),
      'last_attendance_at', (select max(a.updated_at) from public.study_attendance a where a.group_id = sg.id),
      'created_at', sg.created_at,
      'dormant_at', sg.dormant_at,
      'disbanded_at', sg.disbanded_at
    ) order by case sg.status when 'active' then 0 when 'dormant' then 1 else 2 end, sg.created_at desc)
    from public.study_groups sg
  ), '[]'::jsonb);
end;
$$;

-- ═════════════════════════════ 5. 예약 작업 ═════════════════════════════

-- study_groups_dormancy (매주 월요일 10:00 KST, 임의 값). 마지막 활동 뒤 community.dormant_weeks(4주) 동안 출석이 없는
-- 활동 그룹을 휴면으로 바꾸고 멤버 모두에게 해산 여부를 묻는다(알림 study_group_dormant). 반환: 휴면 처리한 그룹 수
create function public.study_groups_dormancy(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_weeks int := public.community_setting_int('community.dormant_weeks', 4);
  r record;
  mm record;
  n int := 0;
begin
  for r in
    select sg.id, sg.name
    from public.study_groups sg
    where sg.status = 'active'
      and greatest(sg.last_active_at,
                   coalesce((select max(a.updated_at) from public.study_attendance a where a.group_id = sg.id), sg.created_at))
          <= p_now - make_interval(days => v_weeks * 7)
    for update
  loop
    update public.study_groups set status = 'dormant', dormant_at = p_now, updated_at = p_now where id = r.id;
    update public.study_members set dormancy_vote = null where group_id = r.id;
    for mm in select m.graduate_id from public.study_members m where m.group_id = r.id and m.status = 'active' loop
      perform public.enqueue_notification(
        mm.graduate_id, 'study_group_dormant',
        r.id::text || ':' || (p_now at time zone 'Asia/Seoul')::date::text,
        jsonb_build_object('group_id', r.id, 'group_name', r.name, 'weeks', v_weeks)
      );
    end loop;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ═════════════════════════════ 6. 주간 목표 ═════════════════════════════

-- 이번 주 할 일 1~3개 고르기 (체크인 끝, 진행 화면). 같은 목록을 다시 보내면 그대로(멱등). 이미 완료 체크한 주는 못 바꾼다.
-- p_codes에 'custom'이 있으면 p_custom(직접 쓴 할 일)이 있어야 한다.
create function public.set_weekly_goals(p_codes text[], p_custom text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
  v_week date := public.community_week_start(now());
  v_max int := public.community_setting_int('motivation.weekly_goal_max', 3);
  v_codes text[];
  v_custom text := nullif(btrim(coalesce(p_custom, '')), '');
begin
  g := public.require_graduate_self();
  select coalesce(array_agg(distinct c), '{}') into v_codes from unnest(coalesce(p_codes, '{}'::text[])) c;
  if cardinality(v_codes) < 1 or cardinality(v_codes) > v_max then
    raise exception 'invalid_input' using detail = 'count';
  end if;
  if not v_codes <@ array['view_postings', 'write_essay', 'update_resume', 'apply_one', 'practice_interview',
                          'browse_programs', 'study_plan', 'take_rest', 'custom']::text[] then
    raise exception 'invalid_input' using detail = 'code';
  end if;
  if ('custom' = any (v_codes)) <> (v_custom is not null) then
    raise exception 'invalid_input' using detail = 'custom';
  end if;
  if v_custom is not null and char_length(v_custom) > 40 then
    raise exception 'invalid_input' using detail = 'custom';
  end if;
  if exists (select 1 from public.weekly_goals w where w.graduate_id = g.user_id and w.week_start = v_week and w.checked_at is not null) then
    raise exception 'invalid_state' using detail = 'checked';
  end if;

  delete from public.weekly_goals w
   where w.graduate_id = g.user_id and w.week_start = v_week and not (w.code = any (v_codes));
  insert into public.weekly_goals as w (graduate_id, week_start, code, custom_text)
  select g.user_id, v_week, c, case when c = 'custom' then v_custom end
  from unnest(v_codes) c
  on conflict (graduate_id, week_start, code) do update set custom_text = excluded.custom_text;

  perform public.log_event('weekly_goals_set', g.user_id, jsonb_build_object('count', cardinality(v_codes)));
  return public.weekly_goal_week(g.user_id, v_week);
end;
$$;

create function public.weekly_goal_week(p_graduate_id uuid, p_week date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when count(*) = 0 then null else jsonb_build_object(
    'week_start', p_week,
    'checked_at', max(w.checked_at),
    'goals', jsonb_agg(jsonb_build_object('code', w.code, 'custom_text', w.custom_text, 'done', w.done) order by w.created_at, w.code)
  ) end
  from public.weekly_goals w
  where w.graduate_id = p_graduate_id and w.week_start = p_week
$$;

-- 지난주(또는 이번 주) 할 일 완료 체크. p_done에 한 일 코드. 다시 보내면 마지막 답으로 바뀐다(멱등).
create function public.check_weekly_goals(p_week_start date, p_done text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.graduates;
begin
  g := public.require_graduate_self();
  if p_week_start is null or p_week_start > public.community_week_start(now()) then
    raise exception 'invalid_input' using detail = 'week_start';
  end if;
  update public.weekly_goals w
     set done = w.code = any (coalesce(p_done, '{}'::text[])),
         checked_at = coalesce(w.checked_at, now())
   where w.graduate_id = g.user_id and w.week_start = p_week_start;
  if not found then
    raise exception 'not_found';
  end if;
  return public.weekly_goal_week(g.user_id, p_week_start);
end;
$$;

-- ═════════════════════════════ 7. 응원 메시지 ═════════════════════════════

-- 담당 상담사가 수료·면접 진행 때 보내는 짧은 메시지. 같은 수료(신청)·같은 날 면접에는 한 번만(두 번 보내면 처음 것을 돌려줌).
create function public.send_cheer_message(p_graduate_id uuid, p_occasion text, p_body text, p_application_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_max int := public.community_setting_int('motivation.cheer_max_length', 200);
  v_app uuid;
  v_title text;
  v_key text;
  v_row public.cheer_messages;
  v_name text;
begin
  if not public.is_assigned_counselor(p_graduate_id) then
    raise exception 'forbidden';
  end if;
  if p_occasion is null or p_occasion not in ('completion', 'interview') then
    raise exception 'invalid_input' using detail = 'occasion';
  end if;
  if char_length(v_body) < 1 or char_length(v_body) > v_max then
    raise exception 'invalid_input' using detail = 'body';
  end if;

  if p_occasion = 'completion' then
    select a.id, p.title into v_app, v_title
      from public.applications a
      join public.programs p on p.id = a.program_id
     where a.graduate_id = p_graduate_id and a.status = 'completed'
       and (p_application_id is null or a.id = p_application_id)
     order by a.decided_at desc nulls last, a.applied_at desc
     limit 1;
    if v_app is null then
      raise exception 'not_eligible';
    end if;
    v_key := v_app::text;
  else
    if not public.cheer_interview_eligible(p_graduate_id) then
      raise exception 'not_eligible';
    end if;
    v_key := 'interview:' || (now() at time zone 'Asia/Seoul')::date::text;
  end if;

  insert into public.cheer_messages (graduate_id, counselor_id, occasion, target_key, application_id, body)
  values (p_graduate_id, auth.uid(), p_occasion, v_key, v_app, v_body)
  on conflict (graduate_id, occasion, target_key) do nothing
  returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.cheer_messages
     where graduate_id = p_graduate_id and occasion = p_occasion and target_key = v_key;
    return jsonb_build_object('id', v_row.id, 'duplicate', true, 'created_at', v_row.created_at);
  end if;

  select u.name into v_name from public.users u where u.id = auth.uid();
  perform public.enqueue_notification(
    p_graduate_id, 'cheer_message', 'cheer:' || v_row.id::text,
    jsonb_build_object('occasion', p_occasion, 'program_title', v_title, 'counselor_name', v_name, 'message', v_body)
  );
  perform public.log_event('cheer_message_sent', p_graduate_id, jsonb_build_object('occasion', p_occasion));
  return jsonb_build_object('id', v_row.id, 'duplicate', false, 'created_at', v_row.created_at);
end;
$$;

-- 면접 진행 중인가: 라이프사이클 "면접 중"이거나 최근 체크인 단계가 "면접 진행 중"
create function public.cheer_interview_eligible(p_graduate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.graduates g where g.user_id = p_graduate_id and g.status = 'interviewing')
      or coalesce((
        select ck.stage = 'interviewing' from public.checkins ck
        where ck.graduate_id = p_graduate_id order by ck.created_at desc limit 1
      ), false)
$$;

-- 상담사 화면의 응원 메시지 칸: 보낼 수 있는 때(수료한 신청, 면접 진행)와 최근에 보낸 것. 담당 상담사만.
create function public.staff_cheer_context(p_graduate_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today text := (now() at time zone 'Asia/Seoul')::date::text;
begin
  if not public.is_assigned_counselor(p_graduate_id) then
    raise exception 'forbidden';
  end if;
  return jsonb_build_object(
    'max_length', public.community_setting_int('motivation.cheer_max_length', 200),
    'completions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'application_id', a.id, 'program_title', p.title,
        'cheered', exists (select 1 from public.cheer_messages c
                           where c.graduate_id = p_graduate_id and c.occasion = 'completion' and c.target_key = a.id::text)
      ) order by a.decided_at desc nulls last, a.applied_at desc)
      from public.applications a
      join public.programs p on p.id = a.program_id
      where a.graduate_id = p_graduate_id and a.status = 'completed'
    ), '[]'::jsonb),
    'interviewing', public.cheer_interview_eligible(p_graduate_id),
    'interview_cheered_today', exists (
      select 1 from public.cheer_messages c
      where c.graduate_id = p_graduate_id and c.occasion = 'interview' and c.target_key = 'interview:' || v_today
    ),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('occasion', c.occasion, 'body', c.body, 'created_at', c.created_at)
                       order by c.created_at desc)
      from (select * from public.cheer_messages c0 where c0.graduate_id = p_graduate_id order by c0.created_at desc limit 5) c
    ), '[]'::jsonb)
  );
end;
$$;

-- ═════════════════════════════ 8. 내 진행 (졸업생) ═════════════════════════════

-- 첨삭(review_requests, 확장 X6)이 있으면 타임라인에 넣는다. 테이블이나 칸이 없으면 빈 목록.
create function public.my_review_timeline(p_graduate_id uuid, p_limit int)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if pg_catalog.to_regclass('public.review_requests') is null then
    return '[]'::jsonb;
  end if;
  if (select count(*) from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'review_requests'
        and c.column_name in ('graduate_id', 'created_at')) < 2 then
    return '[]'::jsonb;
  end if;
  begin
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''kind'', ''review'', ''at'', r.created_at,'
         || ' ''status'', (to_jsonb(r) ->> ''status''), ''title'', null) order by r.created_at desc), ''[]''::jsonb)'
         || ' from (select * from public.review_requests where graduate_id = $1 order by created_at desc limit $2) r'
      into v_out using p_graduate_id, p_limit;
  exception when others then
    return '[]'::jsonb;
  end;
  return coalesce(v_out, '[]'::jsonb);
end;
$$;

-- 내 진행: 연속 체크인 계산용 월 목록(한국 시간 'YYYY-MM', 최근 36개월), 배지 4개, 진행 타임라인, 이번 주 할 일,
-- 완료 체크를 기다리는 지난주 할 일(최근 4주 안, 임의), 응원 메시지. 다른 졸업생 정보·졸업일·경과 기간은 넣지 않는다.
create function public.my_progress(p_timeline_limit int default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_week date := public.community_week_start(now());
  v_limit int := least(greatest(coalesce(p_timeline_limit, 50), 0), 200);
  v_pending date;
  v_timeline jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not exists (select 1 from public.graduates g where g.user_id = v_uid) then
    raise exception 'not_registered';
  end if;

  select max(w.week_start) into v_pending
    from public.weekly_goals w
   where w.graduate_id = v_uid and w.week_start < v_week and w.week_start >= v_week - 28 and w.checked_at is null;

  if v_limit > 0 then
    select coalesce(jsonb_agg(e order by (e ->> 'at')::timestamptz desc), '[]'::jsonb) into v_timeline
    from (
      select e from (
        select jsonb_build_object('kind', 'checkin', 'at', ck.created_at, 'status', ck.status, 'title', null) as e
        from public.checkins ck where ck.graduate_id = v_uid
        union all
        select jsonb_build_object('kind', 'application', 'at', a.applied_at, 'status', a.status, 'title', p.title)
        from public.applications a join public.programs p on p.id = a.program_id where a.graduate_id = v_uid
        union all
        select jsonb_build_object('kind', 'counseling', 'at', coalesce(cs.scheduled_at, cs.created_at), 'status', cs.status, 'title', null)
        from public.counseling_sessions cs where cs.graduate_id = v_uid and cs.status in ('booked', 'completed')
        union all
        select r.value from jsonb_array_elements(public.my_review_timeline(v_uid, v_limit)) as r(value)
      ) all_items
      order by (e ->> 'at')::timestamptz desc
      limit v_limit
    ) t;
  else
    v_timeline := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'week_start', v_week,
    'checkin_months', coalesce((
      select jsonb_agg(m order by m desc)
      from (
        select distinct to_char(ck.created_at at time zone 'Asia/Seoul', 'YYYY-MM') as m
        from public.checkins ck
        where ck.graduate_id = v_uid and ck.created_at > now() - interval '37 months'
      ) mm
    ), '[]'::jsonb),
    'badges', jsonb_build_array(
      jsonb_build_object('code', 'first_checkin',
        'earned_at', (select min(ck.created_at) from public.checkins ck where ck.graduate_id = v_uid)),
      jsonb_build_object('code', 'first_application',
        'earned_at', (select min(a.applied_at) from public.applications a where a.graduate_id = v_uid)),
      jsonb_build_object('code', 'first_counseling',
        'earned_at', (select min(coalesce(cs.scheduled_at, cs.updated_at)) from public.counseling_sessions cs
                      where cs.graduate_id = v_uid and cs.status = 'completed')),
      jsonb_build_object('code', 'first_completion',
        'earned_at', (select min(coalesce(
                        (select min(ae.created_at) from public.application_events ae
                          where ae.application_id = a.id and ae.to_status = 'completed'),
                        a.decided_at, a.applied_at))
                      from public.applications a where a.graduate_id = v_uid and a.status = 'completed'))
    ),
    'current_goals', public.weekly_goal_week(v_uid, v_week),
    'pending_check', case when v_pending is not null then public.weekly_goal_week(v_uid, v_pending) end,
    'timeline', v_timeline,
    'cheers', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'occasion', c.occasion, 'body', c.body,
                                          'counselor_name', u.name, 'created_at', c.created_at) order by c.created_at desc)
      from (select * from public.cheer_messages c0 where c0.graduate_id = v_uid order by c0.created_at desc limit 10) c
      left join public.users u on u.id = c.counselor_id
    ), '[]'::jsonb)
  );
end;
$$;

-- ═════════════════════════════ 9. 실행 권한 ═════════════════════════════
-- 새 함수는 기본으로 PUBLIC에 열리므로 모두 거둔 뒤 필요한 것만 준다. anon에게는 열지 않는다.
revoke execute on function
  public.community_week_start(timestamptz),
  public.community_setting_int(text, int),
  public.community_limits(),
  public.community_require_graduate(),
  public.community_parse_profile(jsonb),
  public.study_member_card(uuid, uuid),
  public.study_active_count(uuid),
  public.study_open_membership_count(uuid),
  public.study_group_summary(uuid, uuid),
  public.create_study_group(jsonb),
  public.join_study_group(uuid, jsonb),
  public.decide_study_join(uuid, uuid, boolean),
  public.leave_study_group(uuid),
  public.update_study_profile(uuid, jsonb),
  public.check_in_study_group(uuid, text),
  public.vote_study_group(uuid, text),
  public.my_study_groups(),
  public.list_study_groups(text),
  public.suggest_study_groups(int),
  public.study_group_detail(uuid),
  public.staff_study_groups(),
  public.study_groups_dormancy(timestamptz),
  public.set_weekly_goals(text[], text),
  public.weekly_goal_week(uuid, date),
  public.check_weekly_goals(date, text[]),
  public.send_cheer_message(uuid, text, text, uuid),
  public.cheer_interview_eligible(uuid),
  public.staff_cheer_context(uuid),
  public.my_review_timeline(uuid, int),
  public.my_progress(int)
from public, anon, authenticated;

-- 화면이 부르는 함수 (안에서 본인·역할을 다시 확인)
grant execute on function
  public.community_limits(),
  public.create_study_group(jsonb),
  public.join_study_group(uuid, jsonb),
  public.decide_study_join(uuid, uuid, boolean),
  public.leave_study_group(uuid),
  public.update_study_profile(uuid, jsonb),
  public.check_in_study_group(uuid, text),
  public.vote_study_group(uuid, text),
  public.my_study_groups(),
  public.list_study_groups(text),
  public.suggest_study_groups(int),
  public.study_group_detail(uuid),
  public.staff_study_groups(),
  public.set_weekly_goals(text[], text),
  public.check_weekly_goals(date, text[]),
  public.send_cheer_message(uuid, text, text, uuid),
  public.staff_cheer_context(uuid),
  public.my_progress(int)
to authenticated;

-- 서버(service_role)·예약 작업
grant execute on function
  public.study_groups_dormancy(timestamptz)
to service_role;
