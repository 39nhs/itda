import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { normalizeResumeContent } from "@/lib/documents";
import { createTestDb, type TestDb } from "./harness";

/** supabase/seed-extensions.sql: 확장 화면이 비어 보이지 않는지, 5분 데모의 숫자를 바꾸지 않는지 */

const root = join(__dirname, "..", "..");
const read = (f: string) => readFileSync(join(root, "supabase", f), "utf8");
const EXT_SQL = read("seed-extensions.sql");
const ACCOUNTS = (
  JSON.parse(read("seed-demo-accounts.json")) as {
    accounts: { id: string; email: string; role: string; name: string }[];
  }
).accounts;

const gid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = "20000000-0000-4000-8000-000000000001";
const PARTNER = "21000000-0000-4000-8000-000000000001";
const POSTING = "71000000-0000-4000-8000-000000000001";
const P4 = "30000000-0000-4000-8000-000000000004";
const P6 = "30000000-0000-4000-8000-000000000006";

let t: TestDb;
let before: string;

/** 5분 데모가 기대는 값: 위험도, 데모 인물의 홈 추천, P6 신청 */
async function demoState(): Promise<string> {
  const [r] = await t.sql<{ s: string }>(
    `select jsonb_build_object(
       'risk', (select jsonb_object_agg(level, n) from (select level, count(*) n from public.risk_scores group by 1) x),
       'recs', (select jsonb_agg(item_id order by home_rank) from public.recommendations
                where graduate_id = $1 and home_rank is not null),
       'p6', (select jsonb_agg(graduate_id order by applied_at, id) from public.applications where program_id = $2),
       'pending_mail', (select count(*) from public.notifications where status = 'pending')
     )::text as s`,
    [gid(1), P6],
  );
  return r.s;
}

beforeAll(async () => {
  t = await createTestDb();
  await t.db.exec(read("seed.sql"));
  before = await demoState();
  await t.db.exec(EXT_SQL);
});
afterAll(() => t.close());

const rpc = async <T>(uid: string, call: string, params: unknown[] = []) =>
  (await t.asUser<{ r: T }>(uid, `select public.${call} as r`, params))[0].r;

describe("seed-extensions.sql", () => {
  it("5분 데모의 위험도·추천·P6 신청·보낼 메일을 바꾸지 않는다", async () => {
    expect(await demoState()).toBe(before);
  });

  it("기능 스위치는 켜지 않는다", async () => {
    const on = await t.sql(
      `select name from public.feature_flags
       where name in ('mentoring', 'study_groups', 'partners') and enabled`,
    );
    expect(on).toEqual([]);
  });

  it("데모 계정 목록의 계정이 모두 있고, 메일은 모두 가상 도메인이다", async () => {
    for (const a of ACCOUNTS) {
      const [u] = await t.sql(
        `select email, role, name from public.users where id = $1`,
        [a.id],
      );
      expect(u, a.email).toEqual({
        email: a.email,
        role: a.role,
        name: a.name,
      });
    }
    const real = await t.sql(
      `select 1 from public.users where email not like '%@example.test'`,
    );
    expect(real).toEqual([]);
    expect(EXT_SQL).not.toMatch(/crypt\(|gen_salt|password\s*=/i);
  });

  it("두 번 넣으면 멈춘다", async () => {
    await expect(t.db.exec(EXT_SQL)).rejects.toThrow(/없는 DB에만/);
  });
});

describe("켰을 때 화면에 보이는 것", () => {
  beforeAll(async () => {
    for (const f of ["mentoring", "study_groups", "partners"])
      await rpc(ADMIN, "set_feature_flag($1, true)", [f]);
  });

  it("기업 담당자: 지원자 8명이 서류·면접·결과 단계마다 있다", async () => {
    type Applicant = {
      doc_result: string | null;
      final_result: string | null;
      interview_confirmed_at: string | null;
      resumes: unknown[];
    };
    const r = await rpc<{
      closed: boolean;
      applicants: Applicant[];
      slots: unknown[];
    }>(PARTNER, "partner_posting_applicants($1)", [POSTING]);
    expect(r.closed).toBe(true);
    expect(r.applicants).toHaveLength(8);
    expect(r.applicants.every((a) => a.resumes.length === 1)).toBe(true);
    const count = (f: (a: Applicant) => boolean) =>
      r.applicants.filter(f).length;
    expect(count((a) => a.doc_result === null)).toBe(2);
    expect(count((a) => a.doc_result === "fail")).toBe(1);
    expect(count((a) => a.interview_confirmed_at !== null)).toBe(3);
    expect(count((a) => a.final_result === "pass")).toBe(1);
    expect(r.slots).toHaveLength(5);
  });

  it("이력서 내용이 화면이 읽는 모양과 같다", async () => {
    const rows = await t.sql<{ content: unknown }>(
      `select content from public.resumes`,
    );
    for (const { content } of rows)
      expect(normalizeResumeContent(content)).toEqual(content);
  });

  it("관리자: 검토를 기다리는 공고가 하나 있다", async () => {
    const r = await rpc<unknown[]>(ADMIN, "admin_partner_postings('pending')");
    expect(r).toHaveLength(1);
  });

  it("졸업생: 추천 멘토와 내 멘토링 신청, 들어간 스터디가 있다", async () => {
    const mentors = await rpc<unknown[]>(gid(1), "mentor_recommendations()");
    expect(mentors.length).toBeGreaterThanOrEqual(5);
    const [n] = await t.sql<{ n: number }>(
      `select count(*)::int n from public.mentor_requests where mentee_id = $1`,
      [gid(1)],
    );
    expect(n.n).toBe(2);
    expect(JSON.stringify(await rpc(gid(1), "my_mentor_requests()"))).toContain(
      "공공기관 사무직은",
    );
    expect(JSON.stringify(await rpc(gid(1), "my_study_groups()"))).toContain(
      "사무직 지원서 같이 쓰기",
    );
  });

  it("관리자: 재직 확인을 기다리는 멘토와 스터디 3개가 보인다", async () => {
    const [m] = await t.sql<{ n: number }>(
      `select count(*)::int n from public.mentors where status = 'pending'`,
    );
    expect(m.n).toBe(1);
    expect(JSON.stringify(await rpc(ADMIN, "staff_study_groups()"))).toContain(
      "컴퓨터 자격증 한 달 계획",
    );
  });

  it("설문 리포트: 만족도 평균과 공개 의견이 나온다", async () => {
    const r = JSON.stringify(
      await rpc(ADMIN, "program_survey_report($1)", [P4]),
    );
    expect(r).toContain("바로 고쳐 볼 수 있어서");
    const [s] = await t.sql<{ n: number }>(
      `select count(*)::int n from public.program_surveys where program_id = $1 and submitted_at is not null`,
      [P4],
    );
    expect(s.n).toBeGreaterThanOrEqual(5);
  });
});
