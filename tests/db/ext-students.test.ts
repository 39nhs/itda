import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  PROFILE,
  answers,
  errorOf,
  makeStaff,
  submit,
} from "./graduate-helpers";

/**
 * X3 재학생 연계 (설계서 "재학생(4학년) 단계 연계"). 모두 가상 데이터.
 * 날짜는 실행하는 날 기준으로 만든다 (학위수여일이 미래여야 예비 졸업생이 된다).
 */

let t: TestDb;
let admin: string;
let deptCounselor: string;

const DAY = 86_400_000;
const kstDate = (ms: number) =>
  new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
const inDays = (n: number) => kstDate(Date.now() + n * DAY);

let seq = 0;

async function setStudents(on: boolean) {
  await t.sql(
    `update public.feature_flags set enabled = $1 where name = 'students'`,
    [on],
  );
}

type ImportResult = {
  inserted: number;
  updated: number;
  errors: { row: number; student_no: string | null; code: string }[];
  students: number;
};

async function importRows(rows: Record<string, unknown>[]) {
  const [r] = await t.asUser<{ r: ImportResult }>(
    admin,
    `select public.import_roster_with_kind($1::jsonb) as r`,
    [JSON.stringify(rows)],
  );
  return r.r;
}

function rosterRow(studentNo: string, gradDate: string, kind = "재학생") {
  return {
    student_no: studentNo,
    name: `가상 재학생${studentNo}`,
    birth: "2003-05-06",
    dept: "가상학과",
    degree: "학사",
    grad_date: gradDate,
    email: `${studentNo.toLowerCase()}@example.test`,
    roster_kind: kind,
  };
}

/** 재학생 명단에 올리고 가입까지 (본인 확인 → 동의) */
async function registerStudent(gradDate: string) {
  seq += 1;
  const no = `ST${String(seq).padStart(6, "0")}`;
  const res = await importRows([rosterRow(no, gradDate)]);
  expect(res.errors).toEqual([]);
  const email = `${no.toLowerCase()}@example.test`;
  const uid = await t.createAuthUser(email, { name: `가상 재학생${no}` });
  await t.asUser(uid, `select public.register_graduate($1, $2, $3, $4)`, [
    no,
    `가상 재학생${no}`,
    "030506",
    email,
  ]);
  await t.asUser(uid, `select public.save_consent('{"notifications": true}')`);
  return { uid, no };
}

async function gradRow(uid: string) {
  const [g] = await t.sql<{
    status: string;
    counselor_id: string | null;
    next_checkin_at: string | null;
    grad_date: string;
  }>(
    `select status, counselor_id, next_checkin_at, grad_date::text from public.graduates where user_id = $1`,
    [uid],
  );
  return g;
}

async function runLifecycle(now: string) {
  const [r] = await t.asService<{ r: Record<string, number> }>(
    `select public.students_lifecycle($1::timestamptz) as r`,
    [now],
  );
  return r.r;
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await makeStaff(t, "admin", "재학생 관리자");
  deptCounselor = await makeStaff(t, "counselor", "재학생 학과 상담사");
  await t.sql(
    `insert into public.departments (dept, default_counselor_id) values ('가상학과', $1)`,
    [deptCounselor],
  );
});
afterAll(() => t.close());

describe("기능 스위치 (기본 꺼짐)", () => {
  it("students 스위치는 처음에 꺼져 있다", async () => {
    const [f] = await t.sql<{ enabled: boolean }>(
      `select enabled from public.feature_flags where name = 'students'`,
    );
    expect(f.enabled).toBe(false);
  });

  it("꺼져 있으면 재학생 행은 오류 행(students_disabled)이고 졸업생 행만 들어간다", async () => {
    const res = await importRows([
      rosterRow("OFF0001", inDays(200)),
      rosterRow("OFF0002", "2026-02-20", ""),
    ]);
    expect(res.inserted).toBe(1);
    expect(res.errors).toEqual([
      { row: 1, student_no: "OFF0001", code: "students_disabled" },
    ]);
  });

  it("꺼져 있으면 진로 확인을 보낼 수 없다", async () => {
    await setStudents(true);
    const { uid } = await registerStudent(inDays(20));
    await setStudents(false);
    const e = await errorOf(
      t.asUser(uid, `select public.submit_career_check('employed')`),
    );
    expect(e.message).toBe("feature_disabled");
    await setStudents(true);
  });
});

describe("명단 구분 칸과 가입", () => {
  beforeAll(() => setStudents(true));

  it("모르는 구분 값은 오류 행이고, 오류 행 번호는 올린 배열 기준이다", async () => {
    const res = await importRows([
      rosterRow("KIND001", inDays(200)),
      rosterRow("KIND002", inDays(200), "휴학생"),
      { ...rosterRow("KIND003", inDays(200)), name: "" },
    ]);
    expect(res.inserted).toBe(1);
    expect(res.errors).toEqual([
      { row: 2, student_no: "KIND002", code: "invalid_roster_kind" },
      { row: 3, student_no: "KIND003", code: "missing_name" },
    ]);
    const [r] = await t.sql<{ roster_kind: string }>(
      `select roster_kind from public.graduate_roster where student_no = 'KIND001'`,
    );
    expect(r.roster_kind).toBe("student");
  });

  it("재학생 명단으로 가입하면 예비 졸업생이 되고 담당 배정은 미룬다", async () => {
    const { uid } = await registerStudent(inDays(200));
    const g = await gradRow(uid);
    expect(g.status).toBe("pre_graduate");
    expect(g.counselor_id).toBeNull();
    expect(g.next_checkin_at).toBeNull();
    const hist = await t.sql<{ from_status: string | null; to_status: string }>(
      `select from_status, to_status from public.status_history where graduate_id = $1`,
      [uid],
    );
    expect(hist).toEqual([{ from_status: null, to_status: "pre_graduate" }]);
  });

  it("체크인 1회를 해도 예비 졸업생으로 남고 30일 리마인드 대상이 아니다", async () => {
    const { uid } = await registerStudent(inDays(200));
    const r = await submit(t, uid, {
      ...answers(),
      profile: { ...PROFILE, grad_date: undefined },
    });
    expect(r.graduate_status).toBe("pre_graduate");
    expect(r.next_checkin_at).toBeNull();
  });

  it("졸업생 명단을 같은 학번으로 다시 올리면 구분과 학위수여일이 합쳐지고 계정은 하나다", async () => {
    const { uid, no } = await registerStudent(inDays(200));
    const res = await importRows([{ ...rosterRow(no, inDays(150), "졸업생") }]);
    expect(res).toMatchObject({ inserted: 0, updated: 1, errors: [] });
    const [r] = await t.sql<{ roster_kind: string; registered_at: string }>(
      `select roster_kind, registered_at from public.graduate_roster where student_no = $1`,
      [no],
    );
    expect(r.roster_kind).toBe("graduate");
    expect(r.registered_at).not.toBeNull();
    const g = await gradRow(uid);
    expect(g.status).toBe("pre_graduate");
    expect(g.grad_date).toBe(inDays(150));
    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int n from public.graduates where student_no = $1`,
      [no],
    );
    expect(n).toBe(1);
  });

  it("스위치를 끈 뒤에는 재학생 명단으로 가입할 수 없다", async () => {
    seq += 1;
    const no = `SX${String(seq).padStart(6, "0")}`;
    await importRows([rosterRow(no, inDays(200))]);
    await setStudents(false);
    const email = `${no.toLowerCase()}@example.test`;
    const uid = await t.createAuthUser(email, { name: `가상 재학생${no}` });
    const e = await errorOf(
      t.asUser(uid, `select public.register_graduate($1, $2, '030506', $3)`, [
        no,
        `가상 재학생${no}`,
        email,
      ]),
    );
    expect(e).toMatchObject({
      message: "roster_not_found",
      detail: "students_disabled",
    });
    await setStudents(true);
  });

  it("졸업생 명단 가입은 그대로 초대됨이다", async () => {
    await importRows([rosterRow("GR00001", "2026-02-20", "graduate")]);
    const uid = await t.createAuthUser("gr00001@example.test", {});
    await t.asUser(
      uid,
      `select public.register_graduate($1, $2, '030506', $3)`,
      ["GR00001", "가상 재학생GR00001", "gr00001@example.test"],
    );
    expect((await gradRow(uid)).status).toBe("invited");
  });
});

describe("졸업 1개월 전 진로 확인", () => {
  beforeAll(() => setStudents(true));

  it("학위수여일 1개월 전이 아니면 not_open", async () => {
    const { uid } = await registerStudent(inDays(200));
    const e = await errorOf(
      t.asUser(uid, `select public.submit_career_check('undecided')`),
    );
    expect(e.message).toBe("not_open");
  });

  it("예약 작업이 1개월 전이 된 예비 졸업생에게 요청 알림을 한 번만 예약한다", async () => {
    const { uid } = await registerStudent(inDays(20));
    const first = await runLifecycle(new Date().toISOString());
    expect(first.career_check_requested).toBeGreaterThanOrEqual(1);
    await runLifecycle(new Date().toISOString());
    const rows = await t.sql<{ type: string }>(
      `select type from public.notifications where user_id = $1 and type = 'pre_graduate_career_check'`,
      [uid],
    );
    expect(rows).toHaveLength(1);
  });

  it("취업 확정이면 취업 등록 화면으로 보낸다", async () => {
    const { uid } = await registerStudent(inDays(20));
    const [r] = await t.asUser<{ r: Record<string, unknown> }>(
      uid,
      `select public.submit_career_check('employed') as r`,
    );
    expect(r.r).toMatchObject({
      outcome: "employed",
      next_step: "report_employment",
    });
    expect((await gradRow(uid)).counselor_id).toBeNull();
  });

  it("미확정이면 학과 기본 상담사를 배정하고 할 일·알림을 만든다 (두 번 보내도 한 번)", async () => {
    const { uid } = await registerStudent(inDays(20));
    for (let i = 0; i < 2; i += 1) {
      const [r] = await t.asUser<{ r: Record<string, unknown> }>(
        uid,
        `select public.submit_career_check('undecided') as r`,
      );
      expect(r.r).toMatchObject({
        outcome: "undecided",
        next_step: "counseling",
        counselor_assigned: true,
      });
    }
    expect((await gradRow(uid)).counselor_id).toBe(deptCounselor);
    const tasks = await t.sql(
      `select 1 from public.counselor_tasks where graduate_id = $1 and kind = 'next_contact' and done_at is null`,
      [uid],
    );
    expect(tasks).toHaveLength(1);
    const notes = await t.sql(
      `select 1 from public.notifications where user_id = $1 and type = 'pre_graduate_assigned'`,
      [deptCounselor],
    );
    expect(notes.length).toBeGreaterThanOrEqual(1);
  });

  it("예비 졸업생이 아니면 not_pre_graduate, 잘못된 답은 invalid_input", async () => {
    const { uid } = await registerStudent(inDays(20));
    const e1 = await errorOf(
      t.asUser(uid, `select public.submit_career_check('maybe')`),
    );
    expect(e1).toMatchObject({ message: "invalid_input", detail: "outcome" });
    await t.sql(
      `update public.graduates set status = 'active' where user_id = $1`,
      [uid],
    );
    const e2 = await errorOf(
      t.asUser(uid, `select public.submit_career_check('employed')`),
    );
    expect(e2.message).toBe("not_pre_graduate");
  });

  it("anon은 재학생 함수를 부를 수 없다", async () => {
    for (const sql of [
      `select public.submit_career_check('employed')`,
      `select public.my_pre_graduate_status()`,
      `select public.import_roster_with_kind('[]')`,
      `select public.students_lifecycle(now())`,
    ]) {
      await expect(t.asAnon(sql)).rejects.toThrow(/permission denied/);
    }
  });

  it("졸업생은 다른 사람의 재학생 기록을 읽지 못한다", async () => {
    const a = await registerStudent(inDays(20));
    const b = await registerStudent(inDays(20));
    await t.asUser(b.uid, `select public.submit_career_check('employed')`);
    const rows = await t.asUser(
      a.uid,
      `select * from public.pre_graduate_checks where graduate_id = $1`,
      [b.uid],
    );
    expect(rows).toHaveLength(0);
    const mine = await t.asUser<{ r: Record<string, unknown> }>(
      b.uid,
      `select public.my_pre_graduate_status() as r`,
    );
    expect(mine[0].r).toMatchObject({
      enabled: true,
      pre_graduate: true,
      career_check_open: true,
      outcome: "employed",
    });
  });
});

describe("학위수여일 계정 전환과 환영 메일", () => {
  beforeAll(() => setStudents(true));

  it("학위수여일에 같은 계정이 활동 중으로 바뀌고, 전환한 날부터 30일 리마인드가 시작된다", async () => {
    const grad = inDays(40);
    const { uid } = await registerStudent(grad);
    // 재학생 때 체크인 (오래전)
    await submit(t, uid, {
      ...answers(),
      profile: { ...PROFILE, grad_date: undefined },
    });
    await t.sql(
      `update public.checkins set created_at = now() - interval '100 days' where graduate_id = $1`,
      [uid],
    );
    const at = `${grad}T03:00:00+09:00`;
    const res = await runLifecycle(at);
    expect(res.converted).toBeGreaterThanOrEqual(1);

    const g = await gradRow(uid);
    expect(g.status).toBe("active");
    expect(g.counselor_id).toBe(deptCounselor);
    const hist = await t.sql<{ actor_type: string }>(
      `select actor_type from public.status_history
       where graduate_id = $1 and from_status = 'pre_graduate' and to_status = 'active'`,
      [uid],
    );
    expect(hist).toEqual([{ actor_type: "system" }]);
    // 다음 체크인 = 전환 시각 + 30일 (재학생 때 체크인 + 30일이 아니라)
    const [{ days }] = await t.sql<{ days: number }>(
      `select round(extract(epoch from (g.next_checkin_at - h.created_at)) / 86400)::int as days
       from public.graduates g
       join public.status_history h on h.graduate_id = g.user_id and h.to_status = 'active'
       where g.user_id = $1`,
      [uid],
    );
    expect(days).toBe(30);
    // 매일 도는 update_lifecycle이 다시 계산해도 같다
    const before = g.next_checkin_at;
    await t.asService(`select public.update_lifecycle(now())`);
    expect((await gradRow(uid)).next_checkin_at).toEqual(before);
  });

  it("전환한 계정에 환영 메일(추천 프로그램 목록 포함)을 한 번만 예약한다", async () => {
    const grad = inDays(45);
    const { uid } = await registerStudent(grad);
    const at = `${grad}T03:00:00+09:00`;
    await runLifecycle(at);
    await runLifecycle(at);
    const rows = await t.sql<{ payload: { programs: unknown[] } }>(
      `select payload from public.notifications where user_id = $1 and type = 'graduate_welcome'`,
      [uid],
    );
    expect(rows).toHaveLength(1);
    expect(Array.isArray(rows[0].payload.programs)).toBe(true);
    expect(rows[0].payload.programs.length).toBeLessThanOrEqual(3);
  });

  it("스위치가 꺼져도 이미 가입한 예비 졸업생은 학위수여일에 전환된다", async () => {
    const grad = inDays(50);
    const { uid } = await registerStudent(grad);
    await setStudents(false);
    await runLifecycle(`${grad}T03:00:00+09:00`);
    expect((await gradRow(uid)).status).toBe("active");
    await setStudents(true);
  });

  it("run_job으로 돌리면 job_runs에 남는다", async () => {
    const [r] = await t.asService<{ r: { error: string | null } }>(
      `select public.run_job('students_lifecycle') as r`,
    );
    expect(r.r.error).toBeNull();
    const runs = await t.sql(
      `select 1 from public.job_runs where job_name = 'students_lifecycle' and finished_at is not null`,
    );
    expect(runs.length).toBeGreaterThanOrEqual(1);
  });
});

describe("상태 전이표", () => {
  it("예비 졸업생 칸", async () => {
    const [r] = await t.sql<Record<string, boolean>>(
      `select
         public.is_valid_status_transition(null, 'pre_graduate') as from_null,
         public.is_valid_status_transition('pre_graduate', 'active') as to_active,
         public.is_valid_status_transition('pre_graduate', 'pending_employment') as to_pending,
         public.is_valid_status_transition('pending_employment', 'pre_graduate') as reject_back,
         public.is_valid_status_transition('pre_graduate', 'closed') as to_closed,
         public.is_valid_status_transition('pre_graduate', 'resting') as to_resting,
         public.is_valid_status_transition('active', 'pre_graduate') as back_to_pre,
         public.is_valid_status_transition('invited', 'active') as old_rule`,
    );
    expect(r).toEqual({
      from_null: true,
      to_active: true,
      to_pending: true,
      reject_back: true,
      to_closed: true,
      to_resting: false,
      back_to_pre: false,
      old_rule: true,
    });
  });
});
