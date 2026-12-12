import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { createStaff } from "./fixtures";
import { call, notificationsOf, type Json } from "./staff-fixtures";

/**
 * 20261217003000_dept_reports.sql (X5 학과별 리포트·교수 뷰): 교수 역할과 학과 매핑, 교수 RLS(개인 행 불가),
 * 학과 리포트 생성·5명 미만 가리기·열람 권한, 추천 요청과 관리자 검토, 취업통계 대응 CSV 행. 데이터는 모두 가상이다.
 */

const DEPT_A = "가상학과가";
const DEPT_B = "가상학과나";

let t: TestDb;
let admin: string;
let c1: string;
let profA: string;
let profB: string;
let program: string;
let month: string;
let seq = 0;
const gradsA: string[] = [];
const gradsB: string[] = [];

async function grad(dept: string, status = "active") {
  seq += 1;
  const id = await t.createAuthUser(`dr-${seq}@example.test`, {
    name: `가상 학생${seq}`,
  });
  await t.sql(
    `insert into public.graduates (user_id, student_no, dept, degree, grad_date, counselor_id, status)
     values ($1, $2, $3, 'bachelor', '2025-02-20', $4, $5)`,
    [id, `DR${String(seq).padStart(6, "0")}`, dept, c1, status],
  );
  return id;
}

async function rejects(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  return "(성공함)";
}

/** 교수 세션으로 읽은 행 수. 권한 자체가 없으면(permission denied) -1 */
async function visibleRows(
  uid: string,
  table: string,
  columns = "*",
): Promise<number> {
  try {
    const rows = await t.asUser(uid, `select ${columns} from public.${table}`);
    return rows.length;
  } catch (e) {
    if (/permission denied/.test((e as Error).message)) return -1;
    throw e;
  }
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "dr-admin@example.test", "admin", "관리자");
  c1 = await createStaff(t, "dr-c1@example.test", "counselor", "상담사 하나");
  profA = await t.createAuthUser("dr-prof-a@example.test", { name: "교수 가" });
  profB = await t.createAuthUser("dr-prof-b@example.test", { name: "교수 나" });

  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
     values ('training', '가상 직무 교육', 'first_come', 30, now() - interval '1 hour', now() + interval '7 days')
     returning id`,
  );
  program = id;

  // 학과 가: 7명 (활동 중 6, 취업 1), 학과 나: 2명 (5명 미만)
  for (let i = 0; i < 6; i += 1) gradsA.push(await grad(DEPT_A));
  gradsA.push(await grad(DEPT_A, "employed"));
  for (let i = 0; i < 2; i += 1) gradsB.push(await grad(DEPT_B));

  // 체크인: 학과 가 5명, 학과 나 1명
  for (const g of [...gradsA.slice(0, 5), gradsB[0]])
    await t.sql(
      `insert into public.checkins (graduate_id, status) values ($1, 'job_seeking')`,
      [g],
    );
  // 신청: 학과 가 5명
  for (const g of gradsA.slice(0, 5))
    await t.sql(
      `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'submitted')`,
      [program, g],
    );
  // 확인된 취업: 학과 가 1건(증빙 있음)
  await t.sql(
    `insert into public.employments (graduate_id, company, job_title, start_date, proof_file_url, verified_by, verified_at)
     values ($1, '가상 주식회사', '마케팅', current_date, $3, $2, now())`,
    [gradsA[6], c1, `${gradsA[6]}/employment/x.pdf`],
  );

  const [{ m }] = await t.sql<{ m: string }>(
    `select to_char(date_trunc('month', now() at time zone 'Asia/Seoul'), 'YYYY-MM') as m`,
  );
  month = m;
});
afterAll(() => t.close());

describe("교수 역할과 학과 매핑", () => {
  it("users.role 제약이 professor를 받고 모르는 값은 막는다", async () => {
    const tmp = await t.createAuthUser("dr-tmp@example.test");
    await t.sql(`update public.users set role = 'professor' where id = $1`, [
      tmp,
    ]);
    expect(
      await rejects(
        t.sql(`update public.users set role = 'bogus' where id = $1`, [tmp]),
      ),
    ).toMatch(/users_role_check/);
  });

  it("upsert_professor: 관리자만, 졸업생·상담사는 바꾸지 않고, 같은 목록이면 바뀌지 않는다", async () => {
    expect(
      await rejects(call(t, c1, "upsert_professor($1, $2)", [profA, [DEPT_A]])),
    ).toBe("forbidden");
    expect(
      await rejects(
        call(t, admin, "upsert_professor($1, $2)", [gradsA[0], [DEPT_A]]),
      ),
    ).toBe("invalid_state");
    expect(
      await rejects(call(t, admin, "upsert_professor($1, $2)", [c1, [DEPT_A]])),
    ).toBe("invalid_state");

    const r = await call(t, admin, "upsert_professor($1, $2)", [
      profA,
      [` ${DEPT_A} `, DEPT_A],
    ]);
    expect(r).toMatchObject({
      role: "professor",
      depts: [DEPT_A],
      changed: true,
    });
    const again = await call(t, admin, "upsert_professor($1, $2)", [
      profA,
      [DEPT_A],
    ]);
    expect(again.changed).toBe(false);
    await call(t, admin, "upsert_professor($1, $2)", [profB, [DEPT_B]]);

    const list = (await call(
      t,
      admin,
      "list_professors()",
    )) as unknown as Json[];
    expect(list.map((p) => p.depts)).toEqual(
      expect.arrayContaining([[DEPT_A], [DEPT_B]]),
    );
    expect(await rejects(call(t, profA, "list_professors()"))).toBe(
      "forbidden",
    );
    // 교수는 자기 매핑만 본다
    const mine = await t.asUser(
      profA,
      `select dept from public.professor_departments`,
    );
    expect(mine).toEqual([{ dept: DEPT_A }]);
  });
});

describe("교수 RLS: 개인 행은 하나도 볼 수 없다", () => {
  const PERSONAL = [
    "graduates",
    "graduate_roster",
    "status_history",
    "checkins",
    "checkin_drafts",
    "risk_scores",
    "applications",
    "application_events",
    "wishlists",
    "penalties",
    "appeals",
    "recommendations",
    "counseling_sessions",
    "contacts",
    "employments",
    "counselor_tasks",
    "audit_logs",
  ];
  for (const table of PERSONAL) {
    it(`${table}: 0행 또는 권한 없음`, async () => {
      expect(await visibleRows(profA, table)).toBeLessThanOrEqual(0);
    });
  }

  it("users: 본인 행만", async () => {
    const rows = await t.asUser<{ id: string }>(
      profA,
      `select id from public.users`,
    );
    expect(rows.map((r) => r.id)).toEqual([profA]);
  });

  it("상담사·관리자용 집계·내보내기 RPC는 forbidden", async () => {
    const from = new Date(Date.now() - 86400000).toISOString();
    const to = new Date(Date.now() + 86400000).toISOString();
    expect(
      await rejects(call(t, profA, "stats_overview($1, $2)", [from, to])),
    ).toBe("forbidden");
    expect(
      await rejects(
        call(t, profA, "export_report_rows($1, $2, $3, $4)", [
          "employments",
          from,
          to,
          "사유",
        ]),
      ),
    ).toBe("forbidden");
    expect(
      await rejects(
        call(t, profA, "employment_stats_rows($1, $2)", [from, to]),
      ),
    ).toBe("forbidden");
    expect(
      await rejects(call(t, profA, "generate_dept_reports(now(), false)")),
    ).toBe("forbidden");
  });
});

describe("학과 리포트 생성 (generate_dept_reports)", () => {
  let result: Json;

  beforeAll(async () => {
    // 다음 달 1일에 돈 것처럼: 리포트 대상 달 = 이번 달
    const [row] = await t.asService<{ r: Json }>(
      `select public.generate_dept_reports(now() + interval '1 month') as r`,
    );
    result = row.r;
  });

  it("상담사는 만들 수 없고, 서버(service_role)가 모든 학과의 지난달 리포트를 만든다", async () => {
    expect(
      await rejects(call(t, c1, "generate_dept_reports(now(), false)")),
    ).toBe("forbidden");
    expect(result).toMatchObject({ month, reports: 2 });
    const rows = await t.sql<{ dept: string }>(
      `select dept from public.dept_reports where month = $1 order by dept`,
      [month],
    );
    expect(rows.map((r) => r.dept)).toEqual([DEPT_A, DEPT_B].sort());
  });

  it("학과 요약·상태 분포·프로그램 참여·취업 확인을 집계한다 (5명 이상은 숫자)", async () => {
    const r = await call(t, admin, "get_dept_report($1, $2)", [DEPT_A, month]);
    expect(r.summary).toMatchObject({
      graduates: 7,
      not_employed: 6,
      not_employed_prev: 0,
      not_employed_change: 6,
      checkin_responded: 5,
      checkin_rate: 83.3,
    });
    expect(r.status_distribution).toMatchObject({
      active: 6,
      employed: "<5",
      closed: 0,
    });
    expect(r.programs.applied).toBe(5);
    expect(r.programs.top).toEqual([
      expect.objectContaining({ title: "가상 직무 교육", applicants: 5 }),
    ]);
    expect(r.employment).toMatchObject({ confirmed: "<5" });
    // 사후관리 표(followups)가 없으면 6개월 유지 비율은 null
    expect(r.employment.retention_6m).toBeNull();
    expect(r.employment.retention_available).toBe(false);
  });

  it('5명 미만인 칸은 "<5"로 가린다', async () => {
    const r = await call(t, admin, "get_dept_report($1, $2)", [DEPT_B, month]);
    expect(r.summary).toMatchObject({
      graduates: "<5",
      not_employed: "<5",
      not_employed_change: "<5",
      checkin_responded: "<5",
      checkin_rate: "<5",
    });
    expect(r.status_distribution.active).toBe("<5");
    expect(JSON.stringify(r)).not.toMatch(
      /"(graduates|not_employed)":\s*[1-4][,}]/,
    );
    expect(r.programs).toMatchObject({ applied: 0, top: [] });
  });

  it("상담 항목은 관리자만 본다", async () => {
    const asAdmin = await call(t, admin, "get_dept_report($1, $2)", [
      DEPT_A,
      month,
    ]);
    expect(asAdmin.counseling).toMatchObject({ sessions: 0 });
    const asProf = await call(t, profA, "get_dept_report($1, $2)", [
      DEPT_A,
      month,
    ]);
    expect(asProf.summary.not_employed).toBe(6);
    expect(asProf).not.toHaveProperty("counseling");
    // admin_data 컬럼은 직접 읽을 수 없다
    expect(
      await rejects(
        t.asUser(profA, `select admin_data from public.dept_reports`),
      ),
    ).toMatch(/permission denied/);
  });

  it("교수는 매핑된 학과 리포트만 본다", async () => {
    expect(
      await rejects(call(t, profA, "get_dept_report($1, $2)", [DEPT_B, month])),
    ).toBe("forbidden");
    expect(
      await rejects(call(t, c1, "get_dept_report($1, $2)", [DEPT_A, month])),
    ).toBe("forbidden");
    const rows = await t.asUser<{ dept: string }>(
      profA,
      `select dept from public.dept_reports`,
    );
    expect(rows).toEqual([{ dept: DEPT_A }]);
    expect(await visibleRows(c1, "dept_reports", "id, dept, data")).toBe(0);
    expect(
      await call(t, admin, "get_dept_report($1, $2)", [DEPT_A, "2000-01"]),
    ).toBeNull();
  });

  it("교수·관리자에게 알림을 예약하고, 다시 돌려도 리포트·알림이 늘지 않는다", async () => {
    expect(await notificationsOf(t, profA, "dept_report")).toEqual([
      expect.objectContaining({
        target_id: `dept_report:${DEPT_A}:${month}`,
        payload: { dept: DEPT_A, month },
      }),
    ]);
    expect(await notificationsOf(t, admin, "dept_report")).toEqual([
      expect.objectContaining({ target_id: `dept_report:${month}` }),
    ]);
    await t.asService(
      `select public.generate_dept_reports(now() + interval '1 month')`,
    );
    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int as n from public.dept_reports where month = $1`,
      [month],
    );
    expect(n).toBe(2);
    expect(await notificationsOf(t, profA, "dept_report")).toHaveLength(1);
    expect(await notificationsOf(t, admin, "dept_report")).toHaveLength(1);
  });
});

describe("추천 요청 (submit_job_recommendation, review_job_recommendation)", () => {
  let reqId: string;

  it("매핑된 학과의 교수만 입력하고, 같은 요청은 한 번만 만든다", async () => {
    const data = {
      company: "가상 회사",
      title: "신입 데이터 분석",
      tags: ["데이터", "데이터", " 분석 "],
      region: "daegu_gyeongbuk",
      source_url: "https://jobs.example.test/1",
      note: "학과 졸업생에게 맞는 직무",
    };
    const r = await call(t, profA, "submit_job_recommendation($1, $2)", [
      DEPT_A,
      data,
    ]);
    expect(r).toMatchObject({
      status: "pending",
      dept: DEPT_A,
      tags: ["데이터", "분석"],
      duplicate: false,
    });
    reqId = r.id;
    const again = await call(t, profA, "submit_job_recommendation($1, $2)", [
      DEPT_A,
      data,
    ]);
    expect(again).toMatchObject({ id: reqId, duplicate: true });

    expect(
      await rejects(
        call(t, profA, "submit_job_recommendation($1, $2)", [DEPT_B, data]),
      ),
    ).toBe("forbidden");
    expect(
      await rejects(
        call(t, c1, "submit_job_recommendation($1, $2)", [DEPT_A, data]),
      ),
    ).toBe("forbidden");
    expect(
      await rejects(
        call(t, profA, "submit_job_recommendation($1, $2)", [
          DEPT_A,
          { ...data, source_url: "javascript:alert(1)" },
        ]),
      ),
    ).toBe("invalid_input");
  });

  it("다른 학과 교수는 요청을 볼 수 없다", async () => {
    expect(await visibleRows(profA, "job_recommendation_requests")).toBe(1);
    expect(await visibleRows(profB, "job_recommendation_requests")).toBe(0);
    expect(await visibleRows(c1, "job_recommendation_requests")).toBe(0);
  });

  it("관리자 검토: 반려는 사유 필수, 승인하면 공고가 등록되고 다시 승인해도 같다", async () => {
    expect(
      await rejects(
        call(t, profA, "review_job_recommendation($1, $2)", [
          reqId,
          "approved",
        ]),
      ),
    ).toBe("forbidden");
    expect(
      await rejects(
        call(t, admin, "review_job_recommendation($1, $2)", [
          reqId,
          "rejected",
        ]),
      ),
    ).toBe("reason_required");
    const ok = await call(t, admin, "review_job_recommendation($1, $2)", [
      reqId,
      "approved",
    ]);
    expect(ok.status).toBe("approved");
    expect(ok.job_posting_id).toBeTruthy();
    const posting = await t.sql<{ company: string; region: string }>(
      `select company, region from public.job_postings where id = $1`,
      [ok.job_posting_id],
    );
    expect(posting).toEqual([
      { company: "가상 회사", region: "daegu_gyeongbuk" },
    ]);
    const again = await call(t, admin, "review_job_recommendation($1, $2)", [
      reqId,
      "approved",
    ]);
    expect(again.job_posting_id).toBe(ok.job_posting_id);
    expect(
      await rejects(
        call(t, admin, "review_job_recommendation($1, $2, $3)", [
          reqId,
          "rejected",
          "중복",
        ]),
      ),
    ).toBe("invalid_state");
  });
});

describe("취업통계 대응 CSV 행 (employment_stats_rows)", () => {
  it("관리자만 학번·회사·직무·입사일·확인 방법을 받는다", async () => {
    const from = new Date(Date.now() - 86400000).toISOString();
    const to = new Date(Date.now() + 86400000).toISOString();
    const rows = (await call(t, admin, "employment_stats_rows($1, $2)", [
      from,
      to,
    ])) as unknown as Json[];
    expect(rows).toEqual([
      expect.objectContaining({
        student_no: "DR000007",
        company: "가상 주식회사",
        job_title: "마케팅",
        verify_method: "proof",
      }),
    ]);
    expect(rows[0]).not.toHaveProperty("name");
    expect(
      await rejects(call(t, c1, "employment_stats_rows($1, $2)", [from, to])),
    ).toBe("forbidden");
    expect(
      await rejects(
        call(t, admin, "employment_stats_rows($1, $2)", [to, from]),
      ),
    ).toBe("invalid_input");
  });
});

describe("6개월 유지 비율", () => {
  it("사후관리 표(followups)가 생기면 계산하고, 5명 미만이면 가린다", async () => {
    await t.sql(`create table public.followups (id uuid primary key)`);
    // 입사 6개월째가 리포트 달(이번 달)인 확인된 취업 1건
    await t.sql(
      `insert into public.employments (graduate_id, company, start_date, verified_by, verified_at)
       values ($1, '가상 유지 회사', (date_trunc('month', now() at time zone 'Asia/Seoul') - interval '6 months')::date, $2, now() - interval '170 days')`,
      [gradsA[0], c1],
    );
    await t.asService(
      `select public.generate_dept_reports(now() + interval '1 month', false)`,
    );
    const r = await call(t, admin, "get_dept_report($1, $2)", [DEPT_A, month]);
    expect(r.employment).toMatchObject({
      retention_available: true,
      retention_cohort: "<5",
      retention_6m: "<5",
    });
  });
});
