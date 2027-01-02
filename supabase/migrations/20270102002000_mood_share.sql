-- 마음 상태 공유 동의(graduates.consent_optional.mood_share)를 실제로 적용한다.
-- 지금까지는 저장만 하고 보지 않아, 공유를 꺼도 담당 상담사가 답을 읽을 수 있었다.
--
-- 1. checkins.mood를 로그인 사용자가 표에서 바로 읽지 못하게 한다. RLS는 행만 가르고 칸은 가르지 못하므로 칸 권한을 쓴다.
--    checkins에 칸을 더하면 아래 grant에도 더해야 화면이 읽을 수 있다.
-- 2. 읽는 길은 함수 둘뿐이다: my_checkin_moods(본인), counselor_checkin_notes(담당 상담사, 동의했을 때만 답이 보임, 감사 로그).
-- 3. 공유를 끈 사람의 마음 상태는 위험도 점수와 이유에서 뺀다.
--
-- 그대로 두는 것: 마음 상태가 settings crisis.mood_max(1) 이하이면 공유와 상관없이 위기 신호를 보낸다(설계서 위기 대응 프로토콜).
-- 동의 화면과 설정 화면 문구에 그렇게 적는다.

-- 동의 안 함·기록 없음은 공유하지 않는 것으로 본다
create function public.is_mood_shared(p_consent jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_consent -> 'mood_share' = 'true'::jsonb, false)
$$;

revoke select on public.checkins from authenticated;
grant select (
  id, graduate_id, status, desired_jobs, desired_region, desired_employment_type, stage, needs, memo, created_at
) on public.checkins to authenticated;

-- 본인의 마음 상태 답 (권한 매트릭스 "졸업생 본인: 읽기")
create function public.my_checkin_moods()
returns table (checkin_id uuid, created_at timestamptz, mood smallint)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.created_at, c.mood
  from public.checkins c
  where c.graduate_id = auth.uid()
  order by c.created_at desc
$$;

-- 담당 상담사가 마음 상태·메모를 본다. 최근 10건, 부를 때마다 감사 로그(sensitive_viewed).
-- 반환: {"mood_shared": bool, "rows": [{id, created_at, mood(공유하지 않으면 null), memo}]}
-- 오류: not_authenticated, forbidden
create function public.counselor_checkin_notes(p_graduate_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_shared boolean;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if p_graduate_id is null or not public.is_assigned_counselor(p_graduate_id) then
    raise exception 'forbidden';
  end if;
  select public.is_mood_shared(g.consent_optional) into v_shared
  from public.graduates g where g.user_id = p_graduate_id;
  perform public.log_audit('sensitive_viewed', p_graduate_id::text,
    jsonb_build_object('fields', case when v_shared then '["mood", "memo"]'::jsonb else '["memo"]'::jsonb end));
  return jsonb_build_object(
    'mood_shared', v_shared,
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'created_at', c.created_at, 'mood', case when v_shared then c.mood end, 'memo', c.memo
             ) order by c.created_at desc)
      from (
        select k.id, k.created_at, k.mood, k.memo from public.checkins k
        where k.graduate_id = p_graduate_id order by k.created_at desc limit 10
      ) c
    ), '[]'::jsonb)
  );
end;
$$;

-- 위험도 본문: 20261215003000의 compute_risk(20261217005000에서 이름을 바꿈)와 같고, 3번 항목에 동의 확인만 더했다
create or replace function public.compute_risk_base(p_graduate_id uuid, p_now timestamptz default now())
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

  -- 3. 마음 상태 2 이하. 마음 상태 공유에 동의했을 때만 (이유 태그로 답이 드러나지 않게)
  if has_c and public.is_mood_shared(g.consent_optional) and c.mood is not null and c.mood <= coalesce((cond ->> 'mood_low_max')::int, 2) then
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

-- 동의 저장: 20261214000400과 같고, 마음 상태 공유가 바뀌면 위험도를 다시 계산한다
create or replace function public.save_consent(p_optional jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  v_row public.graduates%rowtype;
  v_old jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_optional is null or jsonb_typeof(p_optional) <> 'object' then
    raise exception 'invalid_input';
  end if;
  for v_key in select jsonb_object_keys(p_optional) loop
    if v_key not in ('notifications', 'counselor_contact', 'mood_share', 'dept_share')
       or jsonb_typeof(p_optional -> v_key) <> 'boolean' then
      raise exception 'invalid_input';
    end if;
  end loop;

  select g.consent_optional into v_old from public.graduates g where g.user_id = v_uid for update;
  update public.graduates
  set consent_at = coalesce(consent_at, now()),
      consent_optional = p_optional
  where user_id = v_uid
  returning * into v_row;
  if not found then
    raise exception 'not_registered';
  end if;
  -- 마음 상태 공유를 바꾸면 위험도도 바로 바꾼다 (아직 계산된 적 없으면 첫 체크인 때 계산된다)
  if public.is_mood_shared(v_old) is distinct from public.is_mood_shared(v_row.consent_optional)
     and exists (select 1 from public.risk_scores s where s.graduate_id = v_uid) then
    perform public.try_recompute_risk(v_uid);
  end if;
  return jsonb_build_object('consent_at', v_row.consent_at, 'consent_optional', v_row.consent_optional);
end;
$$;

revoke all on function
  public.is_mood_shared(jsonb),
  public.my_checkin_moods(),
  public.counselor_checkin_notes(uuid)
from public, anon, authenticated;
grant execute on function public.my_checkin_moods(), public.counselor_checkin_notes(uuid) to authenticated;
