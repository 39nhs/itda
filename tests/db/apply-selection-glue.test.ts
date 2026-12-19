import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  makeApplication,
  makeGrad,
  makeProgram,
  daysFromNow,
} from "./selection-fixtures";

describe("신청 엔진·선발 연결", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(() => t.close());

  it("until 없이 만든 신청 제한은 대체 기간(90일) 뒤 풀린다", async () => {
    const g = await makeGrad(t);
    const [row] = await t.sql<{ days: number }>(
      `insert into public.penalties (graduate_id, reason) values ($1, 'late_cancel')
       returning round(extract(epoch from (until - now())) / 86400)::int as days`,
      [g],
    );
    expect(row.days).toBe(90);
  });

  it("발표로 선발된 사람에게 확정 마감 임박 알림이 예약된다", async () => {
    const g = await makeGrad(t);
    const p = await makeProgram(t, {
      selectionType: "selective",
      opens: daysFromNow(-3),
      closes: daysFromNow(-1),
    });
    const a = await makeApplication(t, p, g);
    await t.sql(
      `update public.applications set status = 'selected', confirm_due_at = now() + interval '48 hours'
       where id = $1`,
      [a],
    );
    const rows = await t.sql<{ hours: string }>(
      `select payload->>'hours_before' as hours from public.notifications
       where user_id = $1 and type = 'confirm_due_soon' order by 1`,
      [g],
    );
    expect(rows.map((r) => r.hours).sort()).toEqual(["12", "2"]);
  });
});
