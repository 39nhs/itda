import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  apply,
  appStatus,
  cancel,
  newAdmin,
  newGraduate,
  newGraduates,
  newProgram,
  notificationsOf,
  type ApplyResult,
} from "./apply-fixtures";

/** E8·E11 취소·대기 승격·확정·확정 마감·정원 변경·폐강·일정 중복 선택 */

let t: TestDb;
let admin: string;
beforeAll(async () => {
  t = await createTestDb();
  admin = await newAdmin(t);
});
afterAll(() => t.close());

async function confirm(
  uid: string,
  applicationId: string,
): Promise<ApplyResult> {
  const [row] = await t.asUser<{ r: ApplyResult }>(
    uid,
    `select public.confirm_selection($1) as r`,
    [applicationId],
  );
  return row.r;
}

/** 정원 n을 채우고 대기 m명을 세운다 */
async function filled(
  capacity: number,
  waiting: number,
  extra: Parameters<typeof newProgram>[1] = { selection: "first_come" },
) {
  const p = await newProgram(t, {
    ...extra,
    selection: "first_come",
    capacity,
  });
  const confirmed: { g: string; r: ApplyResult }[] = [];
  const waitlisted: { g: string; r: ApplyResult }[] = [];
  for (const g of await newGraduates(t, capacity))
    confirmed.push({ g, r: await apply(t, g, p) });
  for (const g of await newGraduates(t, waiting))
    waitlisted.push({ g, r: await apply(t, g, p) });
  return { p, confirmed, waitlisted };
}

describe("취소와 즉시 승격", () => {
  it("확정자가 취소하면 대기 1번이 바로 선발(확정 대기)되고 승격 알림 1건, 마감 임박 알림 2건이 예약된다", async () => {
    const { p, confirmed, waitlisted } = await filled(2, 2);
    const res = await cancel(t, confirmed[0].g, confirmed[0].r.application_id);
    expect(res).toMatchObject({
      status: "cancelled",
      late_cancel: false,
      penalized: false,
      reapply_allowed: true,
    });

    const promoted = await appStatus(t, waitlisted[0].r.application_id);
    expect(promoted.status).toBe("selected");
    expect(promoted.waitlist_no).toBeNull();
    expect(
      (await appStatus(t, waitlisted[1].r.application_id)).waitlist_no,
    ).toBe(1);

    const notes = await notificationsOf(
      t,
      waitlisted[0].g,
      "waitlist_promoted",
    );
    expect(notes.length).toBe(1);
    expect(notes[0].payload.confirm_due_at).toBeTruthy();
    const reminders = await notificationsOf(
      t,
      waitlisted[0].g,
      "confirm_due_soon",
    );
    expect(reminders.map((r) => r.payload.hours_before).sort()).toEqual([
      12, 2,
    ]);

    // 대기 2번 → 1번: 3번 이내로 올라왔으니 순번 변동 알림
    const moved = await notificationsOf(t, waitlisted[1].g, "waitlist_moved");
    expect(moved.map((m) => m.payload.waitlist_no)).toEqual([1]);

    // 취소 확인 알림과 이력, 분석 이벤트
    expect(
      (await notificationsOf(t, confirmed[0].g, "application_cancelled"))
        .length,
    ).toBe(1);
    const ev = await t.sql<{ to_status: string; reason: string | null }>(
      `select to_status, reason from public.application_events where application_id = $1 order by created_at`,
      [waitlisted[0].r.application_id],
    );
    expect(ev.map((e) => e.to_status)).toEqual(["waitlisted", "selected"]);
    expect(ev[1].reason).toBe("waitlist_promoted");
    const promotedEvents = await t.sql(
      `select 1 from public.events where name = 'waitlist_promoted' and props ->> 'program_id' = $1`,
      [p],
    );
    expect(promotedEvents.length).toBe(1);
  });

  it("취소를 두 번 보내도 결과가 같고 승격은 한 번만", async () => {
    const { p, confirmed } = await filled(1, 2);
    const a = await cancel(t, confirmed[0].g, confirmed[0].r.application_id);
    const b = await cancel(t, confirmed[0].g, confirmed[0].r.application_id);
    expect(b).toEqual(a);
    const sel = await t.sql(
      `select 1 from public.applications where program_id = $1 and status = 'selected'`,
      [p],
    );
    expect(sel.length).toBe(1);
  });

  it("대기자가 빠지면 뒤 순번이 당겨진다", async () => {
    const { waitlisted } = await filled(1, 3);
    await cancel(t, waitlisted[0].g, waitlisted[0].r.application_id);
    expect(
      (await appStatus(t, waitlisted[1].r.application_id)).waitlist_no,
    ).toBe(1);
    expect(
      (await appStatus(t, waitlisted[2].r.application_id)).waitlist_no,
    ).toBe(2);
  });

  it("스스로 취소한 신청은 신청 기간 안이면 다시 신청할 수 있다 (맨 뒤로)", async () => {
    const { p, confirmed, waitlisted } = await filled(1, 1);
    await cancel(t, confirmed[0].g, confirmed[0].r.application_id);
    const again = await apply(t, confirmed[0].g, p);
    expect(again.application_id).toBe(confirmed[0].r.application_id);
    expect(again.status).toBe("waitlisted");
    expect(again.waitlist_no).toBe(1);
    expect((await appStatus(t, waitlisted[0].r.application_id)).status).toBe(
      "selected",
    );
  });

  it("시작 3일 이내 취소는 늦은 취소, 2회 누적되면 신청 제한이 생기고 선발형이 막힌다", async () => {
    const g = await newGraduate(t);
    // 다음 선발형 회차 (제한 until 계산용)
    const nextSel = await newProgram(t, {
      selection: "selective",
      opens: "+2 days",
      closes: "+5 days",
    });
    const p1 = await newProgram(t, {
      selection: "first_come",
      starts: "+2 days",
      ends: "+2 days",
    });
    const p2 = await newProgram(t, {
      selection: "first_come",
      starts: "+50 days",
      ends: "+51 days",
      cancelDeadline: "-1 minute",
    });
    const r1 = await apply(t, g, p1);
    const c1 = await cancel(t, g, r1.application_id);
    expect(c1).toMatchObject({
      late_cancel: true,
      penalized: false,
      reapply_allowed: false,
    });
    const r2 = await apply(t, g, p2);
    const c2 = await cancel(t, g, r2.application_id);
    expect(c2).toMatchObject({ late_cancel: true, penalized: true });

    const [pen] = await t.sql<{ reason: string; until: Date }>(
      `select reason, until from public.penalties where graduate_id = $1`,
      [g],
    );
    expect(pen.reason).toBe("late_cancel");
    const [{ closes }] = await t.sql<{ closes: Date }>(
      `select apply_closes_at as closes from public.programs where id = $1`,
      [nextSel],
    );
    expect(pen.until.getTime()).toBe(closes.getTime());
    expect((await notificationsOf(t, g, "late_cancel_penalty")).length).toBe(1);

    const sel = await newProgram(t, { selection: "selective" });
    await expect(apply(t, g, sel)).rejects.toThrow(/penalized/);
    // 늦은 취소한 프로그램은 다시 신청해도 기존 결과(취소)
    expect((await apply(t, g, p1)).status).toBe("cancelled");
  });

  it("프로그램이 시작한 뒤에는 cancel_closed", async () => {
    const g = await newGraduate(t);
    const p = await newProgram(t, {
      selection: "first_come",
      starts: "+1 hour",
    });
    const r = await apply(t, g, p);
    await t.sql(
      `update public.programs set starts_at = now() - interval '1 minute', ends_at = null where id = $1`,
      [p],
    );
    await expect(cancel(t, g, r.application_id)).rejects.toThrow(
      /cancel_closed/,
    );
  });
});

describe("확정과 확정 마감", () => {
  it("승격된 자리를 확정하면 confirmed, 남은 마감 임박 알림은 거둔다", async () => {
    const { confirmed, waitlisted } = await filled(1, 1);
    await cancel(t, confirmed[0].g, confirmed[0].r.application_id);
    const w = waitlisted[0];
    const r = await confirm(w.g, w.r.application_id);
    expect(r.status).toBe("confirmed");
    expect(r.confirmed_at).toBeTruthy();
    expect(await confirm(w.g, w.r.application_id)).toEqual(r);
    const reminders = await notificationsOf(t, w.g, "confirm_due_soon");
    expect(reminders.every((n) => n.status === "skipped")).toBe(true);
    const ev = await t.sql(
      `select 1 from public.events where name = 'application_confirmed'`,
    );
    expect(ev.length).toBeGreaterThan(0);
  });

  it("확정 마감이 지나면 confirm_expired, expire_confirmations가 포기 처리하고 다음 대기자를 승격한다", async () => {
    const { p, confirmed, waitlisted } = await filled(1, 2);
    await cancel(t, confirmed[0].g, confirmed[0].r.application_id);
    const first = waitlisted[0];
    await t.sql(
      `update public.applications set confirm_due_at = now() - interval '1 minute' where id = $1`,
      [first.r.application_id],
    );
    await expect(confirm(first.g, first.r.application_id)).rejects.toThrow(
      /confirm_expired/,
    );

    // 클라이언트는 예약 작업을 부를 수 없다
    await expect(
      t.asUser(first.g, `select public.expire_confirmations()`),
    ).rejects.toThrow();
    const [{ n }] = await t.asService<{ n: number }>(
      `select public.expire_confirmations() as n`,
    );
    expect(n).toBe(1);
    expect((await appStatus(t, first.r.application_id)).status).toBe(
      "forfeited",
    );
    expect((await appStatus(t, waitlisted[1].r.application_id)).status).toBe(
      "selected",
    );
    expect((await notificationsOf(t, first.g, "confirm_expired")).length).toBe(
      1,
    );
    expect(
      (await notificationsOf(t, waitlisted[1].g, "waitlist_promoted")).length,
    ).toBe(1);
    await expect(confirm(first.g, first.r.application_id)).rejects.toThrow(
      /confirm_expired/,
    );

    // 다시 돌려도 바뀌는 것이 없다
    const [{ n: again }] = await t.asService<{ n: number }>(
      `select public.expire_confirmations() as n`,
    );
    expect(again).toBe(0);
    const sel = await t.sql(
      `select 1 from public.applications where program_id = $1 and status = 'selected'`,
      [p],
    );
    expect(sel.length).toBe(1);
  });
});

describe("정원 변경", () => {
  it("정원이 늘면 늘어난 만큼 대기자가 승격된다", async () => {
    const { p, waitlisted } = await filled(2, 3);
    await t.asUser(admin, `select public.upsert_program($1)`, [
      JSON.stringify({ id: p, capacity: 4 }),
    ]);
    expect((await appStatus(t, waitlisted[0].r.application_id)).status).toBe(
      "selected",
    );
    expect((await appStatus(t, waitlisted[1].r.application_id)).status).toBe(
      "selected",
    );
    const third = await appStatus(t, waitlisted[2].r.application_id);
    expect(third).toMatchObject({ status: "waitlisted", waitlist_no: 1 });
  });

  it("정원이 줄면 확정자는 유지되고 자리가 정원 밑으로 내려올 때까지 승격이 멈춘다", async () => {
    const { p, confirmed, waitlisted } = await filled(3, 1);
    await t.asUser(admin, `select public.upsert_program($1)`, [
      JSON.stringify({ id: p, capacity: 2 }),
    ]);
    const still = await t.sql(
      `select 1 from public.applications where program_id = $1 and status = 'confirmed'`,
      [p],
    );
    expect(still.length).toBe(3);

    await cancel(t, confirmed[0].g, confirmed[0].r.application_id); // 자리 2 = 정원 2
    expect((await appStatus(t, waitlisted[0].r.application_id)).status).toBe(
      "waitlisted",
    );
    await cancel(t, confirmed[1].g, confirmed[1].r.application_id); // 자리 1 < 정원 2
    expect((await appStatus(t, waitlisted[0].r.application_id)).status).toBe(
      "selected",
    );
  });
});

describe("폐강", () => {
  it("모든 진행 중 신청을 op_cancelled로 바꾸고 선발형 한도를 돌려주며, 신청자·대기자·담은 사람에게 알린다", async () => {
    const g = await newGraduate(t);
    const sel = [];
    for (let i = 0; i < 3; i += 1)
      sel.push(await newProgram(t, { selection: "selective" }));
    for (const p of sel) await apply(t, g, p);
    const wisher = await newGraduate(t);
    await t.sql(
      `insert into public.wishlists (graduate_id, program_id) values ($1, $2)`,
      [wisher, sel[0]],
    );

    const [{ r }] = await t.asUser<{ r: { affected: number; status: string } }>(
      admin,
      `select public.cancel_program($1, '기관 사정') as r`,
      [sel[0]],
    );
    expect(r).toMatchObject({ status: "cancelled", affected: 1 });
    const [app] = await t.sql<{ status: string }>(
      `select status from public.applications where program_id = $1 and graduate_id = $2`,
      [sel[0], g],
    );
    expect(app.status).toBe("op_cancelled");
    expect((await notificationsOf(t, g, "program_cancelled")).length).toBe(1);
    expect((await notificationsOf(t, wisher, "program_cancelled")).length).toBe(
      1,
    );

    // 한도 복구: 선발형 4번째를 신청할 수 있다
    const fourth = await newProgram(t, { selection: "selective" });
    expect((await apply(t, g, fourth)).status).toBe("submitted");

    // 다시 불러도 그대로
    const [{ r: again }] = await t.asUser<{ r: { affected: number } }>(
      admin,
      `select public.cancel_program($1) as r`,
      [sel[0]],
    );
    expect(again.affected).toBe(0);
  });

  it("폐강하면 대기자도 op_cancelled이고 승격하지 않는다", async () => {
    const { p, waitlisted } = await filled(1, 1);
    await t.asUser(admin, `select public.cancel_program($1)`, [p]);
    expect((await appStatus(t, waitlisted[0].r.application_id)).status).toBe(
      "op_cancelled",
    );
  });
});

describe("일정 중복", () => {
  it("승격 대상이 겹치는 프로그램을 확정했으면 건너뛰고 다음 대기자를 승격, 본인에게 선택 요청", async () => {
    const other = await newProgram(t, {
      selection: "first_come",
      capacity: 5,
      starts: "+60 days",
      ends: "+62 days",
    });
    const { p, confirmed, waitlisted } = await filled(1, 2, {
      selection: "first_come",
      starts: "+61 days",
      ends: "+63 days",
    });
    const x = waitlisted[0];
    // x는 대기 중에 겹치는 다른 프로그램을 확정
    expect((await apply(t, x.g, other)).status).toBe("confirmed");

    await cancel(t, confirmed[0].g, confirmed[0].r.application_id);
    expect((await appStatus(t, x.r.application_id)).status).toBe("waitlisted");
    expect((await appStatus(t, waitlisted[1].r.application_id)).status).toBe(
      "selected",
    );
    const ask = await notificationsOf(t, x.g, "schedule_conflict_choice");
    expect(ask.length).toBe(1);
    expect(ask[0].payload.program_id).toBe(p);
  });

  it("confirm_selection은 확정한 다른 프로그램과 겹치면 schedule_conflict, choose_between으로 하나를 고른다", async () => {
    const g = await newGraduate(t);
    const a = await newProgram(t, {
      selection: "first_come",
      starts: "+70 days",
      ends: "+72 days",
    });
    const { confirmed, waitlisted } = await filled(1, 1, {
      selection: "first_come",
      starts: "+71 days",
      ends: "+73 days",
    });
    // g가 b의 대기자가 되도록 하려고, 대기자를 g로 바꾼다: 기존 대기자는 빼고 g를 넣는다
    await cancel(t, waitlisted[0].g, waitlisted[0].r.application_id);
    const bId = confirmed[0].r.program_id;
    const gb = await apply(t, g, bId);
    expect(gb.status).toBe("waitlisted");
    // 아직 b 자리가 차 있으니 a를 확정
    const ga = await apply(t, g, a);
    expect(ga.status).toBe("confirmed");
    // b의 확정자가 빠지면 g는 겹쳐서 건너뛰어진다 (다른 대기자가 없으니 자리는 빈 채로)
    await cancel(t, confirmed[0].g, confirmed[0].r.application_id);
    expect((await appStatus(t, gb.application_id)).status).toBe("waitlisted");

    // g가 b를 고르면 a를 취소하고 b로 승격·확정
    const [{ r }] = await t.asUser<{
      r: { keep: ApplyResult; drop: ApplyResult };
    }>(g, `select public.choose_between($1, $2) as r`, [
      gb.application_id,
      ga.application_id,
    ]);
    expect(r.keep.status).toBe("confirmed");
    expect(r.drop.status).toBe("cancelled");
    // 같은 선택을 다시 보내도 결과가 같다
    const [{ r: again }] = await t.asUser<{
      r: { keep: ApplyResult; drop: ApplyResult };
    }>(g, `select public.choose_between($1, $2) as r`, [
      gb.application_id,
      ga.application_id,
    ]);
    expect(again.keep).toEqual(r.keep);
    expect(again.drop.status).toBe("cancelled");
  });

  it("선발된 자리와 확정한 자리가 겹치면 choose_between이 선발 자리를 포기(forfeited)하거나 확정한다", async () => {
    const g = await newGraduate(t);
    const keepP = await newProgram(t, {
      selection: "first_come",
      starts: "+80 days",
      ends: "+82 days",
    });
    const keep = await apply(t, g, keepP);
    const selP = await newProgram(t, {
      selection: "selective",
      starts: "+81 days",
      ends: "+83 days",
    });
    const s = await apply(t, g, selP);
    // E12 publish_results를 흉내: 선발 + 확정 마감
    await t.sql(
      `update public.applications set status = 'selected', decided_at = now(), confirm_due_at = now() + interval '48 hours' where id = $1`,
      [s.application_id],
    );
    await expect(confirm(g, s.application_id)).rejects.toThrow(
      /schedule_conflict/,
    );
    const [{ r }] = await t.asUser<{
      r: { keep: ApplyResult; drop: ApplyResult };
    }>(g, `select public.choose_between($1, $2) as r`, [
      keep.application_id,
      s.application_id,
    ]);
    expect(r.keep.status).toBe("confirmed");
    expect(r.drop.status).toBe("forfeited");
  });
});

describe("권한: 본인 신청만", () => {
  it("다른 졸업생의 신청은 보이지 않고 취소·확정·선택할 수 없다", async () => {
    const { confirmed } = await filled(1, 0);
    const owner = confirmed[0];
    const other = await newGraduate(t);
    const seen = await t.asUser(
      other,
      `select * from public.applications where id = $1`,
      [owner.r.application_id],
    );
    expect(seen).toEqual([]);
    const evs = await t.asUser(
      other,
      `select * from public.application_events where application_id = $1`,
      [owner.r.application_id],
    );
    expect(evs).toEqual([]);
    await expect(cancel(t, other, owner.r.application_id)).rejects.toThrow(
      /forbidden/,
    );
    await expect(confirm(other, owner.r.application_id)).rejects.toThrow(
      /forbidden/,
    );
    expect((await appStatus(t, owner.r.application_id)).status).toBe(
      "confirmed",
    );
    // 본인은 보인다
    const mine = await t.asUser(
      owner.g,
      `select * from public.applications where id = $1`,
      [owner.r.application_id],
    );
    expect(mine.length).toBe(1);
  });

  it("졸업생은 신청 행을 직접 고칠 수 없다", async () => {
    const { confirmed } = await filled(1, 0);
    const owner = confirmed[0];
    await expect(
      t.asUser(
        owner.g,
        `update public.applications set status = 'selected' where id = $1`,
        [owner.r.application_id],
      ),
    ).rejects.toThrow();
    await expect(
      t.asUser(
        owner.g,
        `insert into public.wishlists (graduate_id, program_id) values ($1, $2)`,
        [owner.g, owner.r.program_id],
      ),
    ).rejects.toThrow();
  });

  it("promote_waitlist는 관리자·운영 상담사만", async () => {
    const { p, waitlisted } = await filled(1, 1);
    await expect(
      t.asUser(waitlisted[0].g, `select public.promote_waitlist($1)`, [p]),
    ).rejects.toThrow(/forbidden/);
    const [{ r }] = await t.asUser<{ r: { promoted: string[] } }>(
      admin,
      `select public.promote_waitlist($1) as r`,
      [p],
    );
    expect(r.promoted).toEqual([]);
  });
});
