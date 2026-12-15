-- 탈퇴·보존 기간 파기·외부 요청 삭제가 확장 기능의 개인 정보까지 지우게 한다.
--
-- anonymize_graduates(20261216006000)는 확장(X6 서류·모의면접, X7 스터디·목표, X11 협력 기업, X12 멘토링,
-- X15 체류 자격)보다 먼저 만들어져서, 탈퇴해도 이력서·자기소개서·모의면접 답변·멘토링 질문·위기 신호 발췌문이 남았다.
-- 원칙: 본인이 쓴 글과 파일 경로, 사람을 알아볼 수 있는 값은 지운다. 정해진 선택지·숫자·날짜는 통계용으로 남긴다.
-- 졸업생과 연결된 표를 새로 만들면 tests/db/anonymize-coverage.test.ts의 분류에 더해야 한다.

create function public.anonymize_graduate_extensions(p_ids uuid[], p_student_nos text[])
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
     where exists (select 1 from public.study_members m where m.group_id = sg.id and m.graduate_id = any (p_ids))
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
      -- 이름·소개·메신저 주소는 개설자가 쓴 글이라 이어받을 사람이 없으면 비운다
      update public.study_groups
         set owner_id = v_next, updated_at = now(),
             name = case when v_next is null then '(파기됨)' else name end,
             description = case when v_next is null then null else description end,
             messenger_url = case when v_next is null then null else messenger_url end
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
         mentor_comment = case when q.mentor_id = any (p_ids) then null else s.mentor_comment end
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
end;
$$;

revoke all on function public.anonymize_graduate_extensions(uuid[], text[]) from public, anon, authenticated;

-- 20261216006000의 함수에 확장 파기와 체류 자격·면접 평가·취업 반려 사유를 더한다
create or replace function public.anonymize_graduates(p_ids uuid[])
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := coalesce(p_ids, '{}');
  v_student_nos text[];
  v_auth_error text;
begin
  if cardinality(v_ids) = 0 then
    return null;
  end if;

  select coalesce(array_agg(g.student_no), '{}') into v_student_nos
    from public.graduates g
   where g.user_id = any (v_ids) and g.student_no not like 'purged:%';

  update public.graduates g
     set student_no = 'purged:' || replace(g.user_id::text, '-', ''),
         phone = null,
         consent_optional = '{}'::jsonb,
         contact_prefs = '{}'::jsonb,
         residence_status = null,
         status = 'closed'
   where g.user_id = any (v_ids);

  update public.users u set email = null, name = null, is_active = false where u.id = any (v_ids);
  delete from public.graduate_roster r where r.student_no = any (v_student_nos);
  update public.checkins c set memo = null where c.graduate_id = any (v_ids) and c.memo is not null;
  delete from public.checkin_drafts d where d.graduate_id = any (v_ids);
  update public.counseling_sessions s
     set note = null, ai_summary = null, question = null, next_action = null, interview_eval = null
   where s.graduate_id = any (v_ids);
  update public.employments e set proof_file_url = null, end_reason = null, reject_reason = null where e.graduate_id = any (v_ids);
  update public.appeals a set reason = '(파기됨)', file_url = null, answer_reason = null where a.graduate_id = any (v_ids);
  update public.recommendations r set reason = null where r.graduate_id = any (v_ids);
  delete from public.recommendation_reason_cache c where c.graduate_id = any (v_ids);
  perform public.anonymize_graduate_extensions(v_ids, v_student_nos);
  delete from public.notifications n where n.user_id = any (v_ids);
  delete from public.notification_prefs p where p.user_id = any (v_ids);
  update public.ai_calls a set user_id = null where a.user_id = any (v_ids);
  delete from public.rate_limit_counters c where c.user_id = any (v_ids);

  -- 로그인 계정의 식별 정보. auth 스키마 권한이 없는 환경이면 public 쪽 파기는 그대로 두고 오류 문구를 돌려준다.
  begin
    update auth.users au set email = null, raw_user_meta_data = '{}'::jsonb where au.id = any (v_ids);
    if pg_catalog.to_regclass('auth.identities') is not null then
      execute 'update auth.identities set identity_data = ''{}''::jsonb where user_id = any ($1)' using v_ids;
    end if;
  exception when others then
    v_auth_error := sqlerrm;
  end;
  return v_auth_error;
end;
$$;

revoke all on function public.anonymize_graduates(uuid[]) from public, anon, authenticated;

-- 이미 탈퇴·파기된 사람에게 남아 있는 확장 자료도 지운다
select public.anonymize_graduate_extensions(
  coalesce((select array_agg(g.user_id) from public.graduates g where g.student_no like 'purged:%'), '{}'), '{}');
