import { afterAll, beforeAll, expect, it } from "vitest";
import { createGraduate, createStaff } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/** 20270102001000: 밀린 알림이 많아도 위기 신호 메일이 먼저 골라지는지, 멈춘 실행을 10분 뒤 이어받는지 */

let t: TestDb;
let counselor: string;

beforeAll(async () => {
  t = await createTestDb();
  counselor = await createStaff(
    t,
    "mr-c@example.test",
    "counselor",
    "상담사 메일",
  );
  const grad = await createGraduate(t, {
    email: "mr-g@example.test",
    name: "가상 메일",
    studentNo: "M0000001",
    dept: "가상학과",
    counselorId: counselor,
  });
  await t.sql(
    `insert into public.notifications (user_id, type, target_id, channel, scheduled_at, status)
     select $1, 'application_result', 'old-' || i, 'email', now() - interval '1 day', 'pending'
     from generate_series(1, 5) i`,
    [grad],
  );
  await t.sql(
    `insert into public.notifications (user_id, type, target_id, channel, scheduled_at, status)
     values ($1, 'crisis_signal', 'new', 'email', now(), 'pending')`,
    [counselor],
  );
});
afterAll(() => t.close());

it("위기 신호가 오래 밀린 알림보다 먼저 나온다", async () => {
  const rows = await t.asService<{ type: string; decision: string }>(
    `select type, decision from public.claim_due_notifications(2)`,
  );
  expect(rows[0]).toEqual({ type: "crisis_signal", decision: "send" });
});

it("11분째 끝나지 않은 발송은 새 실행이 이어받는다", async () => {
  await t.sql(
    `insert into public.job_runs (job_name, started_at) values ('send_due_notifications', now() - interval '11 minutes')`,
  );
  const [r] = await t.asService<{ id: string }>(
    `select public.begin_job_run('send_due_notifications') as id`,
  );
  expect(r.id).toMatch(/^[0-9a-f-]{36}$/);
});
