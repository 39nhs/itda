import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { createStaff } from "./fixtures";
import { call, type Json } from "./staff-fixtures";

/**
 * 20261216005000_staff_ops_screens.sql: 운영 상담사 지정, 시스템 메뉴(작업 이력·기능 스위치), 명단·초대 예약,
 * 통계 집계(5명 미만 가리기), 보고서 내보내기(사유 필수·감사 로그). 데이터는 모두 가상이다.
 */

let t: TestDb;
let admin: string;
let c1: string;
let c2: string;
let program: string;
let seq = 0;

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const FROM = new Date(Date.now() - YEAR_MS).toISOString();
const TO = new Date(Date.now() + YEAR_MS).toISOString();

async function grad(dept: string, status = "active") {
  seq += 1;
  const id = await t.createAuthUser(`ops-${seq}@example.test`, {
    name: `가상 운영${seq}`,
  });
  await t.sql(
    `insert into public.graduates (user_id, student_no, dept, degree, grad_date, counselor_id, status)
     values ($1, $2, $3, 'bachelor', '2025-02-20', $4, $5)`,
    [id, `OP${String(seq).padStart(6, "0")}`, dept, c1, status],
  );
  return id;
}

async function auditCount(action: string) {
  const [{ n }] = await t.sql<{ n: number }>(
    `select count(*)::int as n from public.audit_logs where action = $1`,
    [action],
  );
  return n;
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "ops-admin@example.test", "admin", "관리자");
  c1 = await createStaff(t, "ops-c1@example.test", "counselor", "상담사 하나");
  c2 = await createStaff(t, "ops-c2@example.test", "counselor", "상담사 두리");
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
     values ('internship', '가상 인턴십', 'selective', 10, now() - interval '2 days', now() - interval '1 day')
     returning id`,
  );
  program = id;
});
afterAll(() => t.close());

describe("set_program_operators (운영 상담사 지정)", () => {
  it("관리자만, 목록으로 맞추고 같은 목록이면 바뀌지 않으며 바뀔 때만 감사 로그", async () => {
    await expect(
      call(t, c1, "set_program_operators($1, $2)", [program, [c1]]),
    ).rejects.toThrow(/forbidden/);

    const r1 = await call(t, admin, "set_program_operators($1, $2)", [
      program,
      [c1, c2, c1],
    ]);
    expect((r1.added as string[]).sort()).toEqual([c1, c2].sort());
    expect(r1.removed).toEqual([]);
    expect(await auditCount("program_operators_set")).toBe(1);

    const r2 = await call(t, admin, "set_program_operators($1, $2)", [
      program,
      [c2, c1],
    ]);
    expect(r2.added).toEqual([]);
    expect(r2.removed).toEqual([]);
    expect(await auditCount("program_operators_set")).toBe(1);

    const r3 = await call(t, admin, "set_program_operators($1, $2)", [
      program,
      [c2],
    ]);
    expect(r3.removed).toEqual([c1]);
    const ops = await t.sql<{ counselor_id: string }>(
      `select counselor_id from public.program_operators where program_id = $1`,
      [program],
    );
    expect(ops.map((o) => o.counselor_id)).toEqual([c2]);
  });

  it("상담사가 아닌 계정이나 없는 프로그램은 거절", async () => {
    await expect(
      call(t, admin, "set_program_operators($1, $2)", [program, [admin]]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, admin, "set_program_operators($1, $2)", [
        "00000000-0000-0000-0000-000000000000",
        [c1],
      ]),
    ).rejects.toThrow(/not_found/);
  });
});

describe("시스템 메뉴: 작업 이력·기능 스위치", () => {
  it("admin_job_runs는 관리자만, 실패만 거를 수 있다", async () => {
    await t.sql(
      `insert into public.job_runs (job_name, started_at, finished_at, processed_count, error)
       values ('recompute_risk', now() - interval '2 hours', now() - interval '2 hours', 10, null),
              ('send_invites', now() - interval '1 hour', now() - interval '1 hour', 0, 'boom')`,
    );
    await expect(
      t.asUser(c1, `select * from public.admin_job_runs()`),
    ).rejects.toThrow(/forbidden/);
    const all = await t.asUser<Json>(
      admin,
      `select * from public.admin_job_runs()`,
    );
    expect(all.map((r) => r.job_name)).toEqual([
      "send_invites",
      "recompute_risk",
    ]);
    const failed = await t.asUser<Json>(
      admin,
      `select * from public.admin_job_runs(null, true)`,
    );
    expect(failed).toHaveLength(1);
    expect(failed[0].error).toBe("boom");
  });

  it("set_feature_flag는 있는 스위치만 바꾸고, 바꾸면 트리거가 감사 로그를 남긴다", async () => {
    await expect(
      call(t, c1, "set_feature_flag('ai_summary', false)"),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, admin, "set_feature_flag('no_such_flag', true)"),
    ).rejects.toThrow(/not_found/);

    const before = await auditCount("feature_flags_update");
    const r = await call(t, admin, "set_feature_flag('ai_summary', false)");
    expect(r).toMatchObject({
      name: "ai_summary",
      enabled: false,
      changed: true,
    });
    const again = await call(t, admin, "set_feature_flag('ai_summary', false)");
    expect(again.changed).toBe(false);
    expect(await auditCount("feature_flags_update")).toBe(before + 1);

    const flags = await t.asUser<Json>(
      admin,
      `select * from public.admin_feature_flags() where name = 'ai_summary'`,
    );
    expect(flags[0]).toMatchObject({
      enabled: false,
      updated_by: admin,
      updated_by_name: "관리자",
    });
  });
});

describe("명단·초대 발송 예약", () => {
  beforeAll(async () => {
    await t.sql(
      `insert into public.graduate_roster (student_no, name, birth, dept, grad_date, email, invite_count, last_invited_at)
       values ('R001', '가상 명단1', '2000-01-01', '가상학과', '2025-02-20', 'r1@example.test', 0, null),
              ('R002', '가상 명단2', '2000-01-01', '가상학과', '2025-02-20', 'r2@example.test', 1, now() - interval '1 day'),
              ('R003', '가상 명단3', '2000-01-01', '가상학과', '2025-02-20', null, 0, null)`,
    );
  });

  it("roster_invite_status는 관리자만, 이메일을 가리고 열람을 감사 로그에 남긴다", async () => {
    await expect(
      t.asUser(c1, `select * from public.roster_invite_status()`),
    ).rejects.toThrow(/forbidden/);
    const before = await auditCount("roster_viewed");
    const rows = await t.asUser<Json>(
      admin,
      `select * from public.roster_invite_status('명단', 'unregistered')`,
    );
    expect(rows.map((r) => r.student_no)).toEqual(["R001", "R002", "R003"]);
    expect(rows[0].email_masked).toBe("r***@example.test");
    expect(await auditCount("roster_viewed")).toBe(before + 1);
  });

  it("request_invites는 이메일 있는 미가입자만 예약하고, 다시 눌러도 늘지 않는다", async () => {
    const r = await call(t, admin, "request_invites($1)", [
      ["R002", "R003", "NOPE"],
    ]);
    expect(r).toEqual({ requested: 1, skipped: ["NOPE", "R003"] });
    const again = await call(t, admin, "request_invites($1)", [["R002"]]);
    expect(again).toEqual({ requested: 0, skipped: ["R002"] });
  });

  it("예약 작업의 invite_targets()가 예약된 학번을 일정과 상관없이 넣고, record_invites_sent가 예약을 처리한다", async () => {
    const targets = await t.asService<{ student_no: string }>(
      `select student_no from public.invite_targets()`,
    );
    // R001: 첫 발송, R002: 재발송 날짜 전이지만 예약됨
    expect(targets.map((x) => x.student_no)).toEqual(["R001", "R002"]);

    await t.asService(`select public.record_invites_sent($1)`, [["R002"]]);
    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int as n from public.invite_send_requests where processed_at is null`,
    );
    expect(n).toBe(0);
    const after = await t.asService<{ student_no: string }>(
      `select student_no from public.invite_targets()`,
    );
    expect(after.map((x) => x.student_no)).toEqual(["R001"]);
  });
});

describe("stats_overview (통계, 5명 미만 가리기)", () => {
  let small: string[];
  beforeAll(async () => {
    // 큰 학과 6명(5명 미취업, 1명 취업), 작은 학과 2명
    const big: string[] = [];
    for (let i = 0; i < 5; i += 1) big.push(await grad("통계큰학과"));
    big.push(await grad("통계큰학과", "employed"));
    small = [await grad("통계작은학과"), await grad("통계작은학과")];
    for (const g of big.slice(0, 5))
      await t.sql(
        `insert into public.checkins (graduate_id, status) values ($1, 'job_seeking')`,
        [g],
      );
    await t.sql(
      `insert into public.counseling_sessions (graduate_id, counselor_id, status) values ($1, $2, 'booked')`,
      [big[0], c1],
    );
  });

  it("상담사·관리자만 볼 수 있다", async () => {
    const g = small[0];
    await expect(
      call(t, g, "stats_overview($1, $2)", [FROM, TO]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, admin, "stats_overview($1, $2)", [TO, FROM]),
    ).rejects.toThrow(/invalid_input/);
  });

  it('사람 수 1~4와 분모·분자 1~4인 비율은 "<5"로 가린다', async () => {
    const r = await call(t, c1, "stats_overview($1, $2)", [FROM, TO]);
    const depts = r.departments as Json[];
    const big = depts.find((d) => d.dept === "통계큰학과")!;
    expect(big).toMatchObject({
      graduates: 6,
      not_employed: 5,
      checkin_responded: 5,
      checkin_rate: 100,
      checked_in: 5,
      counseling_converted: "<5",
      counseling_rate: "<5",
      employment_confirmed: 0,
    });
    const smallDept = depts.find((d) => d.dept === "통계작은학과")!;
    expect(smallDept).toMatchObject({
      graduates: "<5",
      not_employed: "<5",
      checkin_responded: 0,
      checkin_rate: "<5",
    });
    expect(r.kpis).toHaveProperty("overbooked_seats");
  });

  it("프로그램은 경쟁률을 그대로, 수료·불참은 가려서 보여 준다", async () => {
    const r = await call(t, admin, "stats_overview($1, $2)", [FROM, TO]);
    const p = (r.programs as Json[]).find((x) => x.program_id === program)!;
    expect(p).toMatchObject({
      capacity: 10,
      applied: 0,
      completed: 0,
      completion_rate: null,
    });
  });
});

describe("export_report_rows (보고서 내보내기)", () => {
  it("관리자만, 사유가 필요하고, 내보내면 감사 로그를 남긴다", async () => {
    await expect(
      call(t, c1, "export_report_rows('departments', $1, $2, '월간 보고')", [
        FROM,
        TO,
      ]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, admin, "export_report_rows('departments', $1, $2, '  ')", [
        FROM,
        TO,
      ]),
    ).rejects.toThrow(/reason_required/);
    await expect(
      call(t, admin, "export_report_rows('nope', $1, $2, '사유')", [FROM, TO]),
    ).rejects.toThrow(/invalid_input/);

    const before = await auditCount("report_exported");
    const r = await call(
      t,
      admin,
      "export_report_rows('departments', $1, $2, '월간 보고')",
      [FROM, TO],
    );
    expect(r).toMatchObject({
      type: "departments",
      exported_by: admin,
      exported_by_name: "관리자",
      reason: "월간 보고",
    });
    expect((r.columns as string[])[0]).toBe("dept");
    expect(await auditCount("report_exported")).toBe(before + 1);
    const [log] = await t.sql<{ detail: Json; actor_id: string }>(
      `select detail, actor_id from public.audit_logs where action = 'report_exported' order by id desc limit 1`,
    );
    expect(log.actor_id).toBe(admin);
    expect(log.detail.reason).toBe("월간 보고");
  });

  it("취업 확인 목록은 학번을 포함한다", async () => {
    const g = await grad("통계큰학과", "employed");
    await t.sql(
      `insert into public.employments (graduate_id, company, job_title, start_date, verified_by, verified_at)
       values ($1, '가상회사', '가상직무', '2026-03-02', $2, now())`,
      [g, c1],
    );
    const r = await call(
      t,
      admin,
      "export_report_rows('employments', $1, $2, '취업통계 대조')",
      [FROM, TO],
    );
    const rows = r.rows as Json[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      company: "가상회사",
      verified_by_name: "상담사 하나",
      has_proof: false,
    });
    expect(rows[0].student_no).toMatch(/^OP/);
  });
});
