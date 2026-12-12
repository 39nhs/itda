import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { createGraduate, createStaff } from "./fixtures";
import { call, makeSlot, notificationsOf } from "./staff-fixtures";

/** E13 상담 슬롯·예약: open_slots, book_counseling, cancel_counseling, mark_no_show, approve_counseling, close_slot */

let t: TestDb;
let admin: string;
let c1: string;
let c2: string;
let seq = 0;

async function grad(counselorId: string | null) {
  seq += 1;
  return createGraduate(t, {
    email: `cb-grad-${seq}@example.test`,
    name: `가상 졸업생${seq}`,
    studentNo: `CB${String(seq).padStart(6, "0")}`,
    dept: "가상학과",
    counselorId,
  });
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "cb-admin@example.test", "admin", "관리자");
  c1 = await createStaff(t, "cb-c1@example.test", "counselor", "상담사 하나");
  c2 = await createStaff(t, "cb-c2@example.test", "counselor", "상담사 두리");
});
afterAll(() => t.close());

describe("open_slots (반복 일정, 2주 앞까지)", () => {
  it("요일·시간대대로 30분 슬롯을 2주 앞까지 열고, 다시 보내도 새로 만들지 않는다", async () => {
    const rule = {
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      start: "09:00",
      end: "11:00",
      channel: "phone",
    };
    const first = await call(t, c1, "open_slots($1)", [JSON.stringify(rule)]);
    expect(first.created).toBeGreaterThan(0);
    // 하루 4칸 × 14~15일
    expect(first.created).toBeLessThanOrEqual(4 * 15);

    const rows = await t.sql<{ ok: boolean }>(
      `select (starts_at > now()
               and starts_at <= now() + interval '14 days'
               and ends_at - starts_at = interval '30 minutes'
               and (starts_at at time zone 'Asia/Seoul')::time between time '09:00' and time '10:30'
               and channel = 'phone') as ok
       from public.counselor_slots where counselor_id = $1`,
      [c1],
    );
    expect(rows.length).toBe(first.created);
    expect(rows.every((r) => r.ok)).toBe(true);

    const again = await call(t, c1, "open_slots($1)", [JSON.stringify(rule)]);
    expect(again.created).toBe(0);
    expect(again.rule_id).toBe(first.rule_id);

    // 다른 요일 표기 순서도 같은 규칙으로 본다
    const reordered = await call(t, c1, "open_slots($1)", [
      JSON.stringify({ ...rule, weekdays: [7, 6, 5, 4, 3, 2, 1, 1] }),
    ]);
    expect(reordered.rule_id).toBe(first.rule_id);

    // 매일 도는 작업은 service_role만
    await expect(
      t.asUser(c1, `select public.extend_counselor_slots()`),
    ).rejects.toThrow();
    const [{ r }] = await t.asService<{
      r: { rules: number; created: number };
    }>(`select public.extend_counselor_slots() as r`);
    expect(r.rules).toBeGreaterThanOrEqual(1);
    expect(r.created).toBe(0);

    // 정리: 다른 테스트에 영향이 없도록 지운다
    await t.sql(`delete from public.counselor_slots where counselor_id = $1`, [
      c1,
    ]);
    await t.sql(
      `delete from public.counselor_slot_rules where counselor_id = $1`,
      [c1],
    );
  });

  it("잘못된 규칙은 invalid_input, 졸업생·관리자는 forbidden", async () => {
    const g = await grad(c1);
    for (const bad of [
      { weekdays: [], start: "09:00", end: "10:00" },
      { weekdays: [8], start: "09:00", end: "10:00" },
      { weekdays: [1], start: "11:00", end: "10:00" },
      {
        weekdays: [1],
        start: "09:00",
        end: "10:00",
        channel: "carrier_pigeon",
      },
      { start: "09:00", end: "10:00" },
    ]) {
      await expect(
        call(t, c1, "open_slots($1)", [JSON.stringify(bad)]),
      ).rejects.toThrow(/invalid_input/);
    }
    const ok = JSON.stringify({ weekdays: [1], start: "09:00", end: "10:00" });
    await expect(call(t, g, "open_slots($1)", [ok])).rejects.toThrow(
      /forbidden/,
    );
    await expect(call(t, admin, "open_slots($1)", [ok])).rejects.toThrow(
      /forbidden/,
    );
  });
});

describe("book_counseling", () => {
  it("같은 슬롯 중복 예약 0건: 두 번째 사람은 slot_taken, 같은 사람이 다시 보내면 같은 예약", async () => {
    const a = await grad(c1);
    const b = await grad(c1);
    const slot = await makeSlot(t, c1, 24);

    const first = await call(t, a, "book_counseling($1, $2, $3, $4)", [
      slot,
      "phone",
      "서류 방향",
      "documents",
    ]);
    expect(first.status).toBe("booked");
    expect(first.slot_id).toBe(slot);
    await expect(
      call(t, b, "book_counseling($1, $2)", [slot, "phone"]),
    ).rejects.toThrow(/slot_taken/);
    const again = await call(t, a, "book_counseling($1, $2)", [slot, "phone"]);
    expect(again.session_id).toBe(first.session_id);

    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int as n from public.counseling_sessions where scheduled_at = (select starts_at from public.counselor_slots where id = $1)`,
      [slot],
    );
    expect(n).toBe(1);

    // 알림·리마인드·이벤트
    expect((await notificationsOf(t, a, "counseling_booked")).length).toBe(1);
    expect(
      (await notificationsOf(t, c1, "counseling_booked_staff")).map(
        (x) => x.target_id,
      ),
    ).toContain(first.session_id);
    const reminders = await t.sql<{ type: string }>(
      `select type from public.notifications where user_id = $1 and target_id = $2 and type like 'counseling_reminder_%' order by type`,
      [a, first.session_id],
    );
    // 24시간 뒤 상담: 1시간 전 리마인드는 반드시 있다(전날 18시는 지금 시각에 따라 이미 지났을 수 있음)
    expect(reminders.map((r) => r.type)).toContain(
      "counseling_reminder_hour_before",
    );
    const [{ n: events }] = await t.sql<{ n: number }>(
      `select count(*)::int as n from public.events where name = 'counsel_booked'`,
    );
    expect(events).toBeGreaterThanOrEqual(1);
  });

  it("동시에 두 사람이 같은 슬롯을 예약해도 하나만 성공한다", async () => {
    const a = await grad(c1);
    const b = await grad(c1);
    const slot = await makeSlot(t, c1, 30);
    const results = await Promise.allSettled([
      call(t, a, "book_counseling($1, $2)", [slot, "phone"]),
      call(t, b, "book_counseling($1, $2)", [slot, "phone"]),
    ]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    const rejected = results.find(
      (r) => r.status === "rejected",
    ) as PromiseRejectedResult;
    expect(String(rejected.reason)).toMatch(/slot_taken/);
  });

  it("시작 2시간 전 이후에는 예약할 수 없다 (booking_closed)", async () => {
    const a = await grad(c1);
    const tooLate = await makeSlot(t, c1, 1.5);
    await expect(
      call(t, a, "book_counseling($1, $2)", [tooLate, "phone"]),
    ).rejects.toThrow(/booking_closed/);
    const ok = await makeSlot(t, c1, 2.5);
    expect(
      (await call(t, a, "book_counseling($1, $2)", [ok, "phone"])).status,
    ).toBe("booked");
  });

  it("담당 상담사가 다른 슬롯은 forbidden, 담당이 없으면 예약한 상담사가 담당이 된다", async () => {
    const mine = await grad(c2);
    const slot = await makeSlot(t, c1, 40);
    await expect(
      call(t, mine, "book_counseling($1, $2)", [slot, "phone"]),
    ).rejects.toThrow(/forbidden/);

    const none = await grad(null);
    const opts = await call(t, none, "counseling_booking_options()");
    expect(opts.mode).toBe("slots");
    expect(opts.slots.map((s: { slot_id: string }) => s.slot_id)).toContain(
      slot,
    );
    await call(t, none, "book_counseling($1, $2)", [slot, "phone"]);
    const [{ counselor_id }] = await t.sql<{ counselor_id: string }>(
      `select counselor_id from public.graduates where user_id = $1`,
      [none],
    );
    expect(counselor_id).toBe(c1);
  });

  it("상담사·관리자는 예약할 수 없고, 슬롯 방식과 다른 방식은 invalid_input", async () => {
    const a = await grad(c1);
    const slot = await makeSlot(t, c1, 50, "in_person");
    await expect(
      call(t, c1, "book_counseling($1, $2)", [slot, "phone"]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, admin, "book_counseling($1, $2)", [slot, "phone"]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, a, "book_counseling($1, $2)", [slot, "phone"]),
    ).rejects.toThrow(/invalid_input/);
    expect(
      (await call(t, a, "book_counseling($1, $2)", [slot, null])).channel,
    ).toBe("in_person");
  });

  it("위험도 긴급이면 예약 대신 '오늘 연락' 응답과 상담사 할 일·알림", async () => {
    const u = await grad(c1);
    await t.sql(
      `insert into public.risk_scores (graduate_id, score, level, reasons) values ($1, 7, 'urgent', '[]')`,
      [u],
    );
    const opts = await call(t, u, "counseling_booking_options()");
    expect(opts).toMatchObject({ mode: "contact_today", slots: [] });

    const slot = await makeSlot(t, c1, 60);
    const r = await call(t, u, "book_counseling($1, $2)", [slot, "phone"]);
    expect(r).toMatchObject({
      status: "contact_today",
      session_id: null,
      counselor_id: c1,
    });
    const again = await call(t, u, "book_counseling($1, $2)", [slot, "phone"]);
    expect(again.status).toBe("contact_today");

    const tasks = await t.sql(
      `select 1 from public.counselor_tasks where counselor_id = $1 and graduate_id = $2 and kind = 'next_contact' and done_at is null`,
      [c1, u],
    );
    expect(tasks.length).toBe(1);
    expect(
      (await notificationsOf(t, c1, "counseling_contact_requested")).length,
    ).toBeGreaterThanOrEqual(1);
    const [{ booked }] = await t.sql<{ booked: string | null }>(
      `select booked_session_id as booked from public.counselor_slots where id = $1`,
      [slot],
    );
    expect(booked).toBeNull();
  });
});

describe("cancel_counseling (3시간 전 이후는 늦은 취소)", () => {
  it("3시간 전 이전 취소는 cancelled, 슬롯이 다시 비고 리마인드는 건너뛴다", async () => {
    const a = await grad(c1);
    const slot = await makeSlot(t, c1, 26);
    const { session_id } = await call(t, a, "book_counseling($1, $2)", [
      slot,
      "phone",
    ]);
    const r = await call(t, a, "cancel_counseling($1)", [session_id]);
    expect(r).toMatchObject({ status: "cancelled", late: false });
    expect(
      await call(t, a, "cancel_counseling($1)", [session_id]),
    ).toMatchObject({ status: "cancelled" });

    const [{ booked }] = await t.sql<{ booked: string | null }>(
      `select booked_session_id as booked from public.counselor_slots where id = $1`,
      [slot],
    );
    expect(booked).toBeNull();
    const pending = await t.sql(
      `select 1 from public.notifications where target_id = $1 and type like 'counseling_reminder_%' and status = 'pending'`,
      [session_id],
    );
    expect(pending).toEqual([]);
    expect(
      (await notificationsOf(t, c1, "counseling_cancelled_staff")).map(
        (n) => n.target_id,
      ),
    ).toContain(session_id);
    // 빈 슬롯은 다른 사람이 예약할 수 있다
    const b = await grad(c1);
    expect(
      (await call(t, b, "book_counseling($1, $2)", [slot, "phone"])).status,
    ).toBe("booked");
  });

  it("시작 3시간 전 이후 취소는 late_cancelled", async () => {
    const a = await grad(c1);
    const slot = await makeSlot(t, c1, 2.5);
    const { session_id } = await call(t, a, "book_counseling($1, $2)", [
      slot,
      "phone",
    ]);
    expect(
      await call(t, a, "cancel_counseling($1)", [session_id]),
    ).toMatchObject({
      status: "late_cancelled",
      late: true,
    });
  });

  it("남의 예약은 not_found, 시작이 지난 예약은 cancel_closed", async () => {
    const a = await grad(c1);
    const b = await grad(c1);
    const slot = await makeSlot(t, c1, 70);
    const { session_id } = await call(t, a, "book_counseling($1, $2)", [
      slot,
      "phone",
    ]);
    await expect(
      call(t, b, "cancel_counseling($1)", [session_id]),
    ).rejects.toThrow(/not_found/);
    await expect(
      call(t, c2, "cancel_counseling($1)", [session_id]),
    ).rejects.toThrow(/not_found/);

    const [{ id: past }] = await t.sql<{ id: string }>(
      `insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, channel, status)
       values ($1, $2, now() - interval '1 hour', 'phone', 'booked') returning id`,
      [a, c1],
    );
    await expect(call(t, a, "cancel_counseling($1)", [past])).rejects.toThrow(
      /cancel_closed/,
    );
  });
});

describe("mark_no_show와 노쇼 규칙 (30일 2회면 다음 예약은 상담사 승인)", () => {
  async function pastSession(g: string, daysAgo: number) {
    const [{ id }] = await t.sql<{ id: string }>(
      `insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, channel, status)
       values ($1, $2, now() - make_interval(days => $3), 'phone', 'booked') returning id`,
      [g, c1, daysAgo],
    );
    return id;
  }

  it("노쇼 2회 뒤 예약은 승인 대기, 상담사가 승인하면 예약 확정", async () => {
    const g = await grad(c1);
    const s1 = await pastSession(g, 3);
    const s2 = await pastSession(g, 10);
    const old = await pastSession(g, 45);

    await expect(call(t, c2, "mark_no_show($1)", [s1])).rejects.toThrow(
      /forbidden/,
    );
    await expect(call(t, g, "mark_no_show($1)", [s1])).rejects.toThrow(
      /forbidden/,
    );
    await expect(call(t, admin, "mark_no_show($1)", [s1])).rejects.toThrow(
      /forbidden/,
    );

    await call(t, c1, "mark_no_show($1)", [old]); // 30일 밖
    const r1 = await call(t, c1, "mark_no_show($1)", [s1]);
    expect(r1).toMatchObject({
      status: "no_show",
      no_show_count: 1,
      next_booking_requires_approval: false,
    });
    const r2 = await call(t, c1, "mark_no_show($1)", [s2]);
    expect(r2).toMatchObject({
      no_show_count: 2,
      next_booking_requires_approval: true,
    });
    // 멱등
    expect(await call(t, c1, "mark_no_show($1)", [s2])).toMatchObject({
      no_show_count: 2,
    });

    const opts = await call(t, g, "counseling_booking_options()");
    expect(opts.approval_required).toBe(true);

    const slot = await makeSlot(t, c1, 80);
    const booked = await call(t, g, "book_counseling($1, $2)", [slot, "phone"]);
    expect(booked).toMatchObject({
      status: "pending_approval",
      approval_required: true,
    });
    expect(
      (await notificationsOf(t, c1, "counseling_approval_requested")).map(
        (n) => n.target_id,
      ),
    ).toContain(booked.session_id);
    // 승인 전에는 리마인드를 예약하지 않는다
    const before = await t.sql(
      `select 1 from public.notifications where target_id = $1 and type like 'counseling_reminder_%'`,
      [booked.session_id],
    );
    expect(before).toEqual([]);

    await expect(
      call(t, c2, "approve_counseling($1, true)", [booked.session_id]),
    ).rejects.toThrow(/forbidden/);
    const approved = await call(t, c1, "approve_counseling($1, true)", [
      booked.session_id,
    ]);
    expect(approved.status).toBe("booked");
    expect((await notificationsOf(t, g, "counseling_approved")).length).toBe(1);
    expect(
      await call(t, c1, "approve_counseling($1, true)", [booked.session_id]),
    ).toMatchObject({
      status: "booked",
    });
  });

  it("상담사가 거절하면 예약이 취소되고 슬롯이 빈다", async () => {
    const g = await grad(c1);
    for (const d of [2, 4]) {
      await call(t, c1, "mark_no_show($1)", [await pastSession(g, d)]);
    }
    const slot = await makeSlot(t, c1, 90);
    const booked = await call(t, g, "book_counseling($1, $2)", [slot, "phone"]);
    expect(booked.status).toBe("pending_approval");
    const rejected = await call(t, c1, "approve_counseling($1, false)", [
      booked.session_id,
    ]);
    expect(rejected.status).toBe("cancelled");
    expect((await notificationsOf(t, g, "counseling_rejected")).length).toBe(1);
    const [{ booked: b }] = await t.sql<{ booked: string | null }>(
      `select booked_session_id as booked from public.counselor_slots where id = $1`,
      [slot],
    );
    expect(b).toBeNull();
  });

  it("settings 스위치가 none이면 노쇼가 있어도 바로 예약된다 (예외 상황 표 규칙)", async () => {
    const g = await grad(c1);
    for (const d of [1, 5]) {
      await call(t, c1, "mark_no_show($1)", [await pastSession(g, d)]);
    }
    await call(t, admin, "update_setting($1, $2)", [
      "counseling.no_show_rule",
      JSON.stringify("none"),
    ]);
    try {
      expect(
        (await call(t, g, "counseling_booking_options()")).approval_required,
      ).toBe(false);
      const slot = await makeSlot(t, c1, 100);
      expect(
        (await call(t, g, "book_counseling($1, $2)", [slot, "phone"])).status,
      ).toBe("booked");
    } finally {
      await call(t, admin, "update_setting($1, $2)", [
        "counseling.no_show_rule",
        JSON.stringify("approval"),
      ]);
    }
  });

  it("시작 전 예약은 노쇼로 기록할 수 없다", async () => {
    const g = await grad(c1);
    const slot = await makeSlot(t, c1, 110);
    const { session_id } = await call(t, g, "book_counseling($1, $2)", [
      slot,
      "phone",
    ]);
    await expect(call(t, c1, "mark_no_show($1)", [session_id])).rejects.toThrow(
      /invalid_state/,
    );
  });
});

describe("close_slot (예약이 있으면 사과 알림과 대체 슬롯 3개)", () => {
  it("예약된 슬롯을 닫으면 예약 취소, 졸업생에게 대체 슬롯 3개 안내", async () => {
    const c = await createStaff(
      t,
      "cb-close@example.test",
      "counselor",
      "상담사 닫기",
    );
    const g = await grad(c);
    const slot = await makeSlot(t, c, 48);
    const alts = [
      await makeSlot(t, c, 50),
      await makeSlot(t, c, 52),
      await makeSlot(t, c, 54),
      await makeSlot(t, c, 56),
    ];
    await makeSlot(t, c, 1); // 2시간 마감이 지나 대체 슬롯이 될 수 없음
    const { session_id } = await call(t, g, "book_counseling($1, $2)", [
      slot,
      "phone",
    ]);

    await expect(call(t, c2, "close_slot($1)", [slot])).rejects.toThrow(
      /forbidden/,
    );
    await expect(call(t, g, "close_slot($1)", [slot])).rejects.toThrow(
      /forbidden/,
    );

    const r = await call(t, c, "close_slot($1)", [slot]);
    expect(r.cancelled_session_id).toBe(session_id);
    expect(r.alternatives.map((a: { slot_id: string }) => a.slot_id)).toEqual(
      alts.slice(0, 3),
    );

    const [n] = await notificationsOf(
      t,
      g,
      "counseling_cancelled_by_counselor",
    );
    expect(n.target_id).toBe(session_id);
    expect(n.payload.alternatives.length).toBe(3);

    const [s] = await t.sql<{ status: string }>(
      `select status from public.counseling_sessions where id = $1`,
      [session_id],
    );
    expect(s.status).toBe("cancelled");
    const [sl] = await t.sql<{ closed: boolean; booked: string | null }>(
      `select closed_at is not null as closed, booked_session_id as booked from public.counselor_slots where id = $1`,
      [slot],
    );
    expect(sl).toEqual({ closed: true, booked: null });

    // 두 번 닫아도 같은 상태, 알림은 하나
    expect(
      (await call(t, c, "close_slot($1)", [slot])).cancelled_session_id,
    ).toBeNull();
    expect(
      (await notificationsOf(t, g, "counseling_cancelled_by_counselor")).length,
    ).toBe(1);
    // 닫힌 슬롯은 예약 불가
    await expect(
      call(t, g, "book_counseling($1, $2)", [slot, "phone"]),
    ).rejects.toThrow(/slot_taken/);
  });

  it("관리자도 슬롯을 닫을 수 있다", async () => {
    const slot = await makeSlot(t, c2, 120);
    expect(
      (await call(t, admin, "close_slot($1)", [slot])).closed_at,
    ).toBeTruthy();
  });
});
