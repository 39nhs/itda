-- 공휴일·학교 휴무일 (계획서 "결정이 필요한 사항": 영업일 계산에 쓸 휴무일 목록).
-- 지금까지는 월~금을 모두 영업일로 세어, 연휴에도 위기 연락 기한과 첨삭 회신 목표일이 그대로 흘렀다.
-- 목록은 settings calendar.holidays에 두고 관리자가 시스템 메뉴의 규칙 설정값에서 고친다. 날짜를 지어내지 않으려고 비워 둔다.
--
-- 쓰는 곳
--   crisis_due                위기 연락 기한 (휴무일은 영업시간 밖, 다음 영업일 오전으로)
--   generate_counselor_slots  반복 일정으로 여는 상담 시간 (휴무일은 열지 않음. 이미 연 시간은 그대로 둔다)
--   holiday_dates             화면의 첨삭 회신 목표일 (lib/documents addBusinessDays)
-- 쓰지 않는 곳
--   crisis_followup_check     기한이 지난 위기 연락은 휴무일에도 관리자에게 알린다 (늦게 알리는 것보다 낫다)

insert into public.settings (key, value, description) values
  ('calendar.holidays', '[]'::jsonb,
   '공휴일·학교 휴무일. 위기 연락 기한, 첨삭 회신 목표일, 상담 시간 열기에서 영업일이 아닌 날로 본다. 해마다 채운다')
on conflict (key) do nothing;

-- 그 한국 날짜가 휴무일인가. 목록에 모양이 다른 값이 있어도 오류 없이 건너뛴다.
create function public.is_holiday(p_date date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(public.get_setting('calendar.holidays')) = 'array'
           then public.get_setting('calendar.holidays') else '[]'::jsonb end
    ) h
    where h ->> 'date' = to_char(p_date, 'YYYY-MM-DD')
  )
$$;
revoke all on function public.is_holiday(date) from public, anon, authenticated;

-- 화면용: 휴무일 날짜 목록 ["2027-01-01", ...]. 졸업생은 settings를 읽지 못해 함수로 준다. 개인정보가 아니다.
create function public.holiday_dates()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(h ->> 'date' order by h ->> 'date'), '[]'::jsonb)
  from jsonb_array_elements(
    case when jsonb_typeof(public.get_setting('calendar.holidays')) = 'array'
         then public.get_setting('calendar.holidays') else '[]'::jsonb end
  ) h
  where h ->> 'date' is not null
$$;
revoke all on function public.holiday_dates() from public, anon;
grant execute on function public.holiday_dates() to authenticated;

-- 위기 연락 기한: 20261215003000과 같고 휴무일만 더 본다. 긴 연휴를 넘기도록 최대 31일까지 찾는다.
create or replace function public.crisis_due(p_now timestamptz)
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
  v_open boolean;
  i int := 0;
begin
  v_open := extract(isodow from v_day)::int = any (v_days) and not public.is_holiday(v_day);
  if v_open and v_local::time >= v_start and v_local::time < v_end then
    return jsonb_build_object('after_hours', false, 'due_at', (v_day + v_end) at time zone v_tz);
  end if;
  -- 오늘 영업 시작 전이면 오늘, 아니면 다음 영업일
  if not (v_open and v_local::time < v_start) then
    v_day := v_day + 1;
    while not (extract(isodow from v_day)::int = any (v_days) and not public.is_holiday(v_day)) and i < 31 loop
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

-- 반복 일정 슬롯: 20261215004000과 같고 휴무일을 건너뛴다.
create or replace function public.generate_counselor_slots(p_counselor_id uuid, p_rule jsonb)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_minutes int := public.staff_setting_int('counseling.slot_minutes', 30);
  v_step interval;
  v_until timestamptz := now() + make_interval(days => 7 * public.staff_setting_int('counseling.open_weeks', 2));
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_count int;
begin
  if v_minutes <= 0 then
    raise exception 'invalid_input' using detail = 'counseling.slot_minutes';
  end if;
  v_step := make_interval(mins => v_minutes);
  if (p_rule ->> 'until') is not null then
    v_until := least(v_until, ((p_rule ->> 'until')::date + 1)::timestamp at time zone 'Asia/Seoul');
  end if;

  with candidates as (
    select (s at time zone 'Asia/Seoul') as starts_at
    from generate_series(v_today::timestamp, (v_until at time zone 'Asia/Seoul')::date::timestamp, interval '1 day') d
    cross join lateral generate_series(
      d + (p_rule ->> 'start')::time,
      d + (p_rule ->> 'end')::time - v_step,
      v_step
    ) s
    where extract(isodow from d)::int in (select jsonb_array_elements_text(p_rule -> 'weekdays')::int)
      and not public.is_holiday(d::date)
  ),
  ins as (
    insert into public.counselor_slots (counselor_id, starts_at, ends_at, channel)
    select p_counselor_id, c.starts_at, c.starts_at + v_step, p_rule ->> 'channel'
    from candidates c
    where c.starts_at > now()
      and c.starts_at <= v_until
      and not exists (
        select 1 from public.counselor_slots x
        where x.counselor_id = p_counselor_id
          and x.starts_at < c.starts_at + v_step
          and x.ends_at > c.starts_at
      )
    on conflict (counselor_id, starts_at) do nothing
    returning 1
  )
  select count(*) into v_count from ins;
  return v_count;
end;
$$;
