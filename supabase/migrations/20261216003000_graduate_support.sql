-- 졸업생 지원 화면(상담 예약·취업 소식·알림함·설정·도움말)이 쓰는 DB 부분
--
-- - update_notification_prefs(prefs): 알림 종류별 수신 설정과 연락 중단('all') (설계서 API 표, E17 몫이지만 main에 없어 여기서 만든다)
-- - mark_notifications_read(ids): 앱 안 알림함 읽음 처리 (설계서 API 표. notifications는 본인 읽기만 열려 있어 RPC로 한다)
-- - Storage 버킷 proofs: 취업 증빙(·불참 이의 증빙) 비공개 저장. 경로 첫 폴더가 본인 uid인 파일만 올리고 읽는다
--
-- 규칙
-- - 오류는 raise exception의 메시지에 코드만 넣는다: not_authenticated, forbidden, not_registered, invalid_input
-- - security definer + search_path '' 이고, 함수 안에서 본인을 다시 확인한다.

-- ═════════════ 규칙 설정값 ═════════════

-- 졸업생이 설정 화면에서 끌 수 있는 알림 type (notification_prefs.type = notifications.type, E17 claim_due_notifications가 읽는 방식).
-- 신청·선발·상담 예약처럼 본인이 한 행동에 따른 알림은 항상 보내므로 목록에 없다 (설계서 알림 정책).
-- 화면의 묶음은 lib/support/prefs.ts. 둘이 같은지 tests/db/graduate-support.test.ts가 확인한다.
insert into public.settings (key, value, description) values
  ('notify.graduate_pref_types',
   '["checkin_reminder", "checkin_reminder_resend", "recommendation_digest", "program_completed", "interview_result_check", "apply_open_soon", "counseling_reminder_day_before", "counseling_reminder_hour_before"]'::jsonb,
   '졸업생이 설정에서 끌 수 있는 알림 type. 여기에 없는 type은 항상 보낸다 (본인 행동에 따른 알림). ''all''(연락 중단)은 따로 받는다') -- 임의 값
on conflict (key) do nothing;

-- ═════════════ update_notification_prefs ═════════════

-- update_notification_prefs(prefs): 졸업생 본인. {"<type>": true|false, ...}를 notification_prefs에 덮어쓴다(멱등).
-- - type은 settings notify.graduate_pref_types 목록 또는 'all'(연락 중단 전체 스위치)
-- - 'all'을 끄면 notification_prefs_refusal 트리거가 상태를 종결로 바꾼다 (refuse_contact와 같은 결과).
--   'all'을 다시 켜도 상태는 그대로 두고, 본인이 체크인하면 활동 중으로 돌아간다 (라이프사이클 "종결 → 활동 중")
-- 반환: {"prefs": {"<type>": enabled, ...}} (본인 행 전부)
create function public.update_notification_prefs(p_prefs jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_allowed text[] := array(
    select jsonb_array_elements_text(coalesce(public.get_setting('notify.graduate_pref_types'), '[]'::jsonb))
  ) || array['all'];
  v_key text;
  v_prefs jsonb;
begin
  v_uid := (public.require_graduate_self()).user_id;
  if p_prefs is null or jsonb_typeof(p_prefs) <> 'object' then
    raise exception 'invalid_input';
  end if;
  for v_key in select jsonb_object_keys(p_prefs) loop
    if not (v_key = any (v_allowed)) or jsonb_typeof(p_prefs -> v_key) <> 'boolean' then
      raise exception 'invalid_input' using detail = v_key;
    end if;
  end loop;

  insert into public.notification_prefs (user_id, type, enabled, channel)
  select v_uid, e.key, (e.value)::text::boolean, 'email'
  from jsonb_each(p_prefs) e
  on conflict (user_id, type) do update set enabled = excluded.enabled;

  select coalesce(jsonb_object_agg(p.type, p.enabled), '{}'::jsonb) into v_prefs
  from public.notification_prefs p
  where p.user_id = v_uid;
  return jsonb_build_object('prefs', v_prefs);
end;
$$;

-- ═════════════ mark_notifications_read ═════════════

-- mark_notifications_read(ids): 본인 알림의 read_at을 채운다. ids가 null이면 본인의 안 읽은 알림 전부.
-- 남의 알림 id는 조용히 무시한다. 이미 읽은 알림은 처음 읽은 시각을 유지한다(멱등). 한 번에 최대 500개.
-- 반환: {"updated": 이번에 읽음 처리한 수, "unread": 알림함에 보이는 안 읽은 수}
-- 알림함에 보이는 알림 = 예약 시각이 지났고(scheduled_at <= now()) 건너뜀(skipped)이 아닌 것 (lib/data/support.ts와 같음)
create function public.mark_notifications_read(p_ids uuid[] default null)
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
    and n.status <> 'skipped'
    and n.scheduled_at <= now();

  return jsonb_build_object('updated', v_updated, 'unread', v_unread);
end;
$$;

revoke all on function public.update_notification_prefs(jsonb) from public, anon, authenticated;
revoke all on function public.mark_notifications_read(uuid[]) from public, anon, authenticated;
grant execute on function public.update_notification_prefs(jsonb) to authenticated;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;

-- ═════════════ Storage: 증빙 파일 (비공개) ═════════════
-- 설계서 보안 기능 "파일 업로드": 취업 증빙·불참 이의 증빙(PDF·이미지) 10MB 이하, 비공개 저장소, 만료 링크로만 열람.
-- 경로: '<본인 uid>/employment/<파일>' (report_employment·submit_appeal이 첫 폴더가 본인 uid인지 확인한다).
-- 상담사 열람은 서버가 service role로 10분짜리 서명 링크를 만들어 준다 (E25, 이 파일에는 없음).
insert into storage.buckets (id, name, public) values ('proofs', 'proofs', false)
on conflict (id) do nothing;

-- 크기·형식 제한은 실제 Supabase의 storage.buckets 컬럼에만 있다 (테스트용 흉내 스키마에는 없음)
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit'
  ) then
    execute $q$
      update storage.buckets
      set file_size_limit = 10485760,
          allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
      where id = 'proofs'
    $q$;
  end if;
end;
$$;

create policy proofs_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'proofs' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy proofs_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'proofs' and (storage.foldername(name))[1] = (select auth.uid())::text);
