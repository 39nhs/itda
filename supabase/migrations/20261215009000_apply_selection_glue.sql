-- 신청 엔진(E8)과 선발(E12)을 따로 만들면서 생긴 틈을 메운다.

-- 1) 신청 제한의 until이 비면(다음 선발형 회차가 아직 없음) 영구 제한이 되던 문제.
--    선발 쪽과 같은 대체 기간(settings penalty.fallback_days, 기본 90일)을 넣는다.
create or replace function public.penalties_fill_until()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.until is null then
    new.until := now() + make_interval(days => coalesce((public.get_setting('penalty.fallback_days'))::int, 90));
  end if;
  return new;
end;
$$;

revoke all on function public.penalties_fill_until() from public, anon, authenticated;

create trigger penalties_fill_until
before insert on public.penalties
for each row execute function public.penalties_fill_until();

-- 2) publish_results로 선발된 사람에게도 확정 마감 임박 알림(12·2시간 전)을 예약한다.
--    대기 승격 쪽은 신청 엔진이 이미 예약하므로 submitted → selected 전환만 다룬다.
create or replace function public.applications_schedule_confirm_on_publish()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text;
begin
  if new.status = 'selected' and old.status = 'submitted' and new.confirm_due_at is not null then
    select title into v_title from public.programs where id = new.program_id;
    perform public.schedule_confirm_reminders(new, v_title, 'publish');
  end if;
  return new;
end;
$$;

revoke all on function public.applications_schedule_confirm_on_publish() from public, anon, authenticated;

create trigger applications_schedule_confirm_on_publish
after update of status on public.applications
for each row execute function public.applications_schedule_confirm_on_publish();
