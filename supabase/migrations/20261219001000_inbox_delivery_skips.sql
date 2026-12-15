-- 메일을 보낼 수단이 없어 건너뛴 알림도 알림함에는 남긴다.
--
-- notifications.status = 'skipped'에는 두 가지가 섞여 있다.
--   (1) 본인이 원하지 않거나 더는 필요 없는 알림: pref_off, contact_stopped, closed, no_consent, expired, inactive, 취소(이유 없음)
--   (2) 보내려 했지만 메일 수단이 없던 알림: no_api_key, no_test_recipient, no_email, channel_unavailable, no_template
-- 알림함은 둘 다 숨겨서, 메일 키가 없으면 대기 승격 알림까지 사라졌다. (2)는 알림함에 보이게 한다.
-- 이유 목록은 lib/support/inbox.ts의 DELIVERY_SKIP_REASONS와 같아야 한다 (tests/db/graduate-support.test.ts가 확인).

create function public.notification_in_inbox(p_status text, p_status_reason text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_status <> 'skipped'
      or coalesce(p_status_reason in (
           'no_api_key', 'no_test_recipient', 'no_email', 'channel_unavailable', 'no_template'
         ), false)
$$;

revoke all on function public.notification_in_inbox(text, text) from public, anon, authenticated;

-- 20261216003000의 함수에서 안 읽은 수 조건만 바꾼다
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
    and (p_ids is null or n.id = any (p_ids));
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
