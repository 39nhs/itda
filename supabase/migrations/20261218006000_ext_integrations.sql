-- 확장 C·A 외부 연동 (X2 카카오 알림톡, X9 SSO·학사 연동, X10 고용24 채용정보) — 우리 쪽 자리만 만든다.
--
-- 외부 서비스의 실제 요청·응답 모양은 공식 명세를 확인한 뒤 채운다 (docs/integrations/*.md).
-- 여기서는 기능 스위치, 발송 채널 기록, 졸업생 알림 채널 선택, 공고 수집 결과 넣기만 만든다.
-- 이미 있는 함수(job_kind, invoke_job_function, claim_due_notifications 등)는 다시 만들지 않는다.
-- 예약 작업 등록(job_kind·lib/jobs/registry.ts·pg_cron)은 공용 파일이라 이 PR에서 하지 않는다 (PR 설명의 등록 표).
--
-- 이름은 모두 임의로 정했다: 스위치 sso_login·academic_roster_sync·work24_jobs, 컬럼 notifications.delivered_channel·
-- delivery_note, job_postings.source·collected_at, 함수 integration_switches·alimtalk_dispatch_context·
-- record_delivery_channel·my_notify_channel·set_notify_channel·upsert_external_job_postings.

-- ───────────────────────────── 1. 기능 스위치 (기본 꺼짐) ─────────────────────────────
-- kakao_alimtalk은 20261214000500에 이미 있다(꺼짐).
insert into public.feature_flags (name, enabled) values
  ('sso_login', false),
  ('academic_roster_sync', false),
  ('work24_jobs', false)
on conflict (name) do nothing;

-- ───────────────────────────── 2. 컬럼 추가 ─────────────────────────────
-- 알림이 실제로 어느 채널로 나갔는지. notifications.channel은 'email' 그대로 둔다:
-- 야간 금지·하루 한도(claim_due_notifications)가 channel = 'email' 행을 세므로, 알림톡으로 보낸 건도 같은 한도에 들어간다.
alter table public.notifications
  add column delivered_channel text check (delivered_channel in ('email', 'alimtalk')),
  -- 알림톡을 시도했다가 메일로 대체한 이유 등 (예: 'alimtalk_failed:timeout'). 받는 사람 정보는 넣지 않는다
  add column delivery_note text check (char_length(delivery_note) <= 200);

-- 외부에서 수집한 공고 표시. null = 관리자가 직접 넣은 공고
alter table public.job_postings
  add column source text check (source in ('work24')),
  add column collected_at timestamptz;
create index job_postings_source_url_idx on public.job_postings (source_url) where source_url is not null;

-- ───────────────────────────── 3. 스위치 읽기 ─────────────────────────────
-- 연동 스위치 네 개를 한 번에. 관리자 화면(/staff/integrations)과 서버(service_role: 발송기·예약 작업·로그인 화면)가 쓴다.
create function public.integration_switches()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  return jsonb_build_object(
    'kakao_alimtalk', coalesce((select f.enabled from public.feature_flags f where f.name = 'kakao_alimtalk'), false),
    'sso_login', coalesce((select f.enabled from public.feature_flags f where f.name = 'sso_login'), false),
    'academic_roster_sync', coalesce((select f.enabled from public.feature_flags f where f.name = 'academic_roster_sync'), false),
    'work24_jobs', coalesce((select f.enabled from public.feature_flags f where f.name = 'work24_jobs'), false)
  );
end;
$$;

-- ───────────────────────────── 4. 알림톡 발송 (X2) ─────────────────────────────
-- 발송기(lib/notify/channels)가 한 회차에 한 번 부른다: 스위치 상태 + 졸업생별 알림 채널·휴대전화.
-- 알림 채널은 graduates.contact_prefs.notify_channel ('email' | 'alimtalk', 없으면 email).
-- 휴대전화는 암호문이 있으면 풀어서 읽는다(pii_read). 서버(service_role) 전용.
create function public.alimtalk_dispatch_context(p_user_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_enabled boolean := coalesce((select f.enabled from public.feature_flags f where f.name = 'kakao_alimtalk'), false);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  if not v_enabled or p_user_ids is null or cardinality(p_user_ids) = 0 then
    return jsonb_build_object('enabled', v_enabled, 'recipients', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'enabled', true,
    'recipients', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', g.user_id,
               'notify_channel', coalesce(g.contact_prefs ->> 'notify_channel', 'email'),
               'phone', public.pii_read(g.phone_enc, g.phone)))
        from public.graduates g
       where g.user_id = any (p_user_ids)
         and g.contact_prefs ->> 'notify_channel' = 'alimtalk'
    ), '[]'::jsonb)
  );
end;
$$;

-- 실제로 나간 채널 기록 (record_notification_result 다음에 부른다). 같은 값이면 바꾸지 않는다(멱등).
create function public.record_delivery_channel(p_id uuid, p_channel text, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  if p_channel is null or p_channel not in ('email', 'alimtalk') then
    raise exception 'invalid_input' using detail = coalesce(p_channel, '');
  end if;
  update public.notifications n
     set delivered_channel = p_channel,
         delivery_note = left(p_note, 200)
   where n.id = p_id
     and (n.delivered_channel is distinct from p_channel or n.delivery_note is distinct from left(p_note, 200));
end;
$$;

-- 졸업생 설정 화면: 내 알림 채널, 알림톡을 고를 수 있는지(스위치), 휴대전화가 있는지
create function public.my_notify_channel()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  g record;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select coalesce(x.contact_prefs ->> 'notify_channel', 'email') as channel,
         coalesce(btrim(public.pii_read(x.phone_enc, x.phone)), '') <> '' as has_phone
    into g
    from public.graduates x
   where x.user_id = v_uid;
  if not found then
    raise exception 'not_registered';
  end if;
  return jsonb_build_object(
    'channel', case when g.channel = 'alimtalk' then 'alimtalk' else 'email' end,
    'alimtalk_available', coalesce((select f.enabled from public.feature_flags f where f.name = 'kakao_alimtalk'), false),
    'has_phone', g.has_phone
  );
end;
$$;

-- 졸업생이 알림 채널을 고른다. 알림톡은 스위치가 켜져 있고 휴대전화가 있을 때만. 같은 값이면 그대로(멱등).
-- 오류: not_authenticated, not_registered, invalid_input, feature_disabled, phone_required
create function public.set_notify_channel(p_channel text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_phone text;
  v_prefs jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_channel is null or p_channel not in ('email', 'alimtalk') then
    raise exception 'invalid_input' using detail = 'channel';
  end if;
  select public.pii_read(g.phone_enc, g.phone), g.contact_prefs
    into v_phone, v_prefs
    from public.graduates g
   where g.user_id = v_uid
   for update;
  if not found then
    raise exception 'not_registered';
  end if;
  if p_channel = 'alimtalk' then
    if not coalesce((select f.enabled from public.feature_flags f where f.name = 'kakao_alimtalk'), false) then
      raise exception 'feature_disabled';
    end if;
    if coalesce(btrim(v_phone), '') = '' then
      raise exception 'phone_required';
    end if;
  end if;
  if coalesce(v_prefs ->> 'notify_channel', 'email') <> p_channel then
    update public.graduates g
       set contact_prefs = coalesce(g.contact_prefs, '{}'::jsonb) || jsonb_build_object('notify_channel', p_channel)
     where g.user_id = v_uid;
  end if;
  return jsonb_build_object('channel', p_channel);
end;
$$;

-- ───────────────────────────── 5. 채용공고 수집 결과 넣기 (X10) ─────────────────────────────
-- p_rows: lib/integrations/work24/normalize.ts가 만든 우리 쪽 모양
--   [{"company", "title", "tags": [...], "region", "deadline", "source_url"}]
-- 중복 판정은 source_url: 같은 주소의 공고가 있으면 내용을 고치고(바뀐 게 없으면 그대로), 없으면 새로 넣는다.
-- 칸 검사는 upsert_job_posting(관리자 입력)과 같은 기준. 틀린 행은 건너뛰고 errors에 번호와 코드를 남긴다.
-- 관리자가 직접 넣은 같은 주소의 공고는 덮어쓰지 않는다(unchanged로 센다, 관리자 입력 우선. 임의 판단).
-- 서버(service_role) 전용. 같은 수집이 동시에 돌지 않게 트랜잭션 잠금을 건다.
create function public.upsert_external_job_postings(p_source text, p_rows jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_idx bigint;
  v_company text;
  v_title text;
  v_region text;
  v_url text;
  v_deadline timestamptz;
  v_tags text[];
  v_existing public.job_postings%rowtype;
  v_inserted int := 0;
  v_updated int := 0;
  v_unchanged int := 0;
  v_errors jsonb := '[]'::jsonb;
  v_code text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  if p_source is null or p_source not in ('work24') then
    raise exception 'invalid_input' using detail = 'source';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid_input' using detail = 'rows';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('upsert_external_job_postings:' || p_source));

  for v_item, v_idx in select e.value, e.ordinality from jsonb_array_elements(p_rows) with ordinality as e loop
    v_code := null;
    v_company := btrim(coalesce(v_item ->> 'company', ''));
    v_title := btrim(coalesce(v_item ->> 'title', ''));
    v_region := nullif(v_item ->> 'region', '');
    v_url := nullif(btrim(coalesce(v_item ->> 'source_url', '')), '');
    begin
      v_deadline := nullif(v_item ->> 'deadline', '')::timestamptz;
    exception when others then
      v_code := 'invalid_deadline';
    end;
    if v_code is null and v_item ? 'tags' and jsonb_typeof(v_item -> 'tags') not in ('array', 'null') then
      v_code := 'invalid_tags';
    end if;
    if v_code is null then
      select coalesce(array_agg(distinct btrim(t)) filter (where btrim(t) <> ''), '{}')
        into v_tags
        from jsonb_array_elements_text(coalesce(nullif(v_item -> 'tags', 'null'::jsonb), '[]'::jsonb)) t;
      if v_url is null or v_url !~ '^https?://[^\s]+$' or char_length(v_url) > 500 then
        v_code := 'invalid_source_url';
      elsif v_company = '' or char_length(v_company) > 100 then
        v_code := 'invalid_company';
      elsif v_title = '' or char_length(v_title) > 200 then
        v_code := 'invalid_title';
      elsif cardinality(v_tags) > 12 then
        v_code := 'invalid_tags';
      elsif v_region is not null and v_region not in ('daegu_gyeongbuk', 'capital', 'other', 'online') then
        v_code := 'invalid_region';
      end if;
    end if;
    if v_code is not null then
      v_errors := v_errors || jsonb_build_object('row', v_idx, 'code', v_code);
      continue;
    end if;

    select * into v_existing
      from public.job_postings j
     where j.source_url = v_url
     order by j.created_at
     limit 1;

    if not found then
      insert into public.job_postings (company, title, tags, region, deadline, source_url, source, collected_at)
      values (v_company, v_title, v_tags, v_region, v_deadline, v_url, p_source, now());
      v_inserted := v_inserted + 1;
    elsif v_existing.source is distinct from p_source then
      v_unchanged := v_unchanged + 1;
    elsif v_existing.company = v_company and v_existing.title = v_title and v_existing.tags = v_tags
          and v_existing.region is not distinct from v_region and v_existing.deadline is not distinct from v_deadline then
      v_unchanged := v_unchanged + 1;
    else
      update public.job_postings j
         set company = v_company, title = v_title, tags = v_tags, region = v_region, deadline = v_deadline,
             collected_at = now()
       where j.id = v_existing.id;
      v_updated := v_updated + 1;
    end if;
  end loop;

  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'unchanged', v_unchanged, 'errors', v_errors);
end;
$$;

-- ───────────────────────────── 6. 권한 ─────────────────────────────
-- anon에게는 아무것도 열지 않는다.
revoke all on function public.integration_switches() from public, anon, authenticated;
revoke all on function public.alimtalk_dispatch_context(uuid[]) from public, anon, authenticated;
revoke all on function public.record_delivery_channel(uuid, text, text) from public, anon, authenticated;
revoke all on function public.my_notify_channel() from public, anon, authenticated;
revoke all on function public.set_notify_channel(text) from public, anon, authenticated;
revoke all on function public.upsert_external_job_postings(text, jsonb) from public, anon, authenticated;

grant execute on function public.integration_switches() to authenticated, service_role;
grant execute on function public.alimtalk_dispatch_context(uuid[]) to service_role;
grant execute on function public.record_delivery_channel(uuid, text, text) to service_role;
grant execute on function public.my_notify_channel() to authenticated;
grant execute on function public.set_notify_channel(text) to authenticated;
grant execute on function public.upsert_external_job_postings(text, jsonb) to service_role;
