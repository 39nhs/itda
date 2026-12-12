-- 3차 상담사 핵심 화면(대시보드·졸업생 상세·상담 기록·일괄 연락)에 필요한 DB 함수
--
-- 함수 (클라이언트 = authenticated)
--   reveal_graduate_contact(graduate_id) → jsonb           연락처 전체 보기 + 감사 로그(contact_viewed)
--   record_crisis_contact(signal_id, channel, result)      위기 신호 연락 결과 기록 (log_contact + 위기 연락 할 일 완료)
--   create_counseling_record(graduate_id, channel, kind)   예약 없이 한 상담(전화·방문)의 기록 만들기
--   ai_summary_quota() → jsonb                             AI 요약 하루 한도·기능 스위치
--   record_ai_call(purpose, tokens_in, tokens_out)         AI 호출 기록 (lib/ai onCall → ai_calls)
--   preview_bulk_message(filter) → jsonb                   일괄 연락 대상 미리보기
--   send_bulk_message(filter, template, batch_id) → jsonb  일괄 연락 = 알림 예약(type bulk_message)
--   my_bulk_messages(limit) → jsonb                        내 일괄 연락 발송 결과
--
-- 오류는 메시지에 코드만 넣는다: not_authenticated, forbidden, invalid_input, not_found, no_recipients
-- 모든 함수는 security definer + search_path '' 이고, 함수 안에서 역할을 다시 확인한다.

-- ═════════════ 규칙 설정값 ═════════════

insert into public.settings (key, value, description) values
  ('dashboard.display', '{"recent_checkin_hours": 24, "urgent_response_days": 7}'::jsonb,
   '상담사 대시보드 표시 기준 (임의 값). recent_checkin_hours: 이 시간 안에 체크인한 행을 색으로 구분, urgent_response_days: KPI "긴급 대응률"(긴급 졸업생 중 이 기간 안에 연락한 비율)의 기간(일)')
on conflict (key) do nothing;

-- ═════════════ 스키마 추가 ═════════════

-- 추가(임의): 위기 신호의 연락 결과 (설계서 위기 대응 프로토콜 "연락 결과(통화함, 부재, 연계함)를 기록")
alter table public.crisis_signals
  add column contact_id uuid references public.contacts (id) on delete set null,
  add column contact_result text check (contact_result in ('reached', 'no_answer', 'replied', 'referred')),
  add column contacted_at timestamptz,
  add column contacted_by uuid references public.users (id) on delete set null;

-- 추가(임의): 일괄 연락 발송 묶음. 알림(notifications)은 type 'bulk_message', target_id = 이 id
create table public.bulk_messages (
  id uuid primary key,
  counselor_id uuid not null references public.users (id) on delete cascade,
  filter jsonb not null,
  template text not null,
  subject text not null,
  recipient_count int not null default 0 check (recipient_count >= 0),
  -- 제외한 사람 수: {"contact_refused": n, "closed": n, "no_consent": n, "no_email": n}
  excluded jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index bulk_messages_counselor_idx on public.bulk_messages (counselor_id, created_at desc);

alter table public.bulk_messages enable row level security;
revoke all on table public.bulk_messages from anon, authenticated;
grant select on public.bulk_messages to authenticated;
-- TODO(결정 필요: 권한 매트릭스 빈칸) 보낸 상담사 본인만 읽는다. 쓰기는 send_bulk_message
create policy bulk_messages_select_own on public.bulk_messages
  for select to authenticated
  using (counselor_id = (select auth.uid()));

-- ═════════════ 연락처 전체 보기 ═════════════

-- 목록·상세는 010-****-1234로 가려 보여 주고, "보기"를 누르면 이 함수로 전체를 받는다(설계서 보안 기능 "화면 노출 최소화").
-- 담당 상담사·관리자만(권한 매트릭스 프로필·연락처). 부를 때마다 audit_logs에 contact_viewed를 남긴다.
-- 반환: {"graduate_id", "phone", "email"}
create function public.reveal_graduate_contact(p_graduate_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_email text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not (public.is_assigned_counselor(p_graduate_id) or public.is_admin()) then
    raise exception 'forbidden';
  end if;
  select g.phone, u.email into v_phone, v_email
  from public.graduates g
  join public.users u on u.id = g.user_id
  where g.user_id = p_graduate_id;
  if not found then
    raise exception 'not_found';
  end if;
  perform public.log_audit('contact_viewed', p_graduate_id::text, jsonb_build_object('fields', jsonb_build_array('phone', 'email')));
  return jsonb_build_object('graduate_id', p_graduate_id, 'phone', v_phone, 'email', v_email);
end;
$$;

-- ═════════════ 위기 신호 연락 결과 ═════════════

-- record_crisis_contact(signal_id, channel, result): 담당 상담사만. log_contact로 연락을 남기고 신호에 결과를 적는다.
-- 통화·회신·연계(reached, replied, referred)면 위기 연락 할 일을 끝내 신호를 닫는다(→ 위험도 재계산 트리거).
-- 부재(no_answer)는 결과만 남기고 할 일은 열어 둔다(다시 연락해야 하므로, 임의).
-- 같은 내용을 1분 안에 다시 보내면 log_contact가 같은 기록을 돌려주므로 결과도 같다(멱등).
-- 반환: {"signal_id", "contact_id", "result", "closed", "task_done_at"}
create function public.record_crisis_contact(p_signal_id uuid, p_channel text, p_result text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.crisis_signals%rowtype;
  v_contact jsonb;
  v_contact_id uuid;
  v_contact_at timestamptz;
  v_done timestamptz;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_s from public.crisis_signals where id = p_signal_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if not public.is_assigned_counselor(v_s.graduate_id) then
    raise exception 'forbidden';
  end if;

  -- 입력 검사와 중복 처리는 log_contact가 한다 (invalid_input)
  v_contact := public.log_contact(v_s.graduate_id, p_channel, p_result);
  v_contact_id := (v_contact ->> 'contact_id')::uuid;
  select c.created_at into v_contact_at from public.contacts c where c.id = v_contact_id;

  update public.crisis_signals
  set contact_id = v_contact_id, contact_result = p_result, contacted_at = v_contact_at, contacted_by = v_uid
  where id = v_s.id;

  if p_result in ('reached', 'replied', 'referred') and v_s.task_id is not null then
    update public.counselor_tasks
    set done_at = coalesce(done_at, now()), counselor_id = coalesce(counselor_id, v_uid)
    where id = v_s.task_id
    returning done_at into v_done;
  else
    select t.done_at into v_done from public.counselor_tasks t where t.id = v_s.task_id;
  end if;

  return jsonb_build_object(
    'signal_id', v_s.id,
    'contact_id', v_contact_id,
    'result', p_result,
    'closed', v_done is not null,
    'task_done_at', v_done
  );
end;
$$;

-- ═════════════ 예약 없이 한 상담의 기록 ═════════════

-- create_counseling_record(graduate_id, channel, kind): 담당 상담사가 전화·방문으로 바로 한 상담의 기록 자리를 만든다.
-- 상태는 완료(completed), 시각은 지금. 메모는 save_counseling_note로 저장한다.
-- 같은 상담사가 같은 졸업생에게 10분 안에 만든 빈 기록(메모 없음)이 있으면 그것을 돌려준다(연타 방지, 임의 값).
-- 반환: {"session_id", "created"}
create function public.create_counseling_record(p_graduate_id uuid, p_channel text default null, p_kind text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_assigned_counselor(p_graduate_id) then
    raise exception 'forbidden';
  end if;
  if (p_channel is not null and p_channel not in ('in_person', 'phone', 'video'))
     or (p_kind is not null and p_kind not in ('career', 'documents', 'mock_interview', 'wellbeing')) then
    raise exception 'invalid_input';
  end if;

  select s.id into v_id
  from public.counseling_sessions s
  where s.graduate_id = p_graduate_id and s.counselor_id = v_uid
    and s.status = 'completed' and s.note is null and s.ai_summary is null
    and s.created_at > now() - interval '10 minutes'
  order by s.created_at desc
  limit 1;
  if v_id is not null then
    return jsonb_build_object('session_id', v_id, 'created', false);
  end if;

  insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, channel, kind, status)
  values (p_graduate_id, v_uid, now(), p_channel, p_kind, 'completed')
  returning id into v_id;
  perform public.try_recompute_risk(p_graduate_id);
  return jsonb_build_object('session_id', v_id, 'created', true);
end;
$$;

-- ═════════════ AI 요약 한도·호출 기록 ═════════════

-- 반환: {"enabled": 기능 스위치 ai_summary, "used_today": 오늘(KST) 호출 수, "limit": ai.daily_call_limit, "remaining"}
create function public.ai_summary_quota()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit int := public.staff_setting_int('ai.daily_call_limit', 30);
  v_start timestamptz := ((now() at time zone 'Asia/Seoul')::date)::timestamp at time zone 'Asia/Seoul';
  v_used int;
  v_enabled boolean;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  select count(*)::int into v_used
  from public.ai_calls a
  where a.user_id = auth.uid() and a.created_at >= v_start and a.created_at < v_start + interval '1 day';
  v_enabled := coalesce((select f.enabled from public.feature_flags f where f.name = 'ai_summary'), true);
  return jsonb_build_object('enabled', v_enabled, 'used_today', v_used, 'limit', v_limit,
                            'remaining', greatest(v_limit - v_used, 0));
end;
$$;

-- record_ai_call(purpose, tokens_in, tokens_out): lib/ai의 onCall이 부른다. 사용자는 호출자로 고정. 본문은 받지 않는다.
-- 반환: {"id"}
create function public.record_ai_call(p_purpose text, p_tokens_in int, p_tokens_out int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_staff() then
    raise exception 'forbidden';
  end if;
  if p_purpose is distinct from 'note_summary'
     or p_tokens_in is null or p_tokens_out is null or p_tokens_in < 0 or p_tokens_out < 0 then
    raise exception 'invalid_input';
  end if;
  insert into public.ai_calls (user_id, purpose, tokens_in, tokens_out)
  values (auth.uid(), p_purpose, p_tokens_in, p_tokens_out)
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

-- ═════════════ 일괄 연락 ═════════════

-- 대상 고르기 (내부용). 상담사의 담당 졸업생만.
-- filter: {"statuses": [라이프사이클 상태...], "levels": [watch|caution|urgent...], "no_response_days": n | null}
--   빈 배열·null은 조건 없음. no_response_days: 마지막 체크인(없으면 가입 동의 시각)에서 n일 이상 지남.
-- excluded_reason: null(보냄) | closed(종결) | contact_refused(연락 중단·일괄 연락 수신 끔)
--                  | no_consent(선택 동의 "상담사 연락"을 끔, 임의) | no_email(메일 주소 없음)
create function public.bulk_message_targets(p_counselor_id uuid, p_filter jsonb)
returns table (graduate_id uuid, name text, excluded_reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_statuses text[];
  v_levels text[];
  v_days int;
begin
  if p_filter is null or jsonb_typeof(p_filter) <> 'object'
     or (p_filter ? 'statuses' and jsonb_typeof(p_filter -> 'statuses') not in ('array', 'null'))
     or (p_filter ? 'levels' and jsonb_typeof(p_filter -> 'levels') not in ('array', 'null'))
     or (p_filter ? 'no_response_days' and jsonb_typeof(p_filter -> 'no_response_days') not in ('number', 'null')) then
    raise exception 'invalid_input' using detail = 'filter';
  end if;
  v_statuses := array(select jsonb_array_elements_text(coalesce(nullif(p_filter -> 'statuses', 'null'::jsonb), '[]'::jsonb)));
  v_levels := array(select jsonb_array_elements_text(coalesce(nullif(p_filter -> 'levels', 'null'::jsonb), '[]'::jsonb)));
  begin
    v_days := (p_filter ->> 'no_response_days')::int;
  exception when others then
    raise exception 'invalid_input' using detail = 'filter';
  end;
  if not (v_statuses <@ array['invited', 'active', 'resting', 'interviewing', 'lost_contact', 'pending_employment', 'employed', 'closed'])
     or not (v_levels <@ array['watch', 'caution', 'urgent'])
     or (v_days is not null and (v_days < 1 or v_days > 3650)) then
    raise exception 'invalid_input' using detail = 'filter';
  end if;

  return query
  select
    g.user_id,
    u.name,
    case
      when g.status = 'closed' then 'closed'
      when exists (
        select 1 from public.notification_prefs p
        where p.user_id = g.user_id and p.type in ('all', 'bulk_message') and not p.enabled
      ) then 'contact_refused'
      when (g.consent_optional ->> 'counselor_contact') = 'false' then 'no_consent'
      when nullif(btrim(coalesce(u.email, '')), '') is null then 'no_email'
      else null
    end
  from public.graduates g
  join public.users u on u.id = g.user_id
  left join public.risk_scores r on r.graduate_id = g.user_id
  where g.counselor_id = p_counselor_id
    and (cardinality(v_statuses) = 0 or g.status = any (v_statuses))
    and (cardinality(v_levels) = 0 or r.level = any (v_levels))
    and (
      v_days is null
      or coalesce(
           (select max(c.created_at) from public.checkins c where c.graduate_id = g.user_id),
           g.consent_at
         ) <= now() - make_interval(days => v_days)
    )
  order by u.name, g.user_id;
end;
$$;

create function public.bulk_message_excluded(p_counselor_id uuid, p_filter jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'closed', count(*) filter (where t.excluded_reason = 'closed'),
    'contact_refused', count(*) filter (where t.excluded_reason = 'contact_refused'),
    'no_consent', count(*) filter (where t.excluded_reason = 'no_consent'),
    'no_email', count(*) filter (where t.excluded_reason = 'no_email')
  )
  from public.bulk_message_targets(p_counselor_id, p_filter) t
$$;

-- preview_bulk_message(filter): 담당 상담사(counselor)만. 보내지 않고 대상만 센다.
-- 반환: {"total", "recipient_count", "recipients": [{graduate_id, name}], "excluded": {closed, contact_refused, no_consent, no_email}}
create function public.preview_bulk_message(p_filter jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_counselor() then
    raise exception 'forbidden';
  end if;
  select jsonb_build_object(
    'total', count(*),
    'recipient_count', count(*) filter (where t.excluded_reason is null),
    'recipients', coalesce(
      jsonb_agg(jsonb_build_object('graduate_id', t.graduate_id, 'name', t.name)) filter (where t.excluded_reason is null),
      '[]'::jsonb
    )
  )
  into v_out
  from public.bulk_message_targets(auth.uid(), p_filter) t;
  return v_out || jsonb_build_object('excluded', public.bulk_message_excluded(auth.uid(), p_filter));
end;
$$;

-- send_bulk_message(filter, template, batch_id): 담당 졸업생에게 일괄 연락을 알림으로 예약한다.
-- - template: {"key": 템플릿 키, "subject": 제목(100자), "body": 본문(2000자, 줄바꿈 가능)}. HTML 불가,
--   졸업생 메일 금지어("위험도", "미취업")가 있으면 invalid_input.
-- - 알림: type 'bulk_message', target_id = 묶음 id, payload {batch_id, template, subject, body, counselor_id, counselor_name}.
--   실제 발송과 야간 금지·하루 한도·연락 중단 검사는 send_due_notifications(E17)가 한다.
-- - batch_id를 주면 같은 id로 다시 보내도 새로 예약하지 않고 처음 결과를 돌려준다(멱등). 없으면 새로 만든다.
-- - 보낼 사람이 없으면 no_recipients.
-- 반환: {"batch_id", "recipient_count", "excluded", "duplicate"}
create function public.send_bulk_message(p_filter jsonb, p_template jsonb, p_batch_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_batch uuid := coalesce(p_batch_id, gen_random_uuid());
  v_existing public.bulk_messages%rowtype;
  v_claimed uuid;
  v_key text;
  v_subject text;
  v_body text;
  v_counselor_name text;
  v_count int := 0;
  v_excluded jsonb;
  r record;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_counselor() then
    raise exception 'forbidden';
  end if;
  if p_template is null or jsonb_typeof(p_template) <> 'object' then
    raise exception 'invalid_input' using detail = 'template';
  end if;
  v_key := btrim(coalesce(p_template ->> 'key', ''));
  v_subject := btrim(coalesce(p_template ->> 'subject', ''));
  v_body := btrim(coalesce(p_template ->> 'body', ''));
  if v_key !~ '^[a-z][a-z0-9_]{0,39}$'
     or char_length(v_subject) not between 1 and 100
     or char_length(v_body) not between 1 and 2000
     or public.staff_text_has_html(v_subject) or public.staff_text_has_html(v_body)
     or (v_subject || v_body) ~ '(위험도|미취업)' then
    raise exception 'invalid_input' using detail = 'template';
  end if;

  -- 묶음 id를 먼저 잡는다. 같은 id로 동시에 오면 뒤의 요청은 앞의 것이 끝난 뒤 처음 결과를 받는다
  insert into public.bulk_messages (id, counselor_id, filter, template, subject)
  values (v_batch, v_uid, p_filter, v_key, v_subject)
  on conflict (id) do nothing
  returning id into v_claimed;
  if v_claimed is null then
    select * into v_existing from public.bulk_messages where id = v_batch;
    if v_existing.counselor_id <> v_uid then
      raise exception 'forbidden';
    end if;
    return jsonb_build_object('batch_id', v_existing.id, 'recipient_count', v_existing.recipient_count,
                              'excluded', v_existing.excluded, 'duplicate', true);
  end if;

  select u.name into v_counselor_name from public.users u where u.id = v_uid;
  for r in select t.graduate_id from public.bulk_message_targets(v_uid, p_filter) t where t.excluded_reason is null loop
    perform public.enqueue_notification(
      r.graduate_id, 'bulk_message', v_batch::text,
      jsonb_build_object('batch_id', v_batch, 'template', v_key, 'subject', v_subject, 'body', v_body,
                         'counselor_id', v_uid, 'counselor_name', v_counselor_name)
    );
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then
    raise exception 'no_recipients';
  end if;

  v_excluded := public.bulk_message_excluded(v_uid, p_filter);
  update public.bulk_messages set recipient_count = v_count, excluded = v_excluded where id = v_batch;
  perform public.log_event('bulk_message_sent', null, jsonb_build_object('template', v_key, 'recipients', v_count));
  return jsonb_build_object('batch_id', v_batch, 'recipient_count', v_count, 'excluded', v_excluded, 'duplicate', false);
end;
$$;

-- my_bulk_messages(limit): 내가 보낸 일괄 연락 최근 n건(기본 20, 최대 100)과 알림 상태별 수.
-- 반환: [{batch_id, template, subject, recipient_count, excluded, created_at,
--         status_counts: {pending, sent, failed, skipped}}]
create function public.my_bulk_messages(p_limit int default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_counselor() then
    raise exception 'forbidden';
  end if;
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'batch_id', b.id, 'template', b.template, 'subject', b.subject, 'recipient_count', b.recipient_count,
      'excluded', b.excluded, 'created_at', b.created_at,
      'status_counts', (
        select jsonb_build_object(
          'pending', count(*) filter (where n.status = 'pending'),
          'sent', count(*) filter (where n.status = 'sent'),
          'failed', count(*) filter (where n.status = 'failed'),
          'skipped', count(*) filter (where n.status = 'skipped')
        )
        from public.notifications n
        where n.type = 'bulk_message' and n.target_id = b.id::text
      )
    ) order by b.created_at desc
  ), '[]'::jsonb)
  into v_out
  from (
    select * from public.bulk_messages x
    where x.counselor_id = auth.uid()
    order by x.created_at desc
    limit greatest(least(coalesce(p_limit, 20), 100), 1)
  ) b;
  return v_out;
end;
$$;

-- ═════════════ 함수 실행 권한 ═════════════

revoke all on function
  public.reveal_graduate_contact(uuid),
  public.record_crisis_contact(uuid, text, text),
  public.create_counseling_record(uuid, text, text),
  public.ai_summary_quota(),
  public.record_ai_call(text, int, int),
  public.bulk_message_targets(uuid, jsonb),
  public.bulk_message_excluded(uuid, jsonb),
  public.preview_bulk_message(jsonb),
  public.send_bulk_message(jsonb, jsonb, uuid),
  public.my_bulk_messages(int)
from public, anon, authenticated;

grant execute on function
  public.reveal_graduate_contact(uuid),
  public.record_crisis_contact(uuid, text, text),
  public.create_counseling_record(uuid, text, text),
  public.ai_summary_quota(),
  public.record_ai_call(text, int, int),
  public.preview_bulk_message(jsonb),
  public.send_bulk_message(jsonb, jsonb, uuid),
  public.my_bulk_messages(int)
to authenticated;
