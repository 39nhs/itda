import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  errorOf,
  insertCheckin,
  makeGraduate,
  makeStaff,
} from "./graduate-helpers";
import { GRADUATE_STATUS } from "@/lib/codes";

/**
 * 계획서 E23: 설계서 "졸업생 상태 라이프사이클" 전이표, update_lifecycle, 연락 거부 → 종결.
 */

let t: TestDb;
let counselor: string;
let admin: string;

beforeAll(async () => {
  t = await createTestDb();
  counselor = await makeStaff(t, "counselor");
  admin = await makeStaff(t, "admin");
});
afterAll(() => t.close());

/** 전이표: from → 갈 수 있는 상태 (같은 상태는 항상 가능, 종결은 어디서든) */
const ALLOWED: Record<string, string[]> = {
  invited: ["active", "pending_employment", "closed"],
  active: [
    "resting",
    "interviewing",
    "lost_contact",
    "pending_employment",
    "closed",
  ],
  resting: ["active", "pending_employment", "closed"],
  interviewing: ["active", "pending_employment", "closed"],
  lost_contact: ["active", "pending_employment", "closed"],
  pending_employment: [
    "employed",
    "invited",
    "active",
    "resting",
    "interviewing",
    "lost_contact",
    "closed",
  ],
  employed: ["active", "pending_employment", "closed"],
  closed: ["active", "pending_employment"],
};

describe("상태 전이표 (8 × 8칸)", () => {
  const statuses = GRADUATE_STATUS.codes;
  for (const from of statuses) {
    for (const to of statuses) {
      const ok = from === to || ALLOWED[from].includes(to);
      it(`${GRADUATE_STATUS.labels[from]} → ${GRADUATE_STATUS.labels[to]}: ${ok ? "허용" : "거절"}`, async () => {
        const g = await makeGraduate(t, { status: from });
        const run = t.sql(
          `update public.graduates set status = $2 where user_id = $1`,
          [g, to],
        );
        if (ok) {
          await run;
          const [row] = await t.sql<{ status: string }>(
            `select status from public.graduates where user_id = $1`,
            [g],
          );
          expect(row.status).toBe(to);
        } else {
          const e = await errorOf(run);
          expect(e.message).toBe("invalid_transition");
          expect(e.detail).toBe(`${from}->${to}`);
        }
      });
    }
  }

  it("SQL 함수 is_valid_status_transition도 같은 표", async () => {
    const rows = await t.sql<{ f: string; t: string; ok: boolean }>(
      `select f, t, public.is_valid_status_transition(f, t) as ok from unnest($1::text[]) f, unnest($1::text[]) t`,
      [statuses],
    );
    for (const r of rows)
      expect(r.ok).toBe(r.f === r.t || ALLOWED[r.f].includes(r.t));
  });

  it("데이터 정리용 스위치를 켜면 검사를 건너뛴다", async () => {
    const g = await makeGraduate(t, { status: "employed" });
    await t.db.transaction(async (tx) => {
      await tx.query(
        `select set_config('itda.skip_status_transition_check', 'on', true)`,
      );
      await tx.query(
        `update public.graduates set status = 'resting' where user_id = $1`,
        [g],
      );
    });
    const [row] = await t.sql<{ status: string }>(
      `select status from public.graduates where user_id = $1`,
      [g],
    );
    expect(row.status).toBe("resting");
  });
});

describe("update_lifecycle (예약 작업)", () => {
  const NOW = "2026-12-13T01:00:00.000Z";
  const ago = (d: number) =>
    new Date(Date.parse(NOW) - d * 86_400_000).toISOString();
  const statusOf = async (g: string) =>
    (
      await t.sql<{ status: string }>(
        `select status from public.graduates where user_id = $1`,
        [g],
      )
    )[0].status;
  const run = async () =>
    (
      await t.asService<{ n: number }>(
        `select public.update_lifecycle($1) as n`,
        [NOW],
      )
    )[0].n;

  it("활동 중 + 60일 무응답 → 연락 끊김 (59일은 그대로), 시스템이 바꿈", async () => {
    const g60 = await makeGraduate(t, { counselorId: counselor });
    await insertCheckin(t, g60, { created_at: ago(60) });
    const g59 = await makeGraduate(t, { counselorId: counselor });
    await insertCheckin(t, g59, { created_at: ago(59) });
    const resting = await makeGraduate(t, { status: "resting" });
    await insertCheckin(t, resting, { status: "resting", created_at: ago(61) });
    expect(await run()).toBeGreaterThan(0);
    expect(await statusOf(g60)).toBe("lost_contact");
    expect(await statusOf(g59)).toBe("active");
    expect(await statusOf(resting)).toBe("resting");
    const [h] = await t.sql<{ from_status: string; actor_type: string }>(
      `select from_status, actor_type from public.status_history where graduate_id = $1 and to_status = 'lost_contact'`,
      [g60],
    );
    expect(h).toEqual({ from_status: "active", actor_type: "system" });
  });

  it("면접 중 14일 뒤 결과 묻는 알림 + 상담사 할 일(면접 결과), 한 번만", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    await insertCheckin(t, g, { created_at: ago(15), stage: "interviewing" });
    await t.sql(
      `update public.graduates set status = 'interviewing' where user_id = $1`,
      [g],
    );
    await t.sql(
      `update public.status_history set created_at = $2 where graduate_id = $1 and to_status = 'interviewing'`,
      [g, ago(14)],
    );
    const fresh = await makeGraduate(t, { counselorId: counselor });
    await insertCheckin(t, fresh, { created_at: ago(5) });
    await t.sql(
      `update public.graduates set status = 'interviewing' where user_id = $1`,
      [fresh],
    );
    await t.sql(
      `update public.status_history set created_at = $2 where graduate_id = $1 and to_status = 'interviewing'`,
      [fresh, ago(13)],
    );

    await run();
    await run();
    const notes = await t.sql<{ user_id: string; status: string }>(
      `select user_id, status from public.notifications where type = 'interview_result_check' and user_id in ($1, $2)`,
      [g, fresh],
    );
    expect(notes).toEqual([{ user_id: g, status: "pending" }]);
    const tasks = await t.sql<{ counselor_id: string }>(
      `select counselor_id from public.counselor_tasks where graduate_id = $1 and kind = 'interview_result'`,
      [g],
    );
    expect(tasks).toEqual([{ counselor_id: counselor }]);
    expect(await statusOf(g)).toBe("interviewing");
  });

  it("취업 확인 6개월 뒤 종결, 그 전에는 그대로", async () => {
    const done = await makeGraduate(t, { status: "employed" });
    await t.sql(
      `insert into public.employments (graduate_id, company, verified_by, verified_at) values ($1, '가상회사', $2, $3)`,
      [done, counselor, "2026-06-13T01:00:00Z"],
    );
    const early = await makeGraduate(t, { status: "employed" });
    await t.sql(
      `insert into public.employments (graduate_id, company, verified_by, verified_at) values ($1, '가상회사', $2, $3)`,
      [early, counselor, "2026-06-14T01:00:00Z"],
    );
    await t.sql(
      `insert into public.notifications (user_id, type, target_id) values ($1, 'checkin_reminder', 'test')`,
      [done],
    );
    await run();
    expect(await statusOf(done)).toBe("closed");
    expect(await statusOf(early)).toBe("employed");
    // 종결: 예약 알림은 건너뜀
    const [n] = await t.sql<{ status: string }>(
      `select status from public.notifications where user_id = $1 and type = 'checkin_reminder'`,
      [done],
    );
    expect(n.status).toBe("skipped");
  });

  it("다음 체크인 시각을 상태 주기에 맞춘다 (휴식 60일, 취업 확인 대기는 없음)", async () => {
    const r = await makeGraduate(t, { status: "resting" });
    await insertCheckin(t, r, { status: "resting", created_at: ago(10) });
    const p = await makeGraduate(t, { status: "pending_employment" });
    await t.sql(
      `update public.graduates set next_checkin_at = now() where user_id = $1`,
      [p],
    );
    await run();
    const rows = await t.sql<{ user_id: string; next: string | null }>(
      `select user_id, next_checkin_at as next from public.graduates where user_id in ($1, $2)`,
      [r, p],
    );
    const by = Object.fromEntries(rows.map((x) => [x.user_id, x.next]));
    expect(new Date(by[r]!).toISOString()).toBe(
      new Date(Date.parse(ago(10)) + 60 * 86_400_000).toISOString(),
    );
    expect(by[p]).toBeNull();
  });

  it("졸업생·상담사는 예약 작업 함수를 부를 수 없다", async () => {
    const g = await makeGraduate(t);
    for (const uid of [g, counselor, admin]) {
      await expect(
        t.asUser(uid, `select public.update_lifecycle()`),
      ).rejects.toThrow(/permission denied/);
    }
  });
});

describe("연락 거부 → 종결", () => {
  it("본인이 연락 거부: 어느 상태에서든 종결, 알림 중단, 대시보드 제외, 두 번 불러도 같다", async () => {
    const g = await makeGraduate(t, {
      status: "interviewing",
      counselorId: counselor,
    });
    await t.asService(`select public.recompute_risk($1)`, [g]);
    await t.sql(
      `insert into public.notifications (user_id, type, target_id) values ($1, 'checkin_reminder', 'x')`,
      [g],
    );
    const [{ r }] = await t.asUser<{ r: { status: string } }>(
      g,
      `select public.refuse_contact() as r`,
    );
    expect(r.status).toBe("closed");
    const [{ r: again }] = await t.asUser<{ r: { status: string } }>(
      g,
      `select public.refuse_contact() as r`,
    );
    expect(again.status).toBe("closed");
    const [pref] = await t.sql<{ enabled: boolean }>(
      `select enabled from public.notification_prefs where user_id = $1 and type = 'all'`,
      [g],
    );
    expect(pref.enabled).toBe(false);
    expect(
      await t.sql(`select 1 from public.risk_scores where graduate_id = $1`, [
        g,
      ]),
    ).toHaveLength(0);
    const [n] = await t.sql<{ status: string }>(
      `select status from public.notifications where user_id = $1`,
      [g],
    );
    expect(n.status).toBe("skipped");
    const hist = await t.sql<{ to_status: string; actor_type: string }>(
      `select to_status, actor_type from public.status_history where graduate_id = $1 order by created_at desc limit 1`,
      [g],
    );
    expect(hist[0]).toEqual({ to_status: "closed", actor_type: "self" });
  });

  it("알림 설정의 전체 스위치('all')를 꺼도 종결된다 (update_notification_prefs 경로)", async () => {
    const g = await makeGraduate(t, { status: "active" });
    await t.sql(
      `insert into public.notification_prefs (user_id, type, enabled) values ($1, 'all', false)`,
      [g],
    );
    const [row] = await t.sql<{ status: string }>(
      `select status from public.graduates where user_id = $1`,
      [g],
    );
    expect(row.status).toBe("closed");
  });

  it("담당 상담사·관리자는 졸업생 대신 기록할 수 있고(감사 로그), 다른 상담사는 못 한다", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    const other = await makeStaff(t, "counselor");
    expect(
      (await errorOf(t.asUser(other, `select public.refuse_contact($1)`, [g])))
        .message,
    ).toBe("forbidden");
    await t.asUser(counselor, `select public.refuse_contact($1)`, [g]);
    const [h] = await t.sql<{ actor_type: string }>(
      `select actor_type from public.status_history where graduate_id = $1 and to_status = 'closed'`,
      [g],
    );
    expect(h.actor_type).toBe("counselor");
    expect(
      await t.sql(
        `select 1 from public.audit_logs where action = 'contact_refused' and target_id = $1`,
        [g],
      ),
    ).toHaveLength(1);
    const g2 = await makeGraduate(t);
    await t.asUser(admin, `select public.refuse_contact($1)`, [g2]);
    const other2 = await makeGraduate(t);
    expect(
      (
        await errorOf(
          t.asUser(other2, `select public.refuse_contact($1)`, [g2]),
        )
      ).message,
    ).toBe("forbidden");
  });

  it("졸업생은 상태를 직접 못 바꾼다 (RPC로만)", async () => {
    const g = await makeGraduate(t);
    await expect(
      t.asUser(
        g,
        `update public.graduates set status = 'closed' where user_id = $1`,
        [g],
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
