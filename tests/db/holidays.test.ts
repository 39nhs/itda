import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGraduate, createStaff } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";
import { call } from "./staff-fixtures";

/** 휴무일 (20261222002000): settings calendar.holidays를 위기 연락 기한과 상담 시간 열기가 본다 */

let t: TestDb;
let admin: string;
let counselor: string;
let grad: string;

const setHolidays = (value: unknown) =>
  t.asUser(admin, `select public.update_setting('calendar.holidays', $1)`, [
    JSON.stringify(value),
  ]);
const due = async (now: string) => {
  const [r] = await t.sql<{ d: { after_hours: boolean; due_at: string } }>(
    `select public.crisis_due($1::timestamptz) as d`,
    [now],
  );
  return {
    afterHours: r.d.after_hours,
    dueAt: new Date(r.d.due_at).toISOString(),
  };
};

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "hd-admin@example.test", "admin", "관리자 휴일");
  counselor = await createStaff(
    t,
    "hd-c@example.test",
    "counselor",
    "상담사 휴일",
  );
  grad = await createGraduate(t, {
    email: "hd-g@example.test",
    name: "가상 휴일",
    studentNo: "H0000001",
    dept: "가상학과",
    counselorId: counselor,
  });
});
afterAll(() => t.close());

describe("위기 연락 기한", () => {
  // 2026-12-14(월) 10:00 KST
  const MONDAY_10 = "2026-12-14T01:00:00Z";

  it("목록이 비어 있으면 월~금을 영업일로 본다", async () => {
    expect(await due(MONDAY_10)).toEqual({
      afterHours: false,
      dueAt: "2026-12-14T09:00:00.000Z",
    });
  });

  it("휴무일 낮은 영업시간 밖이고, 이어진 휴무일을 건너 다음 영업일 12:00 KST", async () => {
    await setHolidays([
      { date: "2026-12-14", name: "가상 휴일" },
      { date: "2026-12-15", name: "가상 휴일" },
    ]);
    expect(await due(MONDAY_10)).toEqual({
      afterHours: true,
      dueAt: "2026-12-16T03:00:00.000Z",
    });
    // 휴무일 새벽도 그날이 아니라 다음 영업일
    expect((await due("2026-12-13T22:00:00Z")).dueAt).toBe(
      "2026-12-16T03:00:00.000Z",
    );
    // 금요일 밤 → 월·화가 휴무 → 수요일
    expect((await due("2026-12-11T13:00:00Z")).dueAt).toBe(
      "2026-12-16T03:00:00.000Z",
    );
  });

  it("7일이 넘는 휴무도 넘긴다", async () => {
    await setHolidays(
      Array.from({ length: 12 }, (_, i) => ({
        date: `2026-12-${String(14 + i)}`,
        name: "",
      })),
    );
    expect((await due(MONDAY_10)).dueAt).toBe("2026-12-28T03:00:00.000Z");
  });

  it("목록에 모양이 다른 값이 섞여도 오류가 나지 않는다", async () => {
    await setHolidays(["2026-12-14", 3, null, { name: "날짜 없음" }]);
    expect((await due(MONDAY_10)).afterHours).toBe(false);
  });
});

describe("반복 상담 시간 열기", () => {
  it("휴무일에는 열지 않는다", async () => {
    const [{ d }] = await t.sql<{ d: string }>(
      `select to_char((now() at time zone 'Asia/Seoul')::date + 3, 'YYYY-MM-DD') as d`,
    );
    await setHolidays([{ date: d, name: "가상 휴일" }]);
    const r = await call(t, counselor, "open_slots($1)", [
      JSON.stringify({
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        start: "09:00",
        end: "11:00",
        channel: "phone",
      }),
    ]);
    expect(r.created).toBeGreaterThan(0);
    const days = await t.sql<{ d: string }>(
      `select distinct to_char(starts_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as d
       from public.counselor_slots where counselor_id = $1`,
      [counselor],
    );
    const list = days.map((x) => x.d);
    expect(list).not.toContain(d);
    expect(list.length).toBeGreaterThanOrEqual(12);
  });
});

describe("휴무일 목록 읽기·쓰기 권한", () => {
  it("졸업생은 날짜만 읽고 고칠 수 없다", async () => {
    await setHolidays([
      { date: "2027-03-01", name: "나" },
      { date: "2027-01-01", name: "가" },
    ]);
    const [r] = await t.asUser<{ h: string[] }>(
      grad,
      `select public.holiday_dates() as h`,
    );
    expect(r.h).toEqual(["2027-01-01", "2027-03-01"]);
    await expect(
      t.asUser(
        grad,
        `select public.update_setting('calendar.holidays', '[]'::jsonb)`,
      ),
    ).rejects.toThrow(/forbidden/);
  });

  it("로그인하지 않으면 읽을 수 없다", async () => {
    await expect(t.asAnon(`select public.holiday_dates()`)).rejects.toThrow(
      /permission denied/,
    );
  });
});
