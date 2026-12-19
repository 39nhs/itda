import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGraduate, createStaff } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/** 꺼 둔 확장 기능은 DB 함수도 막힌다 (20261219006000). */

let t: TestDb;
let admin: string;
let grad: string;

const canRun = async (fn: string) =>
  (
    await t.sql<{ ok: boolean }>(
      `select has_function_privilege('authenticated', $1::regprocedure, 'execute') as ok`,
      [fn],
    )
  )[0].ok;
const flip = (name: string, on: boolean) =>
  t.asUser(admin, `select public.set_feature_flag($1, $2)`, [name, on]);

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "gate-a@example.test", "admin", "관리자 스위치");
  grad = await createGraduate(t, {
    email: "gate-g@example.test",
    name: "가상 스위치",
    studentNo: "GT000001",
    dept: "가상학과",
    counselorId: null,
  });
});
afterAll(() => t.close());

describe("기능 스위치와 DB 함수", () => {
  it("꺼져 있으면 로그인한 사용자도 그 기능 함수를 부를 수 없다", async () => {
    await expect(
      t.asUser(grad, `select public.list_study_groups(null)`),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asUser(grad, `select public.mentor_recommendations(3)`),
    ).rejects.toThrow(/permission denied/);
    expect(await canRun("public.partner_overview()")).toBe(false);
  });

  it("관리자가 켜면 바로 부를 수 있고, 끄면 다시 막힌다", async () => {
    await flip("study_groups", true);
    await expect(
      t.asUser(grad, `select public.list_study_groups(null)`),
    ).resolves.toBeDefined();
    await flip("study_groups", false);
    expect(await canRun("public.list_study_groups(text)")).toBe(false);
  });

  it("상태를 읽는 함수와 스위치와 상관없는 기능은 막지 않는다", async () => {
    for (const fn of [
      "public.mentoring_status()",
      "public.my_progress(int)",
      "public.is_partner()",
    ])
      expect(await canRun(fn), fn).toBe(true);
  });

  it("목록의 함수는 모두 실제로 있고, 로그인 전에는 어느 쪽이든 부를 수 없다", async () => {
    await flip("partners", true);
    const rows = await t.sql<{ fn: string; anon: boolean }>(
      `select fn::text, has_function_privilege('anon', fn, 'execute') as anon from public.feature_gated_functions`,
    );
    expect(rows.length).toBeGreaterThan(40);
    expect(rows.filter((r) => r.anon)).toEqual([]);
    await flip("partners", false);
  });
});
