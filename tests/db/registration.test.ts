import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { createStaff } from "./fixtures";

/** E3 인증·가입: auth 트리거, import_roster_rows, register_graduate, save_consent (모두 가상 데이터) */

let t: TestDb;
let admin: string;
let counselor: string;

const ROSTER = [
  {
    student_no: "R0000001",
    name: "가상 일번",
    birth: "2001-03-04",
    dept: "가상학과",
    degree: "학사",
    grad_date: "2026-02-20",
    email: "one@example.test",
  },
  {
    student_no: "R0000002",
    name: "가상 이번",
    birth: "2000-12-31",
    dept: "없는학과",
    degree: "bachelor",
    grad_date: "2025-08-20",
  },
  {
    student_no: "R0000003",
    name: "가상 삼번",
    birth: "1999-01-01",
    dept: "가상학과",
    degree: "master",
    grad_date: "2026-02-20",
  },
];

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "roster-admin@example.test", "admin", "관리자");
  counselor = await createStaff(
    t,
    "dept-counselor@example.test",
    "counselor",
    "학과 상담사",
  );
  await t.sql(
    `insert into public.departments (dept, default_counselor_id) values ('가상학과', $1)`,
    [counselor],
  );
});
afterAll(() => t.close());

type Result = {
  graduate_id: string;
  approval_status: string;
  code: string | null;
  counselor_id: string | null;
};

async function register(
  uid: string,
  studentNo: string,
  name: string,
  birth: string,
  email: string,
) {
  const [row] = await t.asUser<{ r: Result }>(
    uid,
    `select public.register_graduate($1, $2, $3, $4) as r`,
    [studentNo, name, birth, email],
  );
  return row.r;
}

describe("auth.users → public.users 트리거", () => {
  it("가입하면 graduate 역할로 users 행이 생기고 이름을 메타데이터에서 가져온다", async () => {
    const id = await t.createAuthUser("new@example.test", {
      name: "가상 신규",
    });
    expect(
      await t.sql(
        `select role, email, name, is_active from public.users where id = $1`,
        [id],
      ),
    ).toEqual([
      {
        role: "graduate",
        email: "new@example.test",
        name: "가상 신규",
        is_active: true,
      },
    ]);
  });

  it("사용자가 고칠 수 있는 user_metadata의 role은 무시하고 app_metadata의 role만 쓴다", async () => {
    const sneaky = await t.createAuthUser("sneaky@example.test", {
      role: "admin",
    });
    expect(
      await t.sql(`select role from public.users where id = $1`, [sneaky]),
    ).toEqual([{ role: "graduate" }]);
    const [{ id }] = await t.sql<{ id: string }>(
      `insert into auth.users (email, raw_app_meta_data) values ('staff@example.test', '{"role":"counselor"}') returning id`,
    );
    expect(
      await t.sql(`select role from public.users where id = $1`, [id]),
    ).toEqual([{ role: "counselor" }]);
  });

  it("auth 이메일이 바뀌면 users.email도 바뀐다", async () => {
    const id = await t.createAuthUser("before@example.test");
    await t.sql(
      `update auth.users set email = 'after@example.test' where id = $1`,
      [id],
    );
    expect(
      await t.sql(`select email from public.users where id = $1`, [id]),
    ).toEqual([{ email: "after@example.test" }]);
  });
});

describe("import_roster_rows", () => {
  it("관리자가 올리면 올바른 행은 넣고 오류 행은 번호와 코드로 돌려준다", async () => {
    const rows = [
      ...ROSTER,
      {
        student_no: "",
        name: "x",
        birth: "2000-01-01",
        dept: "d",
        grad_date: "2026-02-20",
      },
      {
        student_no: "R0000009",
        name: "가상",
        birth: "2000-13-45",
        dept: "d",
        grad_date: "2026-02-20",
      },
      {
        student_no: "R0000010",
        name: "가상",
        birth: "2000-01-01",
        dept: "d",
        degree: "기타",
        grad_date: "2026-02-20",
      },
      {
        student_no: "R0000011",
        name: "가상",
        birth: "2000-01-01",
        dept: "d",
        grad_date: "2026-02-20",
        email: "not-an-email",
      },
      ROSTER[0],
    ];
    const [{ r }] = await t.asUser<{
      r: { inserted: number; updated: number; errors: unknown[] };
    }>(admin, `select public.import_roster_rows($1) as r`, [
      JSON.stringify(rows),
    ]);
    expect(r.inserted).toBe(3);
    expect(r.updated).toBe(0);
    expect(r.errors).toEqual([
      { row: 4, student_no: null, code: "missing_student_no" },
      { row: 5, student_no: "R0000009", code: "invalid_birth" },
      { row: 6, student_no: "R0000010", code: "invalid_degree" },
      { row: 7, student_no: "R0000011", code: "invalid_email" },
      { row: 8, student_no: "R0000001", code: "duplicate_in_file" },
    ]);
    expect(
      await t.sql(
        `select degree from public.graduate_roster where student_no = 'R0000001'`,
      ),
    ).toEqual([{ degree: "bachelor" }]);
  });

  it("같은 명단을 다시 올리면 새로 넣지 않고 고친다 (멱등)", async () => {
    const [{ r }] = await t.asUser<{
      r: { inserted: number; updated: number };
    }>(admin, `select public.import_roster_rows($1) as r`, [
      JSON.stringify(ROSTER),
    ]);
    expect(r).toMatchObject({ inserted: 0, updated: 3 });
    expect(
      await t.sql(`select count(*)::int as n from public.graduate_roster`),
    ).toEqual([{ n: 3 }]);
  });

  it("관리자가 아니면 부를 수 없고, 명단 테이블을 직접 읽을 수도 없다", async () => {
    await expect(
      t.asUser(counselor, `select public.import_roster_rows('[]')`),
    ).rejects.toThrow("forbidden");
    await expect(
      t.asUser(counselor, `select * from public.graduate_roster`),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asUser(admin, `select * from public.graduate_roster`),
    ).rejects.toThrow(/permission denied/);
    const [{ r }] = await t.asService<{ r: { updated: number } }>(
      `select public.import_roster_rows($1) as r`,
      [JSON.stringify([ROSTER[2]])],
    );
    expect(r.updated).toBe(1);
  });
});

describe("register_graduate", () => {
  let g1: string;

  it("명단과 일치하면 승인 상태로 가입하고 학과 기본 상담사를 담당으로 배정한다", async () => {
    g1 = await t.createAuthUser("one@example.test");
    const r = await register(
      g1,
      "R0000001",
      "가상 일번",
      "010304",
      "one@example.test",
    );
    expect(r).toEqual({
      graduate_id: g1,
      approval_status: "approved",
      code: null,
      counselor_id: counselor,
    });
    expect(
      await t.sql(
        `select dept, degree, grad_date::text, status, counselor_id from public.graduates where user_id = $1`,
        [g1],
      ),
    ).toEqual([
      {
        dept: "가상학과",
        degree: "bachelor",
        grad_date: "2026-02-20",
        status: "invited",
        counselor_id: counselor,
      },
    ]);
    const [roster] = await t.sql<{ registered_at: string | null }>(
      `select registered_at from public.graduate_roster where student_no = 'R0000001'`,
    );
    expect(roster.registered_at).not.toBeNull();
    expect(
      await t.sql(`select name from public.users where id = $1`, [g1]),
    ).toEqual([{ name: "가상 일번" }]);
    // 상태 이력: 본인이 만든 초대됨
    expect(
      await t.sql(
        `select from_status, to_status, actor_type from public.status_history where graduate_id = $1`,
        [g1],
      ),
    ).toEqual([
      { from_status: null, to_status: "invited", actor_type: "self" },
    ]);
  });

  it("같은 계정이 같은 내용으로 다시 부르면 같은 결과를 돌려준다 (멱등)", async () => {
    const r = await register(
      g1,
      "R0000001",
      "가상 일번",
      "20010304",
      "one@example.test",
    );
    expect(r).toEqual({
      graduate_id: g1,
      approval_status: "approved",
      code: null,
      counselor_id: counselor,
    });
    expect(
      await t.sql(
        `select count(*)::int as n from public.graduates where student_no = 'R0000001'`,
      ),
    ).toEqual([{ n: 1 }]);
  });

  it("다른 계정이 같은 학번으로 가입하면 already_registered (기존 이메일 일부를 detail로)", async () => {
    const other = await t.createAuthUser("dup@example.test");
    let err: { message: string; detail?: string } | undefined;
    try {
      await register(
        other,
        "R0000001",
        "가상 일번",
        "010304",
        "dup@example.test",
      );
    } catch (e) {
      err = e as typeof err;
    }
    expect(err?.message).toBe("already_registered");
    expect(err?.detail).toBe("o***@example.test");
    expect(
      await t.sql(`select 1 from public.graduates where user_id = $1`, [other]),
    ).toEqual([]);
  });

  it("이미 가입한 계정이 다른 학번으로 부르면 already_registered", async () => {
    await expect(
      register(g1, "R0000003", "가상 삼번", "990101", "one@example.test"),
    ).rejects.toThrow("already_registered");
  });

  it("명단에 없는 학번이면 승인 대기로 가입하고 code = roster_not_found", async () => {
    const g = await t.createAuthUser("transfer@example.test");
    const r = await register(
      g,
      "X9999999",
      "가상 편입",
      "020202",
      "transfer@example.test",
    );
    expect(r).toEqual({
      graduate_id: g,
      approval_status: "pending",
      code: "roster_not_found",
      counselor_id: null,
    });
    expect(
      await t.sql(
        `select approval_status, dept from public.graduates where user_id = $1`,
        [g],
      ),
    ).toEqual([{ approval_status: "pending", dept: null }]);
    // 재호출도 같은 결과
    expect(
      await register(
        g,
        "X9999999",
        "가상 편입",
        "020202",
        "transfer@example.test",
      ),
    ).toEqual(r);
  });

  it("명단의 학번인데 이름·생년월일이 다르면 가입하지 않고 roster_not_found", async () => {
    const g = await t.createAuthUser("wrong@example.test");
    await expect(
      register(g, "R0000003", "가상 삼번", "990102", "wrong@example.test"),
    ).rejects.toThrow("roster_not_found");
    await expect(
      register(g, "R0000003", "다른 이름", "990101", "wrong@example.test"),
    ).rejects.toThrow("roster_not_found");
    expect(
      await t.sql(`select 1 from public.graduates where user_id = $1`, [g]),
    ).toEqual([]);
  });

  it("입력이 잘못됐거나 계정 이메일과 다르면 invalid_input", async () => {
    const g = await t.createAuthUser("input@example.test");
    await expect(
      register(g, "R0000003", "가상 삼번", "9901", "input@example.test"),
    ).rejects.toThrow("invalid_input");
    await expect(
      register(g, " ", "가상 삼번", "990101", "input@example.test"),
    ).rejects.toThrow("invalid_input");
    await expect(
      register(g, "R0000003", "가상 삼번", "990101", "someone@example.test"),
    ).rejects.toThrow("invalid_input");
  });

  it("상담사·관리자 계정과 로그인 전 사용자는 가입할 수 없다", async () => {
    await expect(
      register(
        counselor,
        "R0000003",
        "가상 삼번",
        "990101",
        "dept-counselor@example.test",
      ),
    ).rejects.toThrow("forbidden");
    await expect(
      t.asAnon(
        `select public.register_graduate('R0000003', '가상 삼번', '990101', 'a@example.test')`,
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("save_consent", () => {
  it("필수 동의 시각은 처음 한 번만 남기고 선택 항목은 덮어쓴다", async () => {
    const g = await t.createAuthUser("three@example.test");
    await register(g, "R0000003", "가상 삼번", "990101", "three@example.test");
    const [{ r: first }] = await t.asUser<{ r: { consent_at: string } }>(
      g,
      `select public.save_consent('{"notifications": true, "mood_share": false}') as r`,
    );
    const [{ r: second }] = await t.asUser<{
      r: { consent_at: string; consent_optional: object };
    }>(g, `select public.save_consent('{"notifications": false}') as r`);
    expect(second.consent_at).toBe(first.consent_at);
    expect(second.consent_optional).toEqual({ notifications: false });
  });

  it("알 수 없는 항목이나 가입 전이면 거절", async () => {
    const g = await t.createAuthUser("noreg@example.test");
    await expect(
      t.asUser(g, `select public.save_consent('{"notifications": true}')`),
    ).rejects.toThrow("not_registered");
    await expect(
      t.asUser(g, `select public.save_consent('{"marketing": true}')`),
    ).rejects.toThrow("invalid_input");
  });
});
