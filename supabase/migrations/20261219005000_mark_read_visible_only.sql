-- "모두 읽음"은 지금 알림함에 보이는 알림만 읽음으로 바꾼다.
-- 전에는 아직 예약 시각이 되지 않은 알림(내일 상담 리마인드 등)까지 읽음이 되어, 시각이 되어도 안 읽은 수에 잡히지 않았다.
-- 20261219001000의 함수에서 update 조건만 바꾼다.

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_updated int;
  v_unread int;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_ids is not null and coalesce(array_length(p_ids, 1), 0) > 500 then
    raise exception 'invalid_input';
  end if;

  update public.notifications n
  set read_at = now()
  where n.user_id = v_uid
    and n.read_at is null
    and (p_ids is null or n.id = any (p_ids))
    and public.notification_in_inbox(n.status, n.status_reason)
    and n.scheduled_at <= now();
  get diagnostics v_updated = row_count;

  select count(*)::int into v_unread
  from public.notifications n
  where n.user_id = v_uid
    and n.read_at is null
    and public.notification_in_inbox(n.status, n.status_reason)
    and n.scheduled_at <= now();

  return jsonb_build_object('updated', v_updated, 'unread', v_unread);
end;
$$;

revoke all on function public.mark_notifications_read(uuid[]) from public, anon, authenticated;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
