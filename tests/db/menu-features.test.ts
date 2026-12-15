import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MENU_FEATURES } from "@/lib/features/menu";
import { createGraduate, createStaff } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/** 메뉴 기능 스위치 (20261219002000): 켜진 것만 이름으로 알려 준다. */

let t: TestDb;
let admin: string;
let grad: string;

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(
    t,
    "menu-admin@example.test",
    "admin",
    "관리자 메뉴",
  );
  const counselor = await createStaff(
    t,
    "menu-c@example.test",
    "counselor",
    "상담사 메뉴",
  );
  grad = await createGraduate(t, {
    email: "menu-g@example.test",
    name: "가상 메뉴",
    studentNo: "M0000001",
    dept: "가상학과",
    counselorId: counselor,
  });
});
afterAll(() => t.close());

const open = async (uid: string) => {
  const [r] = await t.asUser<{ f: string[] }>(
    uid,
    `select public.open_menu_features() as f`,
  );
  return r.f;
};

describe("open_menu_features", () => {
  it("발표에 쓰지 않는 확장은 처음에 모두 꺼져 있다", async () => {
    expect(await open(grad)).toEqual([]);
  });

  it("DB 목록과 화면 목록이 같다 (전부 켜면 전부 나온다)", async () => {
    const rows = await t.sql<{ name: string }>(
      `select name from public.feature_flags where name = any($1::text[])`,
      [[...MENU_FEATURES]],
    );
    expect(rows).toHaveLength(MENU_FEATURES.length);
    for (const name of MENU_FEATURES)
      await t.asUser(admin, `select public.set_feature_flag($1, true)`, [name]);
    expect(await open(grad)).toEqual([...MENU_FEATURES].sort());
  });

  it("켜져 있어도 메뉴와 상관없는 스위치는 알려 주지 않는다", async () => {
    expect(await open(grad)).not.toContain("ai_summary");
  });

  it("관리자가 끄면 바로 빠진다", async () => {
    await t.asUser(
      admin,
      `select public.set_feature_flag('study_groups', false)`,
    );
    expect(await open(grad)).not.toContain("study_groups");
  });

  it("로그인하지 않으면 부를 수 없다", async () => {
    await expect(
      t.asAnon(`select public.open_menu_features()`),
    ).rejects.toThrow(/permission denied/);
  });
});
