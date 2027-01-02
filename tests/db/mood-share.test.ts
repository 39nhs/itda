import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGraduate, createStaff } from "./fixtures";
import { answers, PROFILE, submit } from "./graduate-helpers";
import { createTestDb, type TestDb } from "./harness";

/** 20270102002000: 마음 상태 공유 동의를 끄면 상담사 화면과 위험도에서 답이 사라진다. 1점의 위기 신호는 그대로 */

let t: TestDb;
let counselor: string;
let grad: string;

type Notes = {
  mood_shared: boolean;
  rows: { mood: number | null; memo: string | null }[];
};
const notes = async () =>
  (
    await t.asUser<{ r: Notes }>(
      counselor,
      `select public.counselor_checkin_notes($1) as r`,
      [grad],
    )
  )[0].r;
const share = (on: boolean) =>
  t.asUser(grad, `select public.save_consent($1)`, [
    JSON.stringify({ notifications: true, mood_share: on }),
  ]);
const reasonCodes = async () =>
  (
    await t.sql<{ codes: string[] }>(
      `select array(select r ->> 'code' from jsonb_array_elements(reasons) r) as codes
       from public.risk_scores where graduate_id = $1`,
      [grad],
    )
  )[0].codes;

beforeAll(async () => {
  t = await createTestDb();
  counselor = await createStaff(
    t,
    "ms-c@example.test",
    "counselor",
    "상담사 공유",
  );
  grad = await createGraduate(t, {
    email: "ms-g@example.test",
    name: "가상 공유",
    studentNo: "S0000001",
    dept: "가상학과",
    counselorId: counselor,
  });
  await submit(t, grad, answers({ profile: PROFILE, mood: 2, memo: "메모" }));
});
afterAll(() => t.close());

describe("마음 상태 공유", () => {
  it("동의했으면 상담사가 답을 보고 위험도에 들어간다", async () => {
    expect(await notes()).toMatchObject({
      mood_shared: true,
      rows: [{ mood: 2, memo: "메모" }],
    });
    expect(await reasonCodes()).toContain("low_mood");
  });

  it("끄면 바로 답이 가려지고 위험도에서 빠진다. 메모는 보인다", async () => {
    await share(false);
    expect(await notes()).toMatchObject({
      mood_shared: false,
      rows: [{ mood: null, memo: "메모" }],
    });
    expect(await reasonCodes()).not.toContain("low_mood");
  });

  it("다시 켜면 돌아온다", async () => {
    await share(true);
    expect((await notes()).rows[0].mood).toBe(2);
    expect(await reasonCodes()).toContain("low_mood");
  });

  it("동의 기록이 없으면 공유하지 않은 것으로 본다", async () => {
    await t.sql(
      `update public.graduates set consent_optional = '{}' where user_id = $1`,
      [grad],
    );
    expect((await notes()).mood_shared).toBe(false);
  });

  it("볼 때마다 무엇을 봤는지 감사 로그에 남는다", async () => {
    await notes();
    const [a] = await t.sql<{ actor_id: string; detail: object }>(
      `select actor_id, detail from public.audit_logs
       where action = 'sensitive_viewed' and target_id = $1 order by created_at desc limit 1`,
      [grad],
    );
    expect(a).toEqual({ actor_id: counselor, detail: { fields: ["memo"] } });
  });

  it("공유를 꺼도 1점이면 위기 신호가 담당 상담사에게 간다", async () => {
    await share(false);
    await submit(t, grad, answers({ mood: 1, memo: null }));
    const signals = await t.asUser<{ sources: string[] }>(
      counselor,
      `select sources from public.crisis_signals where graduate_id = $1`,
      [grad],
    );
    expect(signals).toEqual([{ sources: ["mood"] }]);
    expect(await reasonCodes()).toEqual(
      expect.arrayContaining(["crisis_signal"]),
    );
    expect(await reasonCodes()).not.toContain("low_mood");
  });
});
