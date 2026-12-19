import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";

describe("공용 도우미: 알림 예약·이벤트 기록", () => {
  let t: TestDb;
  let uid: string;
  beforeAll(async () => {
    t = await createTestDb();
    uid = await t.createAuthUser("helper@example.test");
  });
  afterAll(() => t.close());

  it("같은 (사용자, 종류, 대상) 알림은 한 번만 예약된다", async () => {
    const [a] = await t.sql<{ id: string }>(
      `select public.enqueue_notification($1, 'apply_result', 'app-1') as id`,
      [uid],
    );
    const [b] = await t.sql<{ id: string }>(
      `select public.enqueue_notification($1, 'apply_result', 'app-1') as id`,
      [uid],
    );
    expect(a.id).toBe(b.id);
    const rows = await t.sql(
      `select 1 from public.notifications where user_id = $1`,
      [uid],
    );
    expect(rows.length).toBe(1);
  });

  it("클라이언트는 enqueue_notification·log_event를 직접 부를 수 없다", async () => {
    await expect(
      t.asUser(uid, `select public.enqueue_notification($1, 'x', 'y')`, [uid]),
    ).rejects.toThrow();
    await expect(
      t.asUser(uid, `select public.log_event('x', $1)`, [uid]),
    ).rejects.toThrow();
  });

  it("track_event는 허용된 이름만 받고 졸업생 id를 해시로 남긴다", async () => {
    await t.asUser(
      uid,
      `select public.track_event('recommendation_clicked', '{"rank":1}')`,
    );
    await expect(
      t.asUser(uid, `select public.track_event('application_submitted')`),
    ).rejects.toThrow(/invalid_input/);
    const [row] = await t.sql<{ graduate_hash: string }>(
      `select graduate_hash from public.events where name = 'recommendation_clicked'`,
    );
    expect(row.graduate_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.graduate_hash).not.toContain(uid);
    await expect(
      t.asAnon(`select public.track_event('checkin_started')`),
    ).rejects.toThrow();
  });
});
