import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGraduate, createStaff } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/** 시연 기록 분리 (20261222001000): demo_mode가 켜진 동안 생긴 이벤트만 demo: true */

let t: TestDb;
let admin: string;
let grad: string;

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "dm-admin@example.test", "admin", "관리자 시연");
  grad = await createGraduate(t, {
    email: "dm-g@example.test",
    name: "가상 시연",
    studentNo: "D0000001",
    dept: "가상학과",
    counselorId: null,
  });
});
afterAll(() => t.close());

const track = async (props: string) => {
  await t.sql(`delete from public.events`);
  await t.asUser(grad, `select public.track_event('checkin_started', $1)`, [
    props,
  ]);
  const [row] = await t.sql<{ props: Record<string, unknown> }>(
    `select props from public.events`,
  );
  return row.props;
};
const setMode = (on: boolean) =>
  t.asUser(admin, `select public.set_feature_flag('demo_mode', $1)`, [on]);

describe("demo_mode", () => {
  it("처음에는 꺼져 있고, 이벤트에 표시를 붙이지 않는다", async () => {
    expect(await track('{"from": "home"}')).toEqual({ from: "home" });
  });

  it("켜면 원래 속성을 지키면서 demo: true를 붙인다", async () => {
    await setMode(true);
    expect(await track('{"from": "home"}')).toEqual({
      from: "home",
      demo: true,
    });
  });

  it("다시 끄면 붙이지 않는다", async () => {
    await setMode(false);
    expect(await track("{}")).toEqual({});
  });
});
