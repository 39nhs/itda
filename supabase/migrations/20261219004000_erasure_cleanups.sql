-- 탈퇴·파기 뒤 DB 밖에 남는 것(로그인 계정, 올린 파일)을 끝까지 정리한다.
--
-- 전에는 서버 액션이 그 자리에서 한 번만 지웠다. 그래서
--   - 저장소 목록을 읽다가 실패하면 파일이 남은 채 탈퇴가 끝났고,
--   - 보존 기간 파기(purge_expired_data)는 파일을 지우지 않았고,
--   - 중간에 실패한 사람은 계정이 비활성이라 다시 시도할 수 없었다.
-- 이제 파기 함수가 할 일을 erasure_cleanups에 남기고, 예약 작업 finish_erasures가 성공할 때까지 다시 한다.
--
-- 올린 파일(proofs 버킷 <uid>/)은 바로 지우지 않고 retention.file_months개월 보관한 뒤 지운다 (운영 정책: 3~6개월).
-- 보관하는 동안 DB에는 파일 경로가 없고 로그인도 막혀 화면에서는 누구도 열 수 없다. service role만 접근한다.

insert into public.settings (key, value, description) values
  ('retention.file_months', '6'::jsonb,
   '탈퇴·파기 뒤 올린 파일(이력서 PDF, 취업·이의 증빙)을 보관하는 개월 수. 3~6만 쓰인다 (6은 임의 값). 끝나면 자동으로 지운다')
on conflict (key) do nothing;

-- 정책 범위(3~6개월) 밖의 값은 가까운 끝값으로 본다
create function public.retention_file_months()
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select least(greatest(public.staff_setting_int('retention.file_months', 6), 3), 6)
$$;

-- 파기한 사람마다 한 줄. 사람을 알아볼 값은 없고 계정 id만 있다. 외래 키는 두지 않는다(계정이 지워져도 파일은 정리해야 한다).
create table public.erasure_cleanups (
  user_id uuid primary key,
  erased_at timestamptz not null default now(),
  files_delete_after timestamptz not null, -- 이 시각이 지나면 파일을 지운다
  auth_deleted_at timestamptz,
  files_deleted_at timestamptz,
  attempts int not null default 0,
  last_error text,
  updated_at timestamptz not null default now()
);
create index erasure_cleanups_open_idx on public.erasure_cleanups (files_delete_after)
  where auth_deleted_at is null or files_deleted_at is null;
alter table public.erasure_cleanups enable row level security;
revoke all on public.erasure_cleanups from public, anon, authenticated;

create or replace function public.anonymize_graduate_extensions(p_ids uuid[], p_student_nos text[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r record;
  v_next uuid;
begin
  -- 서류·모의면접 (X6). 올린 파일은 서버 액션이 proofs 버킷의 본인 폴더째 지운다.
  -- 첨삭 신청은 건수 통계를 위해 줄만 남기고, 기다리던 신청은 취소한다.
  update public.review_requests q
     set snapshot = '{}'::jsonb, note = null, reply = null, updated_at = now(),
         status = case when q.status in ('pending', 'assigned') then 'cancelled' else q.status end,
         cancelled_at = case when q.status in ('pending', 'assigned') then now() else q.cancelled_at end
   where q.graduate_id = any (p_ids);
  delete from public.application_resumes a where a.graduate_id = any (p_ids);
  delete from public.resumes x where x.graduate_id = any (p_ids);
  delete from public.essays x where x.graduate_id = any (p_ids);
  delete from public.mock_interviews x where x.graduate_id = any (p_ids);

  -- 스터디·목표·응원 (X7). 개설자였으면 먼저 들어온 멤버가 이어받고, 아무도 없으면 해산한다 (leave_study_group과 같은 규칙)
  for r in
    select sg.id, sg.owner_id, sg.status
      from public.study_groups sg
     where sg.owner_id = any (p_ids)
        or exists (select 1 from public.study_members m where m.group_id = sg.id and m.graduate_id = any (p_ids))
     order by sg.id
     for update
  loop
    delete from public.study_attendance a where a.group_id = r.id and a.graduate_id = any (p_ids);
    delete from public.study_members m where m.group_id = r.id and m.graduate_id = any (p_ids);
    if r.owner_id = any (p_ids) then
      select m.graduate_id into v_next
        from public.study_members m
       where m.group_id = r.id and m.status = 'active'
       order by m.joined_at, m.graduate_id
       limit 1;
      -- 메신저 주소는 개설자의 개인 방일 수 있어 늘 비운다. 이름·소개는 이어받을 사람이 없을 때만 비운다
      update public.study_groups
         set owner_id = v_next, updated_at = now(),
             name = case when v_next is null then '(파기됨)' else name end,
             description = case when v_next is null then null else description end,
             messenger_url = null
       where id = r.id;
      if v_next is not null then
        update public.study_members set role = 'owner', updated_at = now() where group_id = r.id and graduate_id = v_next;
      end if;
    end if;
    if r.status <> 'disbanded' and public.study_active_count(r.id) = 0 then
      update public.study_groups set status = 'disbanded', disbanded_at = now(), updated_at = now() where id = r.id;
      update public.study_members set status = 'declined', updated_at = now() where group_id = r.id and status = 'pending';
    end if;
  end loop;
  delete from public.weekly_goals w where w.graduate_id = any (p_ids);
  delete from public.cheer_messages c where c.graduate_id = any (p_ids);

  -- 멘토링 (X12). 열린 신청은 취소하고 상대에게 알린다. 줄은 상대의 이력이라 남기되 본인이 쓴 글을 지운다.
  for r in
    select q.id, q.topic, q.mentor_id, q.mentee_id
      from public.mentor_requests q
     where (q.mentor_id = any (p_ids) or q.mentee_id = any (p_ids)) and q.status in ('pending', 'accepted')
     order by q.id
     for update
  loop
    update public.mentor_requests set status = 'cancelled', closed_at = now() where id = r.id;
    update public.mentor_sessions set video_url = null where request_id = r.id;
    v_next := case when r.mentor_id = any (p_ids) then r.mentee_id else r.mentor_id end;
    if not (v_next = any (p_ids)) then
      perform public.enqueue_notification(v_next, 'mentor_request_cancelled', 'mentor_request:' || r.id::text,
        jsonb_build_object('request_id', r.id, 'topic', r.topic));
    end if;
  end loop;
  update public.mentor_requests q
     set questions = array['(파기됨)', '(파기됨)', '(파기됨)']
   where q.mentee_id = any (p_ids);
  update public.mentor_sessions s
     set mentee_comment = case when q.mentee_id = any (p_ids) then null else s.mentee_comment end,
         mentor_comment = case when q.mentor_id = any (p_ids) then null else s.mentor_comment end,
         video_url = null
    from public.mentor_requests q
   where q.id = s.request_id and (q.mentee_id = any (p_ids) or q.mentor_id = any (p_ids));
  update public.mentor_reports p set detail = null where p.reporter_id = any (p_ids);
  update public.mentors m
     set status = 'suspended', accepting = false, company_name = null, company_public = false, intro = null, review_note = null
   where m.user_id = any (p_ids);

  -- 협력 기업 (X11): 연락처 공개 동의를 거둔다
  update public.partner_consents c set withdrawn_at = now() where c.graduate_id = any (p_ids) and c.withdrawn_at is null;

  -- 설문 한 줄 의견, 위기 신호 발췌문, 사람이 쓴 사유
  update public.program_surveys s set comment = null, public_consent = false where s.graduate_id = any (p_ids);
  update public.crisis_signals c set excerpt = null, matched_keywords = '{}' where c.graduate_id = any (p_ids);
  update public.result_corrections c set reason = '(파기됨)' where c.graduate_id = any (p_ids);
  update public.penalties p set lift_reason = null where p.graduate_id = any (p_ids);
  update public.application_blocks b set lift_reason = null where b.user_id = any (p_ids);

  delete from public.invite_send_requests i where i.student_no = any (p_student_nos);

  -- 로그인 계정과 올린 파일은 DB 밖에 있어 예약 작업 finish_erasures가 끝까지 정리한다
  insert into public.erasure_cleanups (user_id, files_delete_after)
  select x, now() + pg_catalog.make_interval(months => public.retention_file_months())
    from unnest(p_ids) x
  on conflict (user_id) do nothing;
end;
$$;

-- 지금 할 일이 있는 사람. 계정은 바로, 파일은 보관 기간이 끝난 뒤. 덜 시도한 사람부터
create function public.erasure_cleanups_due(p_limit int default 50, p_now timestamptz default now())
returns table (user_id uuid, auth_due boolean, files_due boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.user_id, c.auth_deleted_at is null, c.files_deleted_at is null and c.files_delete_after <= p_now
    from public.erasure_cleanups c
   where c.auth_deleted_at is null
      or (c.files_deleted_at is null and c.files_delete_after <= p_now)
   order by c.attempts, c.erased_at, c.user_id
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- 한 사람의 결과를 적는다. 끝난 일은 처음 끝난 시각을 지킨다. 다시 불러도 결과가 같다
create function public.record_erasure_cleanup(
  p_user_id uuid, p_auth_done boolean, p_files_done boolean, p_error text default null
) returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.erasure_cleanups c
     set auth_deleted_at = case when p_auth_done then coalesce(c.auth_deleted_at, now()) else c.auth_deleted_at end,
         files_deleted_at = case when p_files_done then coalesce(c.files_deleted_at, now()) else c.files_deleted_at end,
         attempts = c.attempts + case when p_error is null then 0 else 1 end,
         last_error = left(p_error, 300),
         updated_at = now()
   where c.user_id = p_user_id
$$;

revoke all on function
  public.retention_file_months(),
  public.erasure_cleanups_due(int, timestamptz),
  public.record_erasure_cleanup(uuid, boolean, boolean, text)
from public, anon, authenticated;
grant execute on function
  public.erasure_cleanups_due(int, timestamptz),
  public.record_erasure_cleanup(uuid, boolean, boolean, text)
to service_role;

-- 이미 파기된 사람도 목록에 올린다
insert into public.erasure_cleanups (user_id, files_delete_after)
select g.user_id, now() + pg_catalog.make_interval(months => public.retention_file_months())
  from public.graduates g where g.student_no like 'purged:%'
on conflict (user_id) do nothing;

-- 예약 작업 등록 (20261218009000의 목록에 하나를 더한다). 일정은 20261219004100
insert into public.feature_flags (name, enabled) values ('job.finish_erasures', true) on conflict (name) do nothing;

create or replace function public.job_kind(p_job_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_job_name in ('expire_confirmations', 'recompute_risk', 'purge_expired_data', 'update_lifecycle', 'crisis_followup_check',
                        'extend_counselor_slots', 'students_lifecycle', 'policies_review_check',
                        'purge_expired_invites',
                        'study_groups_dormancy', 'partner_result_overdue_check', 'partner_lock_inactive', 'mentoring_expire', 'review_deadline_check')
      then 'sql'
    when p_job_name in ('send_due_notifications', 'refresh_recommendations', 'send_checkin_reminders', 'weekly_digest',
                        'send_invites', 'monthly_report', 'collect_work24_postings', 'sync_academic_roster',
                        'finish_erasures')
      then 'server'
  end
$$;
