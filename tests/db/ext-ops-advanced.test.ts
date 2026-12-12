import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { createGraduate, createStaff } from "./fixtures";
import { call, type Json } from "./staff-fixtures";

/** X14 운영 고도화: 점검 모드, 시스템 상태, 메일 큐, 대기열, 데이터 정리, 변경 내역, 템플릿, 공지, 졸업생 화면 보기, 캘린더 */

let t: TestDb;
let admin: string;
let counselor: string;
let grad: string;
let grad2: string;

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "xo-admin@example.test", "admin", "가상 관리자");
  counselor = await createStaff(
    t,
    "xo-c@example.test",
    "counselor",
    "가상 상담사",
  );
  grad = await createGraduate(t, {
    email: "xo-g1@example.test",
    name: "가상 졸업생",
    studentNo: "XO000001",
    dept: "가상학과",
    counselorId: counselor,
  });
  grad2 = await createGraduate(t, {
    email: "xo-g2@example.test",
    name: "가상 졸업생 둘",
    studentNo: "XO000002",
    dept: "가상학과",
    counselorId: counselor,
  });
});
afterAll(() => t.close());

async function siteStatus(as: "anon" | string): Promise<Json> {
  const sql = `select public.site_status() as r`;
  const rows =
    as === "anon"
      ? await t.asAnon<{ r: Json }>(sql)
      : await t.asUser<{ r: Json }>(as, sql);
  return rows[0].r;
}

describe("점검 모드", () => {
  it("기본은 꺼짐, 로그인 전에도 읽는다", async () => {
    const s = await siteStatus("anon");
    expect(s.maintenance.scope).toBe("off");
    expect(s.queue.enabled).toBe(false);
  });

  it("관리자만 켠다. 켤 때는 안내 문구가 필요하다", async () => {
    await expect(
      call(t, counselor, "set_maintenance_mode('all', '점검 중')"),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, admin, "set_maintenance_mode('all', '  ')"),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, admin, "set_maintenance_mode('weird', 'x')"),
    ).rejects.toThrow(/invalid_input/);
    const v = await call(
      t,
      admin,
      "set_maintenance_mode('apply', '신청 점검 중이에요', now() + interval '1 hour')",
    );
    expect(v.scope).toBe("apply");
    // 두 번 보내도 같다
    await call(
      t,
      admin,
      "set_maintenance_mode('apply', '신청 점검 중이에요', $1::timestamptz)",
      [v.ends_at],
    );
    const s = await siteStatus(grad);
    expect(s.maintenance).toMatchObject({
      scope: "apply",
      message: "신청 점검 중이에요",
    });
    const logs = await t.sql(
      `select 1 from public.audit_logs where action = 'settings_update' and target_id = 'ops.maintenance'`,
    );
    expect(logs.length).toBeGreaterThan(0);
  });

  it("신청을 막은 동안 졸업생의 신청 저장은 paused, 끄면 다시 된다", async () => {
    const [{ id: programId }] = await t.sql<{ id: string }>(
      `insert into public.programs (type, title, org_name, selection_type, capacity, apply_opens_at, apply_closes_at, starts_at, ends_at)
       values ('training', '가상 교육', '가상 기관', 'first_come', 10, now() - interval '1 hour', now() + interval '1 day',
               now() + interval '10 days', now() + interval '11 days')
       returning id`,
    );
    await expect(
      t.asUser(grad, `select public.apply_to_program($1)`, [programId]),
    ).rejects.toThrow(/paused/);
    await call(t, admin, "set_maintenance_mode('off', '')");
    const [row] = await t.asUser<{ r: Json }>(
      grad,
      `select public.apply_to_program($1) as r`,
      [programId],
    );
    expect(row.r.status).toBeTruthy();
  });
});

describe("시스템 상태", () => {
  it("관리자만, 작업별 마지막 성공과 최근 오류 수", async () => {
    await t.sql(
      `insert into public.job_runs (job_name, started_at, finished_at, processed_count, error) values
        ('recompute_risk', now() - interval '2 hours', now() - interval '2 hours', 3, null),
        ('recompute_risk', now() - interval '1 hour', now() - interval '1 hour', 0, 'boom'),
        ('send_due_notifications', now() - interval '3 days', now() - interval '3 days', 1, 'old')`,
    );
    await t.sql(
      `insert into public.notifications (user_id, type, target_id, status, sent_at, scheduled_at)
       values ($1, 'st_sent', 'a', 'sent', now() - interval '5 minutes', now() - interval '5 minutes'),
              ($1, 'st_fail', 'b', 'failed', null, now() - interval '1 hour'),
              ($1, 'st_wait', 'c', 'pending', null, now() - interval '2 hours')`,
      [grad2],
    );
    await t.sql(
      `insert into public.ai_calls (user_id, purpose, tokens_in, tokens_out) values ($1, 'summary', 10, 5)`,
      [counselor],
    );
    await expect(call(t, counselor, "admin_system_status()")).rejects.toThrow(
      /forbidden/,
    );
    const s = await call(t, admin, "admin_system_status()");
    expect(s.db.ok).toBe(true);
    expect(s.mail.failed_recent).toBeGreaterThanOrEqual(1);
    expect(s.mail.overdue).toBeGreaterThanOrEqual(1);
    expect(s.mail.last_sent_at).toBeTruthy();
    expect(s.ai.calls_recent).toBeGreaterThanOrEqual(1);
    const risk = (s.jobs as Json[]).find(
      (j) => j.job_name === "recompute_risk",
    );
    expect(risk).toMatchObject({ errors_recent: 1, last_error: "boom" });
    expect(risk?.last_success_at).toBeTruthy();
    const send = (s.jobs as Json[]).find(
      (j) => j.job_name === "send_due_notifications",
    );
    expect(send?.errors_recent).toBe(0);
  });
});

describe("메일 발송 큐", () => {
  it("실패·반송 목록과 다시 보내기 (멱등, 감사 로그)", async () => {
    const [{ id }] = await t.sql<{ id: string }>(
      `insert into public.notifications (user_id, type, target_id, status, retry_count, status_reason, bounced_at)
       values ($1, 'mq_test', 'x', 'failed', 4, 'hard_bounce', now()) returning id`,
      [grad],
    );
    await expect(
      t.asUser(counselor, `select * from public.admin_mail_queue()`),
    ).rejects.toThrow(/forbidden/);
    const bounced = await t.asUser<Json>(
      admin,
      `select * from public.admin_mail_queue('bounced')`,
    );
    const mine = bounced.find((r) => r.id === id);
    expect(mine?.email_masked).not.toContain("xo-g1@example.test");
    const addrs = await t.asUser<Json>(
      admin,
      `select * from public.admin_bounced_addresses()`,
    );
    expect(addrs.find((a) => a.user_id === grad)?.bounce_count).toBe(1);

    const r1 = await call(t, admin, "requeue_notification($1)", [id]);
    expect(r1).toMatchObject({ status: "pending", changed: true });
    const r2 = await call(t, admin, "requeue_notification($1)", [id]);
    expect(r2).toMatchObject({ status: "pending", changed: false });
    const [n] = await t.sql<Json>(
      `select status, retry_count, status_reason from public.notifications where id = $1`,
      [id],
    );
    expect(n).toMatchObject({
      status: "pending",
      retry_count: 0,
      status_reason: "manual_resend",
    });
    const logs = await t.sql(
      `select 1 from public.audit_logs where action = 'notification_requeued' and target_id = $1`,
      [id],
    );
    expect(logs).toHaveLength(1);

    const [{ id: sent }] = await t.sql<{ id: string }>(
      `insert into public.notifications (user_id, type, target_id, status, sent_at)
       values ($1, 'mq_test', 'y', 'sent', now()) returning id`,
      [grad],
    );
    await expect(
      call(t, admin, "requeue_notification($1)", [sent]),
    ).rejects.toThrow(/invalid_state/);
  });
});

describe("접속 대기열", () => {
  it("꺼져 있으면 바로 통과", async () => {
    const r = await call(t, grad, "queue_poll()");
    expect(r).toMatchObject({ enabled: false, admitted: true });
  });

  it("켜면 batch_size명씩 들여보내고, 다시 불러도 같은 번호", async () => {
    await t.sql(
      `update public.settings set value = '{"batch_size": 1, "interval_seconds": 3600, "pass_minutes": 20, "poll_seconds": 10}'::jsonb where key = 'ops.queue'`,
    );
    await t.asUser(
      admin,
      `select public.set_feature_flag('apply_queue', true)`,
    );
    const a = await call(t, grad, "queue_poll()");
    const b = await call(t, grad2, "queue_poll()");
    expect(a).toMatchObject({ enabled: true, admitted: true, position: 1 });
    expect(b).toMatchObject({ admitted: false, position: 2, ahead: 1 });
    expect(b.wait_seconds).toBe(3600);
    const again = await call(t, grad2, "queue_poll()");
    expect(again.position).toBe(2);
    const s = await siteStatus("anon");
    expect(s.queue.enabled).toBe(true);
    await expect(t.asAnon(`select public.queue_poll()`)).rejects.toThrow();
    await t.asUser(
      admin,
      `select public.set_feature_flag('apply_queue', false)`,
    );
  });
});

describe("데이터 정리: 만료된 초대 링크", () => {
  it("가입한 행의 링크 만료일을 비우고, 처리된 예약을 지운다 (작업으로 실행)", async () => {
    await t.sql(
      `insert into public.graduate_roster (student_no, name, birth, dept, grad_date, invite_count, last_invited_at, invite_expires_at, registered_at)
       values ('XR1', '가상 가입', '2000-01-01', '가상학과', '2026-02-20', 1, now() - interval '30 days', now() - interval '16 days', now() - interval '20 days'),
              ('XR2', '가상 미가입', '2000-01-01', '가상학과', '2026-02-20', 3, now() - interval '30 days', now() - interval '16 days', null)`,
    );
    await t.sql(
      `insert into public.invite_send_requests (student_no, requested_at, processed_at) values
        ('XR1', now() - interval '200 days', now() - interval '120 days'),
        ('XR2', now() - interval '1 day', null)`,
    );
    await t.sql(
      `insert into public.invite_send_requests (student_no, requested_at, processed_at) values ('XR1', now(), null)`,
    );
    const [run] = await t.asService<{ r: Json }>(
      `select public.run_job('purge_expired_invites') as r`,
    );
    expect(run.r.error).toBeNull();
    expect(run.r.processed).toBeGreaterThanOrEqual(3);
    const roster = await t.sql<Json>(
      `select student_no, invite_expires_at from public.graduate_roster where student_no in ('XR1', 'XR2') order by student_no`,
    );
    expect(roster[0].invite_expires_at).toBeNull();
    expect(roster[1].invite_expires_at).not.toBeNull();
    const reqs = await t.sql<Json>(
      `select student_no, processed_at from public.invite_send_requests where student_no in ('XR1', 'XR2') order by student_no`,
    );
    expect(reqs).toHaveLength(2);
    expect(reqs[0].processed_at).not.toBeNull();
    expect(reqs[1].processed_at).toBeNull();
    const [jr] = await t.sql<Json>(
      `select detail from public.job_runs where job_name = 'purge_expired_invites' order by started_at desc limit 1`,
    );
    expect(jr.detail.result.used_links_cleared).toBe(1);
    // 다시 돌려도 더 할 일이 없다
    const [again] = await t.asService<{ r: Json }>(
      `select public.run_job('purge_expired_invites') as r`,
    );
    expect(again.r.processed).toBe(0);
  });
});

describe("변경 내역", () => {
  it("첫 줄이 있고, 같은 version이면 고친다", async () => {
    const list = await t.asUser<Json>(
      admin,
      `select * from public.admin_changelog()`,
    );
    expect(list.some((r) => r.version === "X14")).toBe(true);
    await call(
      t,
      admin,
      "upsert_changelog_entry('v-test', '2026-12-20', '가상 배포', '본문')",
    );
    await call(
      t,
      admin,
      "upsert_changelog_entry('v-test', '2026-12-20', '가상 배포 수정', '본문')",
    );
    const rows = await t.sql<Json>(
      `select title from public.changelog_entries where version = 'v-test'`,
    );
    expect(rows).toEqual([{ title: "가상 배포 수정" }]);
    await expect(
      t.asUser(counselor, `select * from public.admin_changelog()`),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.asUser(grad, `select * from public.changelog_entries`),
    ).rejects.toThrow();
  });
});

describe("알림 문구 템플릿", () => {
  it("관리자가 덮어쓰고 지우면 코드 템플릿으로, 발송기는 service_role로 읽는다", async () => {
    await expect(
      call(
        t,
        counselor,
        "upsert_notification_template('invite', '제목', '본문')",
      ),
    ).rejects.toThrow(/forbidden/);
    await call(
      t,
      admin,
      "upsert_notification_template('invite', '{{이름}}님 초대', '본문 {{프로그램}}')",
    );
    const o = await t.asService<Json>(
      `select * from public.notification_template_overrides()`,
    );
    expect(o).toContainEqual({
      type: "invite",
      subject: "{{이름}}님 초대",
      body: "본문 {{프로그램}}",
    });
    await expect(
      t.asUser(admin, `select * from public.notification_template_overrides()`),
    ).rejects.toThrow();
    const d = await call(t, admin, "delete_notification_template('invite')");
    expect(d.deleted).toBe(true);
    const d2 = await call(t, admin, "delete_notification_template('invite')");
    expect(d2.deleted).toBe(false);
  });
});

describe("공지 배너", () => {
  it("기간 안의 공지를 대상별로 보여 준다", async () => {
    const id1 = "00000000-0000-4000-8000-0000000000a1";
    const id2 = "00000000-0000-4000-8000-0000000000a2";
    const id3 = "00000000-0000-4000-8000-0000000000a3";
    await call(
      t,
      admin,
      "upsert_notice_banner($1, '졸업생 공지', 'graduate', 'info', now() - interval '1 hour', now() + interval '1 day')",
      [id1],
    );
    // 같은 id로 다시 보내면 한 건
    await call(
      t,
      admin,
      "upsert_notice_banner($1, '졸업생 공지', 'graduate', 'info', now() - interval '1 hour', now() + interval '1 day')",
      [id1],
    );
    await call(
      t,
      admin,
      "upsert_notice_banner($1, '상담사 공지', 'staff', 'warning', now() - interval '1 hour', now() + interval '1 day')",
      [id2],
    );
    await call(
      t,
      admin,
      "upsert_notice_banner($1, '지난 공지', 'all', 'info', now() - interval '2 days', now() - interval '1 day')",
      [id3],
    );
    await expect(
      call(
        t,
        admin,
        "upsert_notice_banner($1, 'x', 'all', 'info', now(), now() - interval '1 day')",
        [id3],
      ),
    ).rejects.toThrow(/invalid_input/);
    const g = await t.asUser<Json>(
      grad,
      `select body from public.active_notice_banners()`,
    );
    expect(g.map((r) => r.body)).toEqual(["졸업생 공지"]);
    const c = await t.asUser<Json>(
      counselor,
      `select body from public.active_notice_banners()`,
    );
    expect(c.map((r) => r.body)).toEqual(["상담사 공지"]);
    await expect(
      t.asAnon(`select * from public.active_notice_banners()`),
    ).rejects.toThrow();
    await expect(
      call(t, counselor, "delete_notice_banner($1)", [id1]),
    ).rejects.toThrow(/forbidden/);
    const del = await call(t, admin, "delete_notice_banner($1)", [id1]);
    expect(del.deleted).toBe(true);
  });
});

describe("졸업생 화면 보기 (읽기 전용)", () => {
  it("사유를 적고 시작해야 읽을 수 있고, 시작·읽기 모두 감사 로그", async () => {
    await expect(
      call(t, admin, "start_graduate_view('XO000001', ' ')"),
    ).rejects.toThrow(/reason_required/);
    await expect(
      call(t, counselor, "start_graduate_view('XO000001', '문의 대응')"),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, admin, "start_graduate_view('NOPE', '문의 대응')"),
    ).rejects.toThrow(/not_found/);
    const s = await call(
      t,
      admin,
      "start_graduate_view('XO000001', '문의 대응')",
    );
    expect(s.graduate_id).toBe(grad);
    const v = await call(t, admin, "admin_graduate_view($1, $2)", [
      grad,
      s.view_id,
    ]);
    expect(v.profile.name).toBe("가상 졸업생");
    expect(v.reason).toBe("문의 대응");
    expect(Array.isArray(v.applications)).toBe(true);
    expect(JSON.stringify(v)).not.toContain("mood");
    // 다른 졸업생 id나 다른 관리자의 시작 기록으로는 읽지 못한다
    await expect(
      call(t, admin, "admin_graduate_view($1, $2)", [grad2, s.view_id]),
    ).rejects.toThrow(/view_expired/);
    const logs = await t.sql<Json>(
      `select action from public.audit_logs where target_id = $1 and action like 'graduate_view_%' order by id`,
      [grad],
    );
    expect(logs.map((l) => l.action)).toEqual([
      "graduate_view_started",
      "graduate_view_read",
    ]);
  });
});

describe("연간 운영 캘린더", () => {
  it("연말연시 중단 기간에는 체크인 리마인드를 예약하지 않는다", async () => {
    const [p1] = await t.asService<{ r: boolean }>(
      `select public.checkin_reminders_paused('2026-12-28 03:00+00') as r`,
    );
    const [p2] = await t.asService<{ r: boolean }>(
      `select public.checkin_reminders_paused('2027-01-02 03:00+00') as r`,
    );
    const [p3] = await t.asService<{ r: boolean }>(
      `select public.checkin_reminders_paused('2027-01-10 03:00+00') as r`,
    );
    // KST 기준: 12-23 15:00 UTC = 12-24 00:00 KST
    const [p4] = await t.asService<{ r: boolean }>(
      `select public.checkin_reminders_paused('2026-12-23 15:30+00') as r`,
    );
    expect([p1.r, p2.r, p3.r, p4.r]).toEqual([true, true, false, true]);

    // 마지막 체크인이 오래된 졸업생: 평소에는 예약, 중단 기간에는 0건
    await t.sql(
      `update public.graduates set next_checkin_at = '2026-11-01', consent_at = '2026-09-01',
              consent_optional = '{"notifications": true}'::jsonb where user_id = $1`,
      [grad],
    );
    const [paused] = await t.asService<{ n: number }>(
      `select public.enqueue_checkin_reminders('2026-12-28 03:00+00') as n`,
    );
    expect(paused.n).toBe(0);
    const [normal] = await t.asService<{ n: number }>(
      `select public.enqueue_checkin_reminders('2027-01-10 03:00+00') as n`,
    );
    expect(normal.n).toBeGreaterThanOrEqual(1);
  });

  it("관리자가 날짜를 바꾸고, 형식이 틀리면 거절", async () => {
    const [{ value }] = await t.sql<{ value: Json }>(
      `select value from public.settings where key = 'ops.annual_calendar'`,
    );
    const items = (value.items as Json[]).map((i) =>
      i.key === "year_end_pause"
        ? { ...i, periods: [{ start: "12-20", end: "01-05" }] }
        : i,
    );
    await expect(
      call(t, counselor, "set_annual_calendar($1)", [
        JSON.stringify({ items }),
      ]),
    ).rejects.toThrow(/forbidden/);
    await call(t, admin, "set_annual_calendar($1)", [
      JSON.stringify({ items }),
    ]);
    const [p] = await t.asService<{ r: boolean }>(
      `select public.checkin_reminders_paused('2026-12-21 03:00+00') as r`,
    );
    expect(p.r).toBe(true);
    await expect(
      call(t, admin, "set_annual_calendar($1)", [
        JSON.stringify({ items: items.slice(1) }),
      ]),
    ).rejects.toThrow(/invalid_input/);
    const bad = items.map((i) =>
      i.key === "hiring_season"
        ? { ...i, periods: [{ start: "13-01", end: "03-31" }] }
        : i,
    );
    await expect(
      call(t, admin, "set_annual_calendar($1)", [
        JSON.stringify({ items: bad }),
      ]),
    ).rejects.toThrow(/invalid_input/);
  });
});
