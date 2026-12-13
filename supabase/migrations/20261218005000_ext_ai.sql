-- 확장 X13 (AI 확장): 상담 전 브리핑, 프로그램 자동 태깅, 면접 예상 질문, 자주 묻는 질문 도우미
-- 설계서 "AI 사용 설계 > 용도"의 확장 행과 "비용·호출 제한"(사용자당 하루 호출 한도를 settings에 둔다).
--
-- 새 함수 (모두 security definer, search_path 고정, anon에는 열지 않는다)
--   ai_ext_quota(purpose)                       오늘(KST) 남은 횟수와 기능 스위치 상태 (화면 표시용)
--   ai_ext_reserve(purpose)                     한도를 확인하고 ai_calls에 한 줄을 먼저 잡는다 (동시 요청도 한도를 넘지 않게)
--   ai_ext_finish(call_id, sent, tokens_in, tokens_out)
--                                               호출이 끝나면 토큰 수를 적는다. 실제로 보내지 않았으면(키 없음·개인정보 검사
--                                               실패) 잡아 둔 줄을 지워 한도에서 빼 준다. 다시 불러도 결과가 같다.
--
-- 용도(purpose)와 기능 스위치·역할·한도 (한도 숫자는 설계서에 없어 임의 값)
--   counsel_briefing     ai_counsel_briefing     상담사              ai.counsel_briefing_daily_limit     20 (임의 값)
--   program_tagging      ai_program_tagging      관리자              ai.program_tagging_daily_limit      20 (임의 값)
--   interview_questions  ai_interview_questions  졸업생              ai.interview_questions_daily_limit   3 (임의 값)
--   faq_assistant        ai_faq_assistant        로그인한 사용자     ai.faq_assistant_daily_limit        10 (임의 값)
-- 공용 한도 ai.daily_call_limit(사용자당 전체 AI 호출)도 함께 지킨다. 기능 스위치는 모두 기본 꺼짐.
-- 보낸 본문과 응답은 저장하지 않는다. ai_calls에는 시각·용도·토큰 수만 남는다.
--
-- 오류 코드: not_authenticated, forbidden, invalid_input, feature_disabled, daily_limit

-- ═════════════════════════════ 0. 기능 스위치·설정값 ═════════════════════════════

insert into public.feature_flags (name, enabled) values
  ('ai_counsel_briefing', false),
  ('ai_program_tagging', false),
  ('ai_interview_questions', false),
  ('ai_faq_assistant', false)
on conflict (name) do nothing;

insert into public.settings (key, value, description) values
  ('ai.counsel_briefing_daily_limit', '20'::jsonb,
   '상담 전 브리핑: 상담사 1명의 하루 AI 호출 한도 (임의 값)'),
  ('ai.program_tagging_daily_limit', '20'::jsonb,
   '프로그램 자동 태깅: 관리자 1명의 하루 AI 호출 한도 (임의 값)'),
  ('ai.interview_questions_daily_limit', '3'::jsonb,
   '면접 예상 질문: 졸업생 1명의 하루 AI 호출 한도 (임의 값)'),
  ('ai.faq_assistant_daily_limit', '10'::jsonb,
   '자주 묻는 질문 도우미: 사용자 1명의 하루 AI 호출 한도 (임의 값)')
on conflict (key) do nothing;

-- ═════════════════════════════ 1. 내부 도우미 ═════════════════════════════

-- 용도별 기능 스위치 이름. 모르는 용도면 null
create function public.ai_ext_flag_name(p_purpose text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_purpose
    when 'counsel_briefing' then 'ai_counsel_briefing'
    when 'program_tagging' then 'ai_program_tagging'
    when 'interview_questions' then 'ai_interview_questions'
    when 'faq_assistant' then 'ai_faq_assistant'
  end
$$;

-- 현재 사용자가 이 용도를 쓸 수 있는 역할인가
create function public.ai_ext_role_ok(p_purpose text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_purpose
    when 'counsel_briefing' then public.is_counselor()
    when 'program_tagging' then public.is_admin()
    when 'interview_questions' then coalesce(public.current_user_role() = 'graduate', false)
    when 'faq_assistant' then public.current_user_role() is not null
    else false
  end
$$;

-- 오늘(KST) 사용 현황. 역할·로그인 확인은 부르는 쪽이 한다
create function public.ai_ext_usage(p_uid uuid, p_purpose text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := ((now() at time zone 'Asia/Seoul')::date)::timestamp at time zone 'Asia/Seoul';
  v_feature_limit int := public.staff_setting_int('ai.' || p_purpose || '_daily_limit', 0);
  v_total_limit int := public.staff_setting_int('ai.daily_call_limit', 30);
  v_used int;
  v_total int;
begin
  select count(*) filter (where a.purpose = p_purpose)::int, count(*)::int
    into v_used, v_total
  from public.ai_calls a
  where a.user_id = p_uid and a.created_at >= v_start and a.created_at < v_start + interval '1 day';
  return jsonb_build_object(
    'enabled', public.feature_enabled(public.ai_ext_flag_name(p_purpose)),
    'used_today', v_used,
    'limit', greatest(v_feature_limit, 0),
    'remaining', greatest(least(v_feature_limit - v_used, v_total_limit - v_total), 0)
  );
end;
$$;

-- ═════════════════════════════ 2. 클라이언트가 부르는 RPC ═════════════════════════════

-- 반환: {"enabled", "used_today", "limit", "remaining"}
create function public.ai_ext_quota(p_purpose text)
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
  if public.ai_ext_flag_name(p_purpose) is null then
    raise exception 'invalid_input';
  end if;
  if not public.ai_ext_role_ok(p_purpose) then
    raise exception 'forbidden';
  end if;
  return public.ai_ext_usage(auth.uid(), p_purpose);
end;
$$;

-- 호출 한 번을 잡는다. 같은 사용자의 요청은 잠금으로 줄을 세워 한도를 넘지 않게 한다.
-- 반환: {"call_id", "remaining"}  (remaining: 이번 호출을 뺀 뒤 남은 횟수)
create function public.ai_ext_reserve(p_purpose text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_usage jsonb;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if public.ai_ext_flag_name(p_purpose) is null then
    raise exception 'invalid_input';
  end if;
  if not public.ai_ext_role_ok(p_purpose) then
    raise exception 'forbidden';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('itda.ai_ext:' || v_uid::text, 0));
  v_usage := public.ai_ext_usage(v_uid, p_purpose);
  if not (v_usage ->> 'enabled')::boolean then
    raise exception 'feature_disabled';
  end if;
  if (v_usage ->> 'remaining')::int <= 0 then
    raise exception 'daily_limit';
  end if;
  insert into public.ai_calls (user_id, purpose, tokens_in, tokens_out)
  values (v_uid, p_purpose, 0, 0)
  returning id into v_id;
  return jsonb_build_object('call_id', v_id, 'remaining', (v_usage ->> 'remaining')::int - 1);
end;
$$;

-- 잡아 둔 호출을 마무리한다. 본인 줄만, 잡은 지 1시간 안(임의 값)만 고칠 수 있다.
-- p_sent = false: Claude로 보내지 않았다(키 없음, 개인정보 검사 실패 등) → 줄을 지워 한도에서 뺀다.
-- p_sent = true: 토큰 수를 적는다. 이미 적힌 줄은 그대로 둔다(다시 불러도 결과가 같다).
-- 반환: {"call_id", "finished"}  (finished = false: 해당 줄 없음)
create function public.ai_ext_finish(p_call_id uuid, p_sent boolean, p_tokens_in int, p_tokens_out int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.ai_calls%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_call_id is null or p_sent is null
     or coalesce(p_tokens_in, -1) < 0 or coalesce(p_tokens_out, -1) < 0 then
    raise exception 'invalid_input';
  end if;
  select * into v_row from public.ai_calls a
  where a.id = p_call_id and a.user_id = v_uid
    and public.ai_ext_flag_name(a.purpose) is not null
    and a.created_at > now() - interval '1 hour'
  for update;
  if not found then
    return jsonb_build_object('call_id', p_call_id, 'finished', false);
  end if;
  if v_row.tokens_in = 0 and v_row.tokens_out = 0 then
    if p_sent then
      update public.ai_calls set tokens_in = p_tokens_in, tokens_out = p_tokens_out where id = v_row.id;
    else
      delete from public.ai_calls where id = v_row.id;
    end if;
  end if;
  return jsonb_build_object('call_id', p_call_id, 'finished', true);
end;
$$;

-- ═════════════════════════════ 3. 실행 권한 (anon에는 열지 않는다) ═════════════════════════════

revoke all on function
  public.ai_ext_flag_name(text),
  public.ai_ext_role_ok(text),
  public.ai_ext_usage(uuid, text),
  public.ai_ext_quota(text),
  public.ai_ext_reserve(text),
  public.ai_ext_finish(uuid, boolean, int, int)
from public, anon, authenticated;

-- 클라이언트(로그인한 사용자 세션의 서버 액션)가 부르는 RPC. 안에서 로그인·역할을 다시 확인한다
grant execute on function
  public.ai_ext_quota(text),
  public.ai_ext_reserve(text),
  public.ai_ext_finish(uuid, boolean, int, int)
to authenticated;
