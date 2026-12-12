import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createGraduate, createStaff } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/**
 * 예약 작업 실행 틀 (계획서 "데이터·예약 작업 파이프라인"): job_runs 기록, 같은 작업 동시 실행 막기,
 * 기능 스위치, 실패 시 관리자 알림, 다른 에픽 함수 호출. 위기 연락 미기록 확인, 주간 요약·월간 보고 대상.
 */
describe("예약 작업 실행 틀", () => {
  let t: TestDb;
  let admin: string;
  let counselor: string;
  let grad: string;

  type Run = {
    id: string;
    job_name: string;
    finished_at: string | null;
    processed_count: number;
    error: string | null;
  };
  const runs = (name: string) =>
    t.sql<Run>(
      `select id, job_name, finished_at::text as finished_at, processed_count, error
         from public.job_runs where job_name = $1 order by started_at`,
      [name],
    );

  beforeAll(async () => {
    t = await createTestDb();
    admin = await createStaff(
      t,
      "jobs-admin@example.test",
      "admin",
      "관리자 작업",
    );
    counselor = await createStaff(
      t,
      "jobs-c@example.test",
      "counselor",
      "상담사 작업",
    );
    grad = await createGraduate(t, {
      email: "jobs-g@example.test",
      name: "테스트 작업",
      studentNo: "J0000001",
      dept: "가상학과",
      counselorId: counselor,
    });
  });
  afterAll(() => t.close());

  beforeEach(async () => {
    await t.sql(`delete from public.job_runs`);
    await t.sql(`delete from public.notifications`);
    await t.sql(
      `update public.feature_flags set enabled = true where name like 'job.%'`,
    );
  });

  describe("begin_job_run / finish_job_run", () => {
    it("시작과 끝, 처리 건수, 오류를 job_runs에 남긴다", async () => {
      const [{ id }] = await t.asService<{ id: string }>(
        `select public.begin_job_run('send_due_notifications') as id`,
      );
      let [run] = await runs("send_due_notifications");
      expect(run).toMatchObject({ id, finished_at: null });

      await t.asService(
        `select public.finish_job_run($1, 7, null, '{"sent": 7}')`,
        [id],
      );
      [run] = await runs("send_due_notifications");
      expect(run.finished_at).not.toBeNull();
      expect(run).toMatchObject({ processed_count: 7, error: null });
    });

    it("같은 작업을 두 번 시작하면 두 번째는 job_running으로 거절한다", async () => {
      const [{ id }] = await t.asService<{ id: string }>(
        `select public.begin_job_run('weekly_digest') as id`,
      );
      await expect(
        t.asService(`select public.begin_job_run('weekly_digest')`),
      ).rejects.toThrow(/job_running/);
      // 다른 작업은 동시에 돌 수 있다
      await t.asService(`select public.begin_job_run('monthly_report')`);
      // 끝나면 다시 시작할 수 있다
      await t.asService(`select public.finish_job_run($1, 0)`, [id]);
      await t.asService(`select public.begin_job_run('weekly_digest')`);
      expect(await runs("weekly_digest")).toHaveLength(2);
    });

    it("오래 끝나지 않은 실행(jobs.stale_minutes)은 멈춘 것으로 닫고 새 실행을 허용한다", async () => {
      const [{ id }] = await t.asService<{ id: string }>(
        `select public.begin_job_run('send_invites') as id`,
      );
      await t.sql(
        `update public.job_runs set started_at = now() - interval '2 hours' where id = $1`,
        [id],
      );
      await t.asService(`select public.begin_job_run('send_invites')`);
      const [old, fresh] = await runs("send_invites");
      expect(old.error).toMatch(/^stale/);
      expect(old.finished_at).not.toBeNull();
      expect(fresh.finished_at).toBeNull();
    });

    it("끝 기록은 두 번 불러도 처음 값을 유지한다", async () => {
      const [{ id }] = await t.asService<{ id: string }>(
        `select public.begin_job_run('monthly_report') as id`,
      );
      await t.asService(`select public.finish_job_run($1, 3)`, [id]);
      await t.asService(`select public.finish_job_run($1, 9, 'late')`, [id]);
      const [run] = await runs("monthly_report");
      expect(run).toMatchObject({ processed_count: 3, error: null });
    });

    it("기능 스위치(job.<이름>)가 꺼져 있으면 job_disabled, 관리자 다시 실행(force)은 허용", async () => {
      await t.sql(
        `update public.feature_flags set enabled = false where name = 'job.weekly_digest'`,
      );
      await expect(
        t.asService(`select public.begin_job_run('weekly_digest')`),
      ).rejects.toThrow(/job_disabled/);
      await t.asService(
        `select public.begin_job_run('weekly_digest', true, $1)`,
        [admin],
      );
      const [row] = await t.sql<{ triggered_by: string }>(
        `select triggered_by from public.job_runs where job_name = 'weekly_digest'`,
      );
      expect(row.triggered_by).toBe(admin);
    });

    it("계획서 표에 없는 작업 이름은 unknown_job", async () => {
      await expect(
        t.asService(`select public.begin_job_run('drop_everything')`),
      ).rejects.toThrow(/unknown_job/);
    });

    it("실패하면 안 되는 작업(purge·위기 확인)이 실패하면 관리자에게 job_failed 알림을 예약한다", async () => {
      const [{ id }] = await t.asService<{ id: string }>(
        `select public.begin_job_run('purge_expired_data') as id`,
      );
      await t.asService(`select public.finish_job_run($1, 0, 'boom')`, [id]);
      const rows = await t.sql<{ user_id: string; target_id: string }>(
        `select user_id, target_id from public.notifications where type = 'job_failed'`,
      );
      expect(rows).toEqual([{ user_id: admin, target_id: `job_failed:${id}` }]);

      // 다른 작업의 실패는 알리지 않는다 (관리자 메뉴에서 보고 다시 실행)
      const [{ id: other }] = await t.asService<{ id: string }>(
        `select public.begin_job_run('weekly_digest') as id`,
      );
      await t.asService(`select public.finish_job_run($1, 0, 'boom')`, [other]);
      expect(
        await t.sql(
          `select 1 from public.notifications where type = 'job_failed'`,
        ),
      ).toHaveLength(1);
    });

    it("클라이언트는 작업 함수를 부를 수 없다", async () => {
      await expect(
        t.asUser(admin, `select public.begin_job_run('weekly_digest')`),
      ).rejects.toThrow();
      await expect(
        t.asUser(admin, `select public.run_job('recompute_risk')`),
      ).rejects.toThrow();
      await expect(
        t.asAnon(`select public.run_job('recompute_risk')`),
      ).rejects.toThrow();
    });
  });

  describe("run_job (DB 안에서 끝나는 작업)", () => {
    it("다른 에픽 함수가 아직 없으면 not_installed 오류로 기록한다", async () => {
      // E5 마이그레이션이 합쳐진 뒤에도 같은 조건을 만들려고 이 테스트 DB에서만 지운다
      await t.sql(
        `drop function if exists public.recompute_risk_all(timestamptz)`,
      );
      const [{ r }] = await t.asService<{ r: { error: string } }>(
        `select public.run_job('recompute_risk') as r`,
      );
      expect(r.error).toBe("not_installed: public.recompute_risk_all()");
      const [run] = await runs("recompute_risk");
      expect(run.finished_at).not.toBeNull();
      expect(run.error).toBe("not_installed: public.recompute_risk_all()");
    });

    it("함수가 있으면 이름으로 불러 돌려준 숫자를 처리 건수로 남긴다 (기본값 인자 허용)", async () => {
      await t.sql(
        `drop function if exists public.update_lifecycle(timestamptz)`,
      );
      await t.sql(`create function public.update_lifecycle(p_now timestamptz default now()) returns int
                   language sql as $$ select 5 $$`);
      try {
        const [{ r }] = await t.asService<{
          r: { processed: number; error: string | null };
        }>(`select public.run_job('update_lifecycle') as r`);
        expect(r).toMatchObject({ processed: 5, error: null });
        expect((await runs("update_lifecycle"))[0].processed_count).toBe(5);
      } finally {
        await t.sql(`drop function public.update_lifecycle(timestamptz)`);
      }
    });

    it("작업 본문이 실패하면 본문의 변경만 되돌리고 오류를 기록한다 (기본값 없는 now 인자에는 now()를 넣는다)", async () => {
      await t.sql(
        `drop function if exists public.update_lifecycle(timestamptz)`,
      );
      await t.sql(`create function public.update_lifecycle(p_now timestamptz) returns jsonb language plpgsql as $$
                   begin
                     insert into public.events (name) values ('should_rollback');
                     raise exception 'kaboom';
                   end $$`);
      try {
        const [{ r }] = await t.asService<{ r: { error: string } }>(
          `select public.run_job('update_lifecycle') as r`,
        );
        expect(r.error).toBe("kaboom");
        expect(
          await t.sql(
            `select 1 from public.events where name = 'should_rollback'`,
          ),
        ).toHaveLength(0);
        expect((await runs("update_lifecycle"))[0].error).toBe("kaboom");
      } finally {
        await t.sql(`drop function public.update_lifecycle(timestamptz)`);
      }
    });

    it("꺼져 있거나 이미 돌고 있으면 예외 대신 skipped를 돌려준다", async () => {
      await t.sql(
        `update public.feature_flags set enabled = false where name = 'job.recompute_risk'`,
      );
      const [{ r }] = await t.asService<{ r: { skipped: string } }>(
        `select public.run_job('recompute_risk') as r`,
      );
      expect(r.skipped).toBe("job_disabled");

      await t.sql(
        `update public.feature_flags set enabled = true where name = 'job.recompute_risk'`,
      );
      await t.asService(`select public.begin_job_run('recompute_risk')`);
      const [{ r: r2 }] = await t.asService<{ r: { skipped: string } }>(
        `select public.run_job('recompute_risk') as r`,
      );
      expect(r2.skipped).toBe("job_running");
    });

    it("서버 경로 작업 이름은 run_job으로 돌리지 않는다", async () => {
      await expect(
        t.asService(`select public.run_job('send_due_notifications')`),
      ).rejects.toThrow(/unknown_job/);
    });
  });

  describe("crisis_followup_check (위기 연락 미기록 → 관리자)", () => {
    const NOW = "2026-12-15 00:00:00+00"; // 한국 시간 12-15 09:00

    beforeEach(async () => {
      await t.sql(`delete from public.counselor_tasks`);
      await t.sql(`delete from public.contacts`);
    });

    const task = async (createdAt: string, dueAt: string = createdAt) =>
      (
        await t.sql<{ id: string }>(
          `insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at, created_at)
           values ($1, $2, 'crisis_contact', $3, $4) returning id`,
          [counselor, grad, dueAt, createdAt],
        )
      )[0].id;
    const check = async () =>
      (
        await t.asService<{ n: number }>(
          `select public.crisis_followup_check($1) as n`,
          [NOW],
        )
      )[0].n;

    it("기한이 지난 위기 연락 할 일에 연락 기록이 없으면 관리자에게 한 번만 알린다", async () => {
      const id = await task("2026-12-14 02:00:00+00", "2026-12-14 09:00:00+00");
      expect(await check()).toBe(1);
      const rows = await t.sql<{
        user_id: string;
        target_id: string;
        payload: { graduate_id: string };
      }>(
        `select user_id, target_id, payload from public.notifications where type = 'crisis_followup_missing'`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        user_id: admin,
        target_id: `crisis_followup:${id}`,
      });
      expect(rows[0].payload.graduate_id).toBe(grad);
      expect(await check()).toBe(0);
    });

    it("신호 뒤 연락 결과가 기록됐으면 알리지 않는다", async () => {
      await task("2026-12-14 02:00:00+00", "2026-12-14 09:00:00+00");
      await t.sql(
        `insert into public.contacts (graduate_id, counselor_id, channel, result, created_at)
         values ($1, $2, 'phone', 'reached', '2026-12-14 05:00:00+00')`,
        [grad, counselor],
      );
      expect(await check()).toBe(0);
    });

    it("할 일을 끝냈거나 아직 기한 전이면 알리지 않는다", async () => {
      const done = await task("2026-12-13 02:00:00+00");
      await t.sql(
        `update public.counselor_tasks set done_at = '2026-12-13 03:00:00+00' where id = $1`,
        [done],
      );
      // 밤에 생긴 신호: 기한은 다음 영업일 오전 (NOW보다 뒤)
      await task("2026-12-14 15:30:00+00", "2026-12-15 03:00:00+00");
      expect(await check()).toBe(0);
    });

    it("run_job으로 돌리면 job_runs에 새로 알린 건수가 남는다", async () => {
      await task("2026-12-10 02:00:00+00");
      await t.asService(`select public.run_job('crisis_followup_check')`);
      const [run] = await runs("crisis_followup_check");
      expect(run).toMatchObject({ processed_count: 1, error: null });
    });
  });

  describe("주간 요약·월간 보고 대상", () => {
    it("상담사마다 긴급·무응답·이번 주 상담·마감·할 일 숫자를 모아 주 1회 예약한다", async () => {
      const now = "2026-12-14 00:00:00+00"; // 월요일 09:00 KST
      await t.sql(
        `insert into public.risk_scores (graduate_id, score, level) values ($1, 7, 'urgent')
                   on conflict (graduate_id) do update set level = 'urgent'`,
        [grad],
      );
      await t.sql(
        `update public.graduates set created_at = '2026-09-01' where user_id = $1`,
        [grad],
      );
      await t.sql(
        `insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, status)
         values ($1, $2, '2026-12-16 05:00:00+00', 'booked'), ($1, $2, '2026-12-30 05:00:00+00', 'booked')`,
        [grad, counselor],
      );
      const [{ id: p }] = await t.sql<{ id: string }>(
        `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
         values ('training', '가상 교육', 'first_come', 10, '2026-12-01', '2026-12-18') returning id`,
      );
      await t.sql(
        `insert into public.program_operators (program_id, counselor_id) values ($1, $2)`,
        [p, counselor],
      );

      const [row] = await t.asService(
        `select * from public.weekly_digest_targets($1)`,
        [now],
      );
      expect(row).toMatchObject({
        counselor_id: counselor,
        urgent_count: 1,
        no_response_count: 1,
        counseling_count: 1,
        deadline_count: 1,
      });

      expect(
        (
          await t.asService<{ n: number }>(
            `select public.enqueue_weekly_digest($1) as n`,
            [now],
          )
        )[0].n,
      ).toBe(1);
      await t.asService(`select public.enqueue_weekly_digest($1)`, [now]);
      const rows = await t.sql<{
        target_id: string;
        payload: { urgent_count: number };
      }>(
        `select target_id, payload from public.notifications where type = 'weekly_digest'`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].target_id).toBe("weekly_digest:2026-W51");
      expect(rows[0].payload.urgent_count).toBe(1);
    });

    it("월간 보고는 지난달(한국 날짜)의 학과별 현황과 프로그램 경쟁률·수료율을 관리자에게 예약한다", async () => {
      await t.sql(
        `insert into public.checkins (graduate_id, status, created_at) values ($1, 'job_seeking', '2026-11-20 03:00:00+00')`,
        [grad],
      );
      const [{ id: p }] = await t.sql<{ id: string }>(
        `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at, ends_at)
         values ('camp', '가상 11월 캠프', 'first_come', 2, '2026-10-01', '2026-11-10', '2026-11-25') returning id`,
      );
      await t.sql(
        `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'completed')`,
        [p, grad],
      );
      // 12-01 00:00 UTC = 12-01 09:00 KST → 지난달은 2026-11
      const now = "2026-12-01 00:00:00+00";
      const [{ d }] = await t.asService<{
        d: {
          month: string;
          departments: {
            dept: string;
            graduates: number;
            checked_in: number;
          }[];
          programs: { title: string; ratio: number; completion_rate: number }[];
        };
      }>(`select public.monthly_report_data($1) as d`, [now]);
      expect(d.month).toBe("2026-11");
      expect(d.departments).toEqual([
        expect.objectContaining({
          dept: "가상학과",
          graduates: 1,
          checked_in: 1,
        }),
      ]);
      expect(d.programs).toEqual([
        expect.objectContaining({
          title: "가상 11월 캠프",
          ratio: 0.5,
          completion_rate: 1,
        }),
      ]);

      await t.asService(`select public.enqueue_monthly_report($1)`, [now]);
      const rows = await t.sql<{ user_id: string; target_id: string }>(
        `select user_id, target_id from public.notifications where type = 'monthly_report'`,
      );
      expect(rows).toEqual([
        { user_id: admin, target_id: "monthly_report:2026-11" },
      ]);
    });
  });
});
