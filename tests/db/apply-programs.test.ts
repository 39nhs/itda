import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  apply,
  newAdmin,
  newCounselor,
  newGraduate,
  newGraduates,
  newProgram,
  notificationsOf,
} from "./apply-fixtures";

/** E6 프로그램 관리, E7 관심 담기, E9 경쟁률 뷰 */

let t: TestDb;
let admin: string;
beforeAll(async () => {
  t = await createTestDb();
  admin = await newAdmin(t);
});
afterAll(() => t.close());

type Program = {
  id: string;
  status: string;
  capacity: number;
  title: string;
  series_id: string | null;
  apply_opens_at: string;
  apply_closes_at: string;
  confirm_hours: number;
};

const day = 24 * 60 * 60 * 1000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

function programData(over: Record<string, unknown> = {}) {
  return {
    type: "camp",
    title: "가상 취업캠프",
    selection_type: "first_come",
    capacity: 30,
    apply_opens_at: at(10 * day),
    apply_closes_at: at(12 * day),
    starts_at: at(20 * day),
    ends_at: at(21 * day),
    job_tags: ["marketing"],
    eligibility: { grad_within_months: 24 },
    ...over,
  };
}

async function upsert(
  uid: string,
  data: Record<string, unknown>,
): Promise<Program> {
  const [row] = await t.asUser<{ r: Program }>(
    uid,
    `select public.upsert_program($1) as r`,
    [JSON.stringify(data)],
  );
  return row.r;
}

async function toggle(uid: string, programId: string) {
  const [row] = await t.asUser<{ r: { wished: boolean; wish_count: number } }>(
    uid,
    `select public.toggle_wishlist($1) as r`,
    [programId],
  );
  return row.r;
}

describe("upsert_program", () => {
  it("관리자가 등록하면 확정 시간은 settings 기본값(48), 감사 로그가 남는다", async () => {
    const p = await upsert(admin, programData());
    expect(p.status).toBe("active");
    expect(p.confirm_hours).toBe(48);
    const logs = await t.sql(
      `select 1 from public.audit_logs where action = 'program_create' and target_id = $1`,
      [p.id],
    );
    expect(logs.length).toBe(1);
  });

  it("졸업생·상담사는 등록할 수 없다 (RPC와 직접 insert 모두)", async () => {
    const g = await newGraduate(t);
    const c = await newCounselor(t);
    await expect(upsert(g, programData())).rejects.toThrow(/forbidden/);
    await expect(upsert(c, programData())).rejects.toThrow(/forbidden/);
    await expect(
      t.asUser(
        g,
        `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
         values ('camp', '몰래', 'first_come', 1, now() + interval '8 days', now() + interval '9 days')`,
      ),
    ).rejects.toThrow();
  });

  it("오픈 7일 전까지만 등록할 수 있다", async () => {
    await expect(
      upsert(admin, programData({ apply_opens_at: at(6 * day) })),
    ).rejects.toThrow(/register_too_late/);
  });

  it("선발형끼리는 오픈 시각이 30분 이상 떨어져야 한다", async () => {
    const opens = 30 * day;
    await upsert(
      admin,
      programData({
        selection_type: "selective",
        type: "internship",
        apply_opens_at: at(opens),
        apply_closes_at: at(opens + day),
      }),
    );
    await expect(
      upsert(
        admin,
        programData({
          selection_type: "selective",
          type: "internship",
          apply_opens_at: at(opens + 20 * 60 * 1000),
          apply_closes_at: at(opens + day),
        }),
      ),
    ).rejects.toThrow(/open_time_conflict/);
    // 선착순은 상관없고, 30분 뒤 선발형은 된다
    await upsert(
      admin,
      programData({
        apply_opens_at: at(opens + 10 * 60 * 1000),
        apply_closes_at: at(opens + day),
      }),
    );
    await upsert(
      admin,
      programData({
        selection_type: "selective",
        type: "internship",
        apply_opens_at: at(opens + 30 * 60 * 1000),
        apply_closes_at: at(opens + day),
      }),
    );
  });

  it("잘못된 값은 invalid_input", async () => {
    await expect(upsert(admin, programData({ capacity: 0 }))).rejects.toThrow(
      /invalid_input/,
    );
    await expect(
      upsert(admin, programData({ apply_closes_at: at(9 * day) })),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      upsert(admin, programData({ selection_type: "lottery" })),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      upsert(admin, programData({ apply_opens_at: "not a date" })),
    ).rejects.toThrow(/invalid_input/);
  });

  it("운영 상담사는 자기 프로그램만 수정할 수 있다", async () => {
    const p = await upsert(admin, programData());
    const op = await newCounselor(t);
    const otherC = await newCounselor(t);
    await t.sql(
      `insert into public.program_operators (program_id, counselor_id) values ($1, $2)`,
      [p.id, op],
    );
    const updated = await upsert(op, { id: p.id, title: "바뀐 제목" });
    expect(updated.title).toBe("바뀐 제목");
    await expect(
      upsert(otherC, { id: p.id, title: "남의 것" }),
    ).rejects.toThrow(/forbidden/);
    // 운영 상담사도 일시 중지는 할 수 있고 폐강은 관리자만
    await t.asUser(op, `select public.pause_program($1)`, [p.id]);
    await expect(
      t.asUser(op, `select public.cancel_program($1)`, [p.id]),
    ).rejects.toThrow(/forbidden/);
  });

  it("오픈 후에는 마감 연장만 허용하고, 일정이 바뀌면 신청자·담은 사람에게 변경 알림", async () => {
    const p = await newProgram(t, {
      selection: "first_come",
      opens: "-1 hour",
      closes: "+1 day",
    });
    const [applicant, wisher] = await newGraduates(t, 2);
    await apply(t, applicant, p);
    await t.sql(
      `insert into public.wishlists (graduate_id, program_id) values ($1, $2)`,
      [wisher, p],
    );

    await expect(
      upsert(admin, { id: p, apply_opens_at: at(day / 4) }),
    ).rejects.toThrow(/invalid_change/);
    await expect(
      upsert(admin, { id: p, apply_closes_at: at(day / 2) }),
    ).rejects.toThrow(/invalid_change/);
    const extended = await upsert(admin, {
      id: p,
      apply_closes_at: at(3 * day),
    });
    expect(new Date(extended.apply_closes_at).getTime()).toBeGreaterThan(
      Date.now() + 2 * day,
    );

    for (const g of [applicant, wisher]) {
      const n = await notificationsOf(t, g, "program_changed");
      expect(n.length, g).toBe(1);
      expect(Object.keys(n[0].payload.changes as object)).toEqual([
        "apply_closes_at",
      ]);
    }
    // 같은 값으로 다시 보내면 아무 일도 없다
    await upsert(admin, { id: p, apply_closes_at: extended.apply_closes_at });
    expect(
      (await notificationsOf(t, applicant, "program_changed")).length,
    ).toBe(1);
  });

  it("pause_program: 중지하면 신청이 paused로 거절되고 재개하면 받는다", async () => {
    const p = await newProgram(t, { selection: "first_come" });
    const g = await newGraduate(t);
    const [{ r }] = await t.asUser<{ r: { status: string } }>(
      admin,
      `select public.pause_program($1) as r`,
      [p],
    );
    expect(r.status).toBe("paused");
    await expect(apply(t, g, p)).rejects.toThrow(/paused/);
    await t.asUser(admin, `select public.pause_program($1, false)`, [p]);
    expect((await apply(t, g, p)).status).toBe("confirmed");
  });
});

describe("clone_program과 다음 회차 안내", () => {
  it("지난 회차를 날짜만 바꿔 복제하고, 다음 회차 알림을 신청한 사람에게 알린다", async () => {
    const src = await newProgram(t, {
      selection: "first_come",
      capacity: 1,
      waitlistLimit: 0,
      title: "가상 부트캠프 1기",
    });
    const [a, b] = await newGraduates(t, 2);
    await apply(t, a, src);
    await expect(apply(t, b, src)).rejects.toThrow(/waitlist_full/);
    await t.asUser(b, `select public.request_next_round_alert($1)`, [src]);

    const g = await newGraduate(t);
    await expect(
      t.asUser(g, `select public.clone_program($1, $2)`, [
        src,
        JSON.stringify({
          apply_opens_at: at(10 * day),
          apply_closes_at: at(11 * day),
        }),
      ]),
    ).rejects.toThrow(/forbidden/);

    const [{ r }] = await t.asUser<{ r: Program }>(
      admin,
      `select public.clone_program($1, $2) as r`,
      [
        src,
        JSON.stringify({
          title: "가상 부트캠프 2기",
          apply_opens_at: at(10 * day),
          apply_closes_at: at(11 * day),
        }),
      ],
    );
    expect(r.id).not.toBe(src);
    expect(r.series_id).toBe(src);
    expect(r.capacity).toBe(1);
    expect(r.title).toBe("가상 부트캠프 2기");

    const n = await notificationsOf(t, b, "next_round_open");
    expect(n.length).toBe(1);
    expect(n[0].target_id).toBe(r.id);
    const [alert] = await t.sql<{ notified_program_id: string }>(
      `select notified_program_id from public.next_round_alerts where graduate_id = $1`,
      [b],
    );
    expect(alert.notified_program_id).toBe(r.id);
  });
});

describe("toggle_wishlist", () => {
  it("담고 빼고, 담으면 오픈 24시간·30분 전 예고가 예약되고 빼면 거둔다", async () => {
    const p = await newProgram(t, {
      selection: "first_come",
      opens: "+3 days",
      closes: "+4 days",
    });
    const g = await newGraduate(t);
    expect(await toggle(g, p)).toMatchObject({ wished: true, wish_count: 1 });
    let n = await notificationsOf(t, g, "apply_open_soon");
    expect(
      n
        .map((x) => x.payload.minutes_before)
        .sort((x, y) => Number(x) - Number(y)),
    ).toEqual([30, 1440]);
    expect(n.every((x) => x.status === "pending")).toBe(true);
    const ev = await t.sql(
      `select 1 from public.events where name = 'wishlist_added' and props ->> 'program_id' = $1`,
      [p],
    );
    expect(ev.length).toBe(1);

    expect(await toggle(g, p)).toMatchObject({ wished: false, wish_count: 0 });
    n = await notificationsOf(t, g, "apply_open_soon");
    expect(n.every((x) => x.status === "skipped")).toBe(true);
    // 다시 담으면 예고가 되살아난다
    await toggle(g, p);
    n = await notificationsOf(t, g, "apply_open_soon");
    expect(n.length).toBe(2);
    expect(n.every((x) => x.status === "pending")).toBe(true);
  });

  it("오픈 시각이 바뀌면 오픈 예고도 다시 예약된다", async () => {
    const p = await newProgram(t, {
      selection: "first_come",
      opens: "+3 days",
      closes: "+4 days",
    });
    const g = await newGraduate(t);
    await toggle(g, p);
    const newOpen = Date.now() + 2 * day;
    await upsert(admin, {
      id: p,
      apply_opens_at: new Date(newOpen).toISOString(),
    });
    const n = await notificationsOf(t, g, "apply_open_soon");
    const d30 = n.find((x) => x.payload.minutes_before === 30)!;
    expect(
      Math.abs(
        new Date(d30.scheduled_at).getTime() - (newOpen - 30 * 60 * 1000),
      ),
    ).toBeLessThan(1000);
    expect((await notificationsOf(t, g, "program_changed")).length).toBe(1);
  });

  it("담기는 10개까지 (wishlist_full), 자격 미달은 not_eligible", async () => {
    const g = await newGraduate(t, { gradDate: "2018-02-20" });
    for (let i = 0; i < 10; i += 1) {
      const p = await newProgram(t, {
        selection: "first_come",
        opens: "+3 days",
        closes: "+4 days",
      });
      await toggle(g, p);
    }
    const eleventh = await newProgram(t, {
      selection: "first_come",
      opens: "+3 days",
      closes: "+4 days",
    });
    await expect(toggle(g, eleventh)).rejects.toThrow(/wishlist_full/);
    const g2 = await newGraduate(t, { gradDate: "2018-02-20" });
    const strict = await newProgram(t, {
      selection: "first_come",
      eligibility: { grad_within_months: 24 },
    });
    await expect(toggle(g2, strict)).rejects.toThrow(/not_eligible/);
  });

  it("관심 담기 기간 전이면 not_open, 마감 뒤면 closed", async () => {
    const g = await newGraduate(t);
    const early = await newProgram(t, {
      selection: "first_come",
      wishOpens: "+1 day",
      opens: "+3 days",
      closes: "+4 days",
    });
    await expect(toggle(g, early)).rejects.toThrow(/not_open/);
    const late = await newProgram(t, {
      selection: "first_come",
      opens: "-2 days",
      closes: "-1 day",
      starts: "+1 day",
      ends: "+2 days",
    });
    await expect(toggle(g, late)).rejects.toThrow(/closed/);
  });
});

describe("program_stats", () => {
  it("경쟁률 표시에 필요한 값: 신청·정원·남은 자리·대기·예상 경쟁률·대기 한도·지난 회차 경쟁률과 커트라인", async () => {
    // 지난 회차: 정원 2, 신청 5, 선발 점수 80·70 (대기에서 승격된 60은 커트라인에서 뺀다)
    const prev = await newProgram(t, {
      selection: "selective",
      capacity: 2,
      opens: "-30 days",
      closes: "-29 days",
      starts: "-20 days",
      ends: "-19 days",
    });
    const gs = await newGraduates(t, 5);
    const scores = [80, 70, 60, 50, 40];
    const statuses = [
      "confirmed",
      "completed",
      "selected",
      "rejected",
      "rejected",
    ];
    for (let i = 0; i < 5; i += 1) {
      const [{ id }] = await t.sql<{ id: string }>(
        `insert into public.applications (program_id, graduate_id, status, score) values ($1, $2, $3, $4) returning id`,
        [prev, gs[i], statuses[i], scores[i]],
      );
      if (i === 2) {
        await t.sql(
          `insert into public.application_events (application_id, from_status, to_status) values ($1, 'waitlisted', 'selected')`,
          [id],
        );
      }
    }
    const cur = await newProgram(t, {
      selection: "first_come",
      capacity: 2,
      waitlistLimit: 3,
      seriesId: prev,
    });
    for (const g of await newGraduates(t, 3)) await apply(t, g, cur);
    await t.sql(
      `insert into public.wishlists (graduate_id, program_id) select graduate_id, $1 from public.applications where program_id = $1`,
      [cur],
    );

    const g = await newGraduate(t);
    const [s] = await t.asUser<Record<string, unknown>>(
      g,
      `select * from public.program_stats where program_id = $1`,
      [cur],
    );
    expect(s).toMatchObject({
      applied_count: 3,
      confirmed_count: 2,
      waitlist_count: 1,
      capacity: 2,
      remaining: 0,
      wish_count: 3,
      waitlist_remaining: 2,
      series_id: prev,
      prev_program_id: prev,
    });
    expect(Number(s.ratio)).toBe(1.5);
    expect(Number(s.expected_ratio)).toBe(1.5);
    expect(Number(s.prev_ratio)).toBe(2.5);
    expect(Number(s.prev_cutoff_score)).toBe(70);
  });

  it("다른 사람의 신청 명단은 보이지 않고 집계만 보인다", async () => {
    const p = await newProgram(t, { selection: "first_come" });
    const [a, b] = await newGraduates(t, 2);
    await apply(t, a, p);
    expect(
      await t.asUser(
        b,
        `select * from public.applications where program_id = $1`,
        [p],
      ),
    ).toEqual([]);
    const [s] = await t.asUser<{ applied_count: number }>(
      b,
      `select applied_count from public.program_stats where program_id = $1`,
      [p],
    );
    expect(s.applied_count).toBe(1);
  });
});
