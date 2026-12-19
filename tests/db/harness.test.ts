import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";

describe("DB 테스트 하네스", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
    await t.sql(
      `create table public._harness_probe (id int primary key, owner uuid)`,
    );
    await t.sql(`alter table public._harness_probe enable row level security`);
    await t.sql(
      `create policy own on public._harness_probe for select to authenticated using (owner = auth.uid())`,
    );
  });
  afterAll(() => t.close());

  it("RLS가 auth.uid() 기준으로 행을 거른다", async () => {
    const a = await t.createAuthUser("a@example.test");
    const b = await t.createAuthUser("b@example.test");
    await t.sql(`insert into public._harness_probe values (1, $1), (2, $2)`, [
      a,
      b,
    ]);
    const rows = await t.asUser<{ id: number }>(
      a,
      `select id from public._harness_probe`,
    );
    expect(rows.map((r) => r.id)).toEqual([1]);
    expect(await t.asAnon(`select id from public._harness_probe`)).toEqual([]);
    expect(
      (await t.asService(`select id from public._harness_probe`)).length,
    ).toBe(2);
  });
});
