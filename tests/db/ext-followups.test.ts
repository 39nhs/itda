import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { createGraduate, createStaff } from "./fixtures";
import { call, notificationsOf } from "./staff-fixtures";

/** X4 취업 후 사후관리: 1·3·6개월 예약, 응답·위험 신호, 퇴사·끄기, 6개월 뒤 종결, 취업 유지율. 데이터는 모두 가상이다. */

let t: TestDb;
let admin: string;
let c1: string;
let c2: string;
let seq = 0;

async function grad(counselorId: string | null = c1) {
  seq += 1;
  const id = await createGraduate(t, {
    email: `fu-${seq}@example.test`,
    name: `가상 사후${seq}`,
    studentNo: `FU${String(seq).padStart(6, "0")}`,
    dept: "가상학과",
    counselorId,
  });
  await t.sql(
    `update public.graduates set status = 'pending_employment' where user_id = $1`,
    [id],
  );
  return id;
}

/** startDaysAgo일 전 입사, verifiedDaysAgo일 전 확인 (확인은 update로 해서 트리거가 돈다) */
async function employ(g: string, startDaysAgo: number, verifiedDaysAgo = 0) {
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.employments (graduate_id, company, job_title, start_date)
     values ($1, '가상회사', '가상 직무', (now() - make_interval(days => $2))::date) returning id`,
    [g, startDaysAgo],
  );
  await t.sql(
    `update public.employments set verified_at = now() - make_interval(days => $2), verified_by = $3 where id = $1`,
    [id, verifiedDaysAgo, c1],
  );
  await t.sql(
    `update public.graduates set status = 'employed' where user_id = $1`,
    [g],
  );
  return id;
}

async function followups(g: string) {
  return t.sql<{
    id: string;
    milestone: number;
    due_at: Date;
    cancelled_at: Date | null;
    cancel_reason: string | null;
  }>(
    `select id, milestone, due_at, cancelled_at, cancel_reason from public.followups where graduate_id = $1 order by milestone`,
    [g],
  );
}

async function statusOf(g: string) {
  const [r] = await t.sql<{ status: string }>(
    `select status from public.graduates where user_id = $1`,
    [g],
  );
  return r.status;
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "fu-admin@example.test", "admin", "관리자");
  c1 = await createStaff(t, "fu-c1@example.test", "counselor", "상담사 하나");
  c2 = await createStaff(t, "fu-c2@example.test", "counselor", "상담사 두리");
});
afterAll(() => t.close());

describe("취업 확인 → 1·3·6개월 예약", () => {
  it("입사일 기준 세 시점과 알림(followup_due)을 예약한다. 알림 시각은 한국 10:00", async () => {
    const g = await grad();
    await employ(g, 0);
    const rows = await followups(g);
    expect(rows.map((r) => r.milestone)).toEqual([1, 3, 6]);
    const ns = (await notificationsOf(t, g, "followup_due")).sort(
      (a, b) => a.scheduled_at.getTime() - b.scheduled_at.getTime(),
    );
    expect(ns).toHaveLength(3);
    for (const n of ns) {
      expect(n.status).toBe("pending");
      expect(n.scheduled_at.getUTCHours()).toBe(1); // 10:00 KST
    }
    expect(ns[0].payload.milestone).toBe(1);
  });

  it("늦게 확인해서 응답 기한이 지난 시점은 만들지 않고, 지난 시점은 바로 보낸다", async () => {
    const g = await grad();
    await employ(g, 40); // 1개월은 기한 안(지났지만 30일 안), 3·6개월은 앞으로
    const rows = await followups(g);
    expect(rows.map((r) => r.milestone)).toEqual([1, 3, 6]);
    const g2 = await grad();
    await employ(g2, 70); // 1개월 기한 지남
    expect((await followups(g2)).map((r) => r.milestone)).toEqual([3, 6]);
    const [n] = (await notificationsOf(t, g, "followup_due")).filter(
      (x) => x.payload.milestone === 1,
    );
    expect(n.scheduled_at.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });
});

describe("응답", () => {
  it("2문항 + 3개월 필요한 도움. 위험 신호면 담당 상담사 할 일, followup_answered 이벤트", async () => {
    const g = await grad();
    await employ(g, 95);
    const [f3] = (await followups(g)).filter((r) => r.milestone === 3);
    await expect(
      call(t, g, "submit_followup($1, $2, $3)", [f3.id, 4, "yes"]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, g, "submit_followup($1, $2, $3, $4)", [f3.id, 6, "yes", "none"]),
    ).rejects.toThrow(/invalid_input/);
    const other = await grad();
    await expect(
      call(t, other, "submit_followup($1, $2, $3, $4)", [
        f3.id,
        4,
        "yes",
        "none",
      ]),
    ).rejects.toThrow(/not_found/);
    const [f6] = (await followups(g)).filter((r) => r.milestone === 6);
    await expect(
      call(t, g, "submit_followup($1, $2, $3, $4, $5)", [
        f6.id,
        4,
        "yes",
        null,
        true,
      ]),
    ).rejects.toThrow(/followup_closed/);

    const r = await call(t, g, "submit_followup($1, $2, $3, $4)", [
      f3.id,
      2,
      "considering",
      "job_change",
    ]);
    expect(r).toMatchObject({
      counselor_will_contact: true,
      next: "job_change_counsel",
      closed: false,
    });
    const tasks = await t.sql<{ counselor_id: string; kind: string }>(
      `select counselor_id, kind from public.counselor_tasks where target_id = $1 and done_at is null`,
      [f3.id],
    );
    expect(tasks).toEqual([{ counselor_id: c1, kind: "followup_risk" }]);
    const again = await call(t, g, "submit_followup($1, $2, $3, $4)", [
      f3.id,
      5,
      "yes",
      "none",
    ]);
    expect(again.answered_at).toBe(r.answered_at);
    const [ev] = await t.sql<{ props: { milestone: number } }>(
      `select props from public.events where name = 'followup_answered' and graduate_hash = public.graduate_hash($1)`,
      [g],
    );
    expect(ev.props).toEqual({ milestone: 3 });
    const [n] = (await notificationsOf(t, g, "followup_due")).filter(
      (x) => x.payload.milestone === 3,
    );
    expect(n.status).toBe("skipped");

    // 담당 상담사·관리자는 응답을 보고, 다른 상담사는 못 본다
    const mine = await t.asUser<{
      r: { followup_id: string; risk: boolean }[];
    }>(c1, `select public.staff_followups(true) as r`);
    expect(mine[0].r).toEqual([
      expect.objectContaining({ followup_id: f3.id, risk: true }),
    ]);
    const others = await t.asUser<{ r: unknown[] }>(
      c2,
      `select public.staff_followups() as r`,
    );
    expect(others[0].r).toEqual([]);
    expect(
      await t.asUser(c2, `select 1 from public.followups where id = $1`, [
        f3.id,
      ]),
    ).toHaveLength(0);
    expect(
      await t.asUser(admin, `select 1 from public.followups where id = $1`, [
        f3.id,
      ]),
    ).toHaveLength(1);
    await expect(call(t, g, "staff_followups()")).rejects.toThrow(/forbidden/);
  });

  it('"아니오"도 위험 신호다', async () => {
    const g = await grad();
    await employ(g, 35);
    const [f1] = await followups(g);
    const r = await call(t, g, "submit_followup($1, $2, $3)", [f1.id, 5, "no"]);
    expect(r.counselor_will_contact).toBe(true);
  });
});

describe("6개월 뒤 종결", () => {
  it("update_lifecycle은 6개월 사후관리가 남아 있으면 종결을 미루고, 6개월 응답(위험 신호 없음)으로 종결된다", async () => {
    const g = await grad();
    await employ(g, 186, 190); // 확인 6개월이 지났고, 입사 6개월 시점은 기한 안
    expect((await followups(g)).map((r) => r.milestone)).toEqual([6]);
    await t.sql(`select public.update_lifecycle(now())`);
    expect(await statusOf(g)).toBe("employed");

    const [f6] = await followups(g);
    await expect(
      call(t, g, "submit_followup($1, $2, $3)", [f6.id, 4, "yes"]),
    ).rejects.toThrow(/invalid_input/);
    const r = await call(t, g, "submit_followup($1, $2, $3, $4, $5)", [
      f6.id,
      4,
      "yes",
      null,
      true,
    ]);
    expect(r).toMatchObject({
      next: "mentor_guide",
      closed: true,
      counselor_will_contact: false,
    });
    expect(await statusOf(g)).toBe("closed");
  });

  it("6개월 응답이 위험 신호면 상담사가 할 일을 마칠 때까지 종결하지 않는다", async () => {
    const g = await grad();
    await employ(g, 186, 190);
    const [f6] = await followups(g);
    const r = await call(t, g, "submit_followup($1, $2, $3, $4, $5)", [
      f6.id,
      1,
      "considering",
      null,
      false,
    ]);
    expect(r.closed).toBe(false);
    await t.sql(`select public.update_lifecycle(now())`);
    expect(await statusOf(g)).toBe("employed");
    const [task] = await t.sql<{ id: string }>(
      `select id from public.counselor_tasks where target_id = $1`,
      [f6.id],
    );
    await call(t, c1, "complete_task($1)", [task.id]);
    await t.sql(`select public.update_lifecycle(now())`);
    expect(await statusOf(g)).toBe("closed");
  });

  it("본인의 연락 거부 종결은 막지 않는다", async () => {
    const g = await grad();
    await employ(g, 10);
    await call(t, g, "refuse_contact()");
    expect(await statusOf(g)).toBe("closed");
  });
});

describe("퇴사 입력·끄기", () => {
  it("퇴사를 입력하면 남은 사후관리를 멈추고 알림을 건너뛴다 (상태는 활동 중)", async () => {
    const g = await grad();
    const e = await employ(g, 10);
    await call(t, g, "report_resignation($1, $2, $3)", [
      e,
      new Date().toISOString().slice(0, 10),
      null,
    ]);
    expect(await statusOf(g)).toBe("active");
    const rows = await followups(g);
    expect(rows.every((r) => r.cancel_reason === "resigned")).toBe(true);
    const ns = await notificationsOf(t, g, "followup_due");
    expect(ns.every((n) => n.status === "skipped")).toBe(true);
    const mine = await call(t, g, "my_followups()");
    expect(mine).toMatchObject({ employment: null, items: [] });
  });

  it("끄면 멈추고, 다시 켜면 이어서 예약한다. 같은 값을 두 번 보내도 같다", async () => {
    const g = await grad();
    await employ(g, 10);
    expect(await call(t, g, "set_followup_enabled($1)", [false])).toEqual({
      enabled: false,
    });
    await call(t, g, "set_followup_enabled($1)", [false]);
    let ns = await notificationsOf(t, g, "followup_due");
    expect(ns.every((n) => n.status === "skipped")).toBe(true);
    let mine = await call(t, g, "my_followups()");
    expect(mine.enabled).toBe(false);
    expect(
      mine.items.every((i: { state: string }) => i.state === "stopped"),
    ).toBe(true);

    expect(await call(t, g, "set_followup_enabled($1)", [true])).toEqual({
      enabled: true,
    });
    ns = await notificationsOf(t, g, "followup_due");
    expect(ns).toHaveLength(3);
    expect(ns.every((n) => n.status === "pending")).toBe(true);
    mine = await call(t, g, "my_followups()");
    expect(mine.items.map((i: { state: string }) => i.state)).toEqual([
      "upcoming",
      "upcoming",
      "upcoming",
    ]);
  });

  it("꺼 둔 상태에서 취업이 확인되면 알림을 예약하지 않고, 종결을 미루지도 않는다", async () => {
    const g = await grad();
    await call(t, g, "set_followup_enabled($1)", [false]);
    await employ(g, 186, 190);
    expect(await notificationsOf(t, g, "followup_due")).toHaveLength(0);
    await t.sql(`select public.update_lifecycle(now())`);
    expect(await statusOf(g)).toBe("closed");
  });
});

describe("취업 유지율 (6개월 유지 비율)", () => {
  it("6개월 시점이 기간 안인 확인된 취업 중 그때까지 다닌 비율. 5명 미만은 가린다", async () => {
    const before = await call(t, c1, "stats_followup_retention($1, $2)", [
      new Date(Date.now() - 400 * 86400000).toISOString(),
      new Date(Date.now() - 300 * 86400000).toISOString(),
    ]);
    expect(before.months).toBe(6);

    for (let i = 0; i < 6; i += 1) {
      const g = await grad();
      await t.sql(
        `insert into public.employments (graduate_id, company, start_date, verified_at, end_date)
         values ($1, '가상회사', (now() - interval '550 days')::date, now() - interval '540 days',
                 case when $2 then (now() - interval '500 days')::date end)`,
        [g, i === 0],
      );
    }
    const r = await call(t, c1, "stats_followup_retention($1, $2)", [
      new Date(Date.now() - 400 * 86400000).toISOString(),
      new Date(Date.now() - 300 * 86400000).toISOString(),
    ]);
    expect(r).toMatchObject({ cohort: 6, retained: 5, rate: 83.3 });
    await expect(
      call(t, await grad(), "stats_followup_retention($1, $2)", [
        new Date(0).toISOString(),
        new Date().toISOString(),
      ]),
    ).rejects.toThrow(/forbidden/);
  });
});
