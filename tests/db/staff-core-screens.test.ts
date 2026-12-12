import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { seedWorld, createGraduate, type World } from "./fixtures";
import { call, notificationsOf, type Json } from "./staff-fixtures";

/**
 * 3차 상담사 핵심 화면(20261216004000_staff_core_screens.sql):
 * reveal_graduate_contact, record_crisis_contact, create_counseling_record, ai_summary_quota, record_ai_call,
 * preview_bulk_message, send_bulk_message, my_bulk_messages. 데이터는 모두 가상이다.
 */

let t: TestDb;
let w: World;
let seq = 0;

beforeAll(async () => {
  t = await createTestDb();
  w = await seedWorld(t);
});
afterAll(() => t.close());

async function grad(counselorId: string | null, status = "active") {
  seq += 1;
  const id = await createGraduate(t, {
    email: `core-${seq}@example.test`,
    name: `가상 코어${seq}`,
    studentNo: `CO${String(seq).padStart(6, "0")}`,
    dept: "가상학과",
    counselorId,
  });
  if (status !== "active") {
    await t.sql(`update public.graduates set status = $2 where user_id = $1`, [
      id,
      status,
    ]);
  }
  return id;
}

describe("reveal_graduate_contact", () => {
  it("담당 상담사는 전체 연락처를 받고 감사 로그가 남는다", async () => {
    const r = await call(t, w.c1, "reveal_graduate_contact($1)", [w.gradA]);
    expect(r).toEqual({
      graduate_id: w.gradA,
      phone: "010-0000-0000",
      email: "grad-a@example.test",
    });
    const logs = await t.sql<{ actor_id: string; action: string }>(
      `select actor_id, action from public.audit_logs where target_id = $1 and action = 'contact_viewed'`,
      [w.gradA],
    );
    expect(logs).toEqual([{ actor_id: w.c1, action: "contact_viewed" }]);
  });

  it("관리자도 볼 수 있고, 다른 상담사·운영 상담사·졸업생은 forbidden", async () => {
    const r = await call(t, w.admin, "reveal_graduate_contact($1)", [w.gradA]);
    expect(r.phone).toBe("010-0000-0000");
    for (const who of [w.c2, w.c3, w.gradB, w.gradA]) {
      await expect(
        call(t, who, "reveal_graduate_contact($1)", [w.gradA]),
      ).rejects.toThrow(/forbidden/);
    }
  });

  it("로그인하지 않으면 실행 권한이 없다", async () => {
    await expect(
      t.asAnon(`select public.reveal_graduate_contact($1)`, [w.gradA]),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("record_crisis_contact", () => {
  async function signal(graduateId: string, counselorId: string) {
    const [{ id: checkinId }] = await t.sql<{ id: string }>(
      `insert into public.checkins (graduate_id, status, mood) values ($1, 'job_seeking', 1) returning id`,
      [graduateId],
    );
    const [{ id: taskId }] = await t.sql<{ id: string }>(
      `insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at)
       values ($1, $2, 'crisis_contact', now() + interval '3 hour') returning id`,
      [counselorId, graduateId],
    );
    const [{ id }] = await t.sql<{ id: string }>(
      `insert into public.crisis_signals (graduate_id, checkin_id, sources, counselor_id, task_id, after_hours)
       values ($1, $2, '{mood}', $3, $4, false) returning id`,
      [graduateId, checkinId, counselorId, taskId],
    );
    return { id, taskId };
  }

  it("부재는 결과만 남기고 할 일은 열어 둔다", async () => {
    const g = await grad(w.c1);
    const s = await signal(g, w.c1);
    const r = await call(t, w.c1, "record_crisis_contact($1, $2, $3)", [
      s.id,
      "phone",
      "no_answer",
    ]);
    expect(r).toMatchObject({
      signal_id: s.id,
      result: "no_answer",
      closed: false,
    });
    const [row] = await t.sql<Json>(
      `select contact_result, contact_id, contacted_by from public.crisis_signals where id = $1`,
      [s.id],
    );
    expect(row).toEqual({
      contact_result: "no_answer",
      contact_id: r.contact_id,
      contacted_by: w.c1,
    });
    const [task] = await t.sql<Json>(
      `select done_at from public.counselor_tasks where id = $1`,
      [s.taskId],
    );
    expect(task.done_at).toBeNull();
  });

  it("통화·연계면 위기 연락 할 일을 끝내 신호를 닫고, 다시 보내도 같은 기록", async () => {
    const g = await grad(w.c1);
    const s = await signal(g, w.c1);
    const r = await call(t, w.c1, "record_crisis_contact($1, $2, $3)", [
      s.id,
      "phone",
      "referred",
    ]);
    expect(r).toMatchObject({ result: "referred", closed: true });
    const again = await call(t, w.c1, "record_crisis_contact($1, $2, $3)", [
      s.id,
      "phone",
      "referred",
    ]);
    expect(again.contact_id).toBe(r.contact_id);
    expect(again.task_done_at).toBe(r.task_done_at);
    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int as n from public.contacts where graduate_id = $1`,
      [g],
    );
    expect(n).toBe(1);
  });

  it("담당이 아니면 forbidden, 잘못된 결과는 invalid_input, 없는 신호는 not_found", async () => {
    const g = await grad(w.c1);
    const s = await signal(g, w.c1);
    for (const who of [w.c3, w.admin, g]) {
      await expect(
        call(t, who, "record_crisis_contact($1, $2, $3)", [
          s.id,
          "phone",
          "reached",
        ]),
      ).rejects.toThrow(/forbidden/);
    }
    await expect(
      call(t, w.c1, "record_crisis_contact($1, $2, $3)", [
        s.id,
        "phone",
        "maybe",
      ]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, w.c1, "record_crisis_contact($1, $2, $3)", [
        "00000000-0000-0000-0000-000000000000",
        "phone",
        "reached",
      ]),
    ).rejects.toThrow(/not_found/);
  });
});

describe("create_counseling_record", () => {
  it("완료 상태의 빈 기록을 만들고, 10분 안에 다시 부르면 같은 기록", async () => {
    const g = await grad(w.c1);
    const r = await call(t, w.c1, "create_counseling_record($1, $2, $3)", [
      g,
      "phone",
      "career",
    ]);
    expect(r.created).toBe(true);
    const again = await call(t, w.c1, "create_counseling_record($1, $2, $3)", [
      g,
      "phone",
      "career",
    ]);
    expect(again).toEqual({ session_id: r.session_id, created: false });
    const [row] = await t.sql<Json>(
      `select status, counselor_id, channel, kind from public.counseling_sessions where id = $1`,
      [r.session_id],
    );
    expect(row).toEqual({
      status: "completed",
      counselor_id: w.c1,
      channel: "phone",
      kind: "career",
    });
    // 메모를 저장한 뒤에는 새 기록을 만든다
    await call(t, w.c1, "save_counseling_note($1, $2)", [
      r.session_id,
      "가상 메모",
    ]);
    const third = await call(t, w.c1, "create_counseling_record($1)", [g]);
    expect(third.created).toBe(true);
  });

  it("담당이 아니면 forbidden, 잘못된 방식은 invalid_input", async () => {
    await expect(
      call(t, w.c3, "create_counseling_record($1)", [w.gradA]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, w.c1, "create_counseling_record($1, $2)", [w.gradA, "pager"]),
    ).rejects.toThrow(/invalid_input/);
  });
});

describe("ai_summary_quota / record_ai_call", () => {
  it("호출을 기록하면 오늘 사용 수가 늘고, 한도는 settings에서 읽는다", async () => {
    await t.sql(
      `update public.settings set value = '2' where key = 'ai.daily_call_limit'`,
    );
    const before = await call(t, w.c1, "ai_summary_quota()");
    expect(before).toEqual({
      enabled: true,
      used_today: 0,
      limit: 2,
      remaining: 2,
    });
    await call(t, w.c1, "record_ai_call($1, $2, $3)", [
      "note_summary",
      100,
      20,
    ]);
    await call(t, w.c1, "record_ai_call($1, $2, $3)", ["note_summary", 50, 10]);
    const after = await call(t, w.c1, "ai_summary_quota()");
    expect(after).toMatchObject({ used_today: 2, remaining: 0 });
    const [row] = await t.sql<Json>(
      `select user_id, purpose, tokens_in, tokens_out from public.ai_calls where user_id = $1 order by created_at limit 1`,
      [w.c1],
    );
    expect(row).toEqual({
      user_id: w.c1,
      purpose: "note_summary",
      tokens_in: 100,
      tokens_out: 20,
    });
    // 다른 상담사의 사용 수와 섞이지 않는다
    expect((await call(t, w.c3, "ai_summary_quota()")).used_today).toBe(0);
  });

  it("기능 스위치를 끄면 enabled = false", async () => {
    await t.sql(
      `update public.feature_flags set enabled = false where name = 'ai_summary'`,
    );
    expect((await call(t, w.c1, "ai_summary_quota()")).enabled).toBe(false);
    await t.sql(
      `update public.feature_flags set enabled = true where name = 'ai_summary'`,
    );
  });

  it("졸업생은 forbidden, 잘못된 용도·토큰 수는 invalid_input", async () => {
    await expect(call(t, w.gradA, "ai_summary_quota()")).rejects.toThrow(
      /forbidden/,
    );
    await expect(
      call(t, w.gradA, "record_ai_call($1, $2, $3)", ["note_summary", 1, 1]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, w.c1, "record_ai_call($1, $2, $3)", [
        "recommendation_reason",
        1,
        1,
      ]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, w.c1, "record_ai_call($1, $2, $3)", ["note_summary", -1, 1]),
    ).rejects.toThrow(/invalid_input/);
  });
});

describe("일괄 연락 (preview_bulk_message / send_bulk_message / my_bulk_messages)", () => {
  let counselor: string;
  let active: string;
  let resting: string;
  let closed: string;
  let refused: string;
  let noConsent: string;
  let silent: string;
  const template = {
    key: "checkin_nudge",
    subject: "요즘 어떻게 지내세요?",
    body: "3분 체크인으로 근황을 알려 주세요.\n담당 상담사 드림",
  };

  beforeAll(async () => {
    const [{ id }] = await t.sql<{ id: string }>(
      `select id from public.users where email = 'c2@example.test'`,
    );
    counselor = id; // c2: 담당 졸업생이 없던 상담사
    active = await grad(counselor);
    resting = await grad(counselor, "resting");
    closed = await grad(counselor, "closed");
    refused = await grad(counselor);
    noConsent = await grad(counselor);
    silent = await grad(counselor);
    await t.sql(
      `insert into public.notification_prefs (user_id, type, enabled) values ($1, 'bulk_message', false)`,
      [refused],
    );
    await t.sql(
      `update public.graduates set consent_optional = '{"counselor_contact": false}' where user_id = $1`,
      [noConsent],
    );
    await t.sql(
      `insert into public.risk_scores (graduate_id, score, level, reasons) values ($1, 7, 'urgent', '[]'), ($2, 3, 'caution', '[]')`,
      [active, resting],
    );
    await t.sql(
      `update public.graduates set consent_at = now() - interval '100 days' where user_id = any($1)`,
      [[active, resting, silent]],
    );
    await t.sql(
      `insert into public.checkins (graduate_id, status, mood, created_at) values ($1, 'job_seeking', 3, now() - interval '5 days')`,
      [active],
    );
  });

  it("미리보기: 담당 졸업생만, 종결·수신 끔·동의 끔은 제외 사유로 센다", async () => {
    const r = await call(t, counselor, "preview_bulk_message($1)", [{}]);
    expect(r.total).toBe(6);
    expect(r.recipient_count).toBe(3);
    expect(r.recipients.map((x: Json) => x.graduate_id).sort()).toEqual(
      [active, resting, silent].sort(),
    );
    expect(r.excluded).toEqual({
      closed: 1,
      contact_refused: 1,
      no_consent: 1,
      no_email: 0,
    });
  });

  it("상태·위험도·무응답 기간으로 거른다", async () => {
    const byStatus = await call(t, counselor, "preview_bulk_message($1)", [
      { statuses: ["resting"] },
    ]);
    expect(byStatus.recipients.map((x: Json) => x.graduate_id)).toEqual([
      resting,
    ]);
    const byLevel = await call(t, counselor, "preview_bulk_message($1)", [
      { levels: ["urgent", "caution"] },
    ]);
    expect(byLevel.recipient_count).toBe(2);
    const byDays = await call(t, counselor, "preview_bulk_message($1)", [
      { no_response_days: 60 },
    ]);
    // active는 5일 전 체크인, 나머지는 100일 전 가입 후 체크인 없음
    expect(byDays.recipients.map((x: Json) => x.graduate_id).sort()).toEqual(
      [resting, silent].sort(),
    );
  });

  it("보내면 bulk_message 알림을 예약하고, 같은 묶음 id로 다시 보내도 결과가 같다", async () => {
    const batch = "11111111-2222-4333-8444-555555555555";
    const r = await call(t, counselor, "send_bulk_message($1, $2, $3)", [
      { statuses: ["active", "resting"] },
      template,
      batch,
    ]);
    expect(r).toMatchObject({
      batch_id: batch,
      recipient_count: 3,
      duplicate: false,
    });
    expect(r.excluded).toMatchObject({ contact_refused: 1, no_consent: 1 });
    const notes = await notificationsOf(t, active, "bulk_message");
    expect(notes).toHaveLength(1);
    expect(notes[0].target_id).toBe(batch);
    expect(notes[0].payload).toMatchObject({
      batch_id: batch,
      template: "checkin_nudge",
      subject: template.subject,
      body: template.body,
      counselor_id: counselor,
      counselor_name: "상담사 두리",
    });
    expect(await notificationsOf(t, refused, "bulk_message")).toHaveLength(0);
    expect(await notificationsOf(t, closed, "bulk_message")).toHaveLength(0);

    const again = await call(t, counselor, "send_bulk_message($1, $2, $3)", [
      { statuses: ["active", "resting"] },
      template,
      batch,
    ]);
    expect(again).toMatchObject({
      batch_id: batch,
      recipient_count: 3,
      duplicate: true,
    });
    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int as n from public.notifications where type = 'bulk_message' and target_id = $1`,
      [batch],
    );
    expect(n).toBe(3); // active, resting, silent

    // 다른 상담사가 같은 묶음 id를 쓰면 forbidden
    await expect(
      call(t, w.c1, "send_bulk_message($1, $2, $3)", [{}, template, batch]),
    ).rejects.toThrow(/forbidden/);

    const list = await call(t, counselor, "my_bulk_messages()");
    expect(list[0]).toMatchObject({
      batch_id: batch,
      template: "checkin_nudge",
      recipient_count: 3,
      status_counts: { pending: 3, sent: 0, failed: 0, skipped: 0 },
    });
    expect(await call(t, w.c1, "my_bulk_messages()")).toEqual([]);
  });

  it("보낼 사람이 없으면 no_recipients, 잘못된 템플릿·필터는 invalid_input", async () => {
    await expect(
      call(t, counselor, "send_bulk_message($1, $2)", [
        { statuses: ["employed"] },
        template,
      ]),
    ).rejects.toThrow(/no_recipients/);
    for (const bad of [
      { ...template, subject: "" },
      { ...template, body: "<b>굵게</b>" },
      { ...template, body: "위험도가 높아요" },
      { ...template, key: "Bad Key" },
    ]) {
      await expect(
        call(t, counselor, "send_bulk_message($1, $2)", [{}, bad]),
      ).rejects.toThrow(/invalid_input/);
    }
    for (const bad of [
      { statuses: ["unknown"] },
      { levels: ["red"] },
      { no_response_days: 0 },
      { statuses: "active" },
    ]) {
      await expect(
        call(t, counselor, "preview_bulk_message($1)", [bad]),
      ).rejects.toThrow(/invalid_input/);
    }
  });

  it("졸업생·관리자는 forbidden (관리자는 담당 졸업생이 없다)", async () => {
    for (const who of [w.gradA, w.admin]) {
      await expect(
        call(t, who, "preview_bulk_message($1)", [{}]),
      ).rejects.toThrow(/forbidden/);
      await expect(
        call(t, who, "send_bulk_message($1, $2)", [{}, template]),
      ).rejects.toThrow(/forbidden/);
    }
  });

  it("bulk_messages는 보낸 상담사 본인만 읽는다", async () => {
    const mine = await t.asUser(
      counselor,
      `select id from public.bulk_messages`,
    );
    expect(mine.length).toBeGreaterThan(0);
    expect(await t.asUser(w.c1, `select id from public.bulk_messages`)).toEqual(
      [],
    );
    expect(
      await t.asUser(w.admin, `select id from public.bulk_messages`),
    ).toEqual([]);
  });
});
