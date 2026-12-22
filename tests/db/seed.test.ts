import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  APPLICATION_STATUS,
  CHECKIN_NEED,
  CHECKIN_STAGE,
  CHECKIN_STATUS,
  COUNSELING_CHANNEL,
  COUNSELING_KIND,
  COUNSELING_STATUS,
  DESIRED_EMPLOYMENT_TYPE,
  DESIRED_REGION,
  GRADUATE_STATUS,
  JOB_CATEGORY,
  PROGRAM_TYPE,
  RISK_LEVEL,
  SELECTION_TYPE,
  type RiskLevelCode,
} from "@/lib/codes";
import { normalizeReasons, sortByRisk } from "@/lib/staff-core/dashboard";

/**
 * 계획서 E20: supabase/seed.sql (데모 시드)
 *
 * PGlite에 마이그레이션 + seed.sql을 적용한다. 실제 Supabase에서는 seed.sql이 auth.users에 계정 행을 넣고
 * scripts/seed-demo-users.mjs가 Admin API로 비밀번호를 넣는데, 여기서는 seed.sql이 흉내 스키마
 * (supabase-shim.sql)의 auth.users에 직접 넣는 분기를 탄다. 비밀번호는 필요 없다.
 */

const root = join(__dirname, "..", "..");
const SEED_SQL = readFileSync(join(root, "supabase", "seed.sql"), "utf8");
const ACCOUNTS = (
  JSON.parse(
    readFileSync(join(root, "supabase", "seed-demo-accounts.json"), "utf8"),
  ) as {
    accounts: {
      id: string;
      email: string;
      role: string;
      name: string;
      seed?: "extensions";
    }[];
  }
).accounts.filter((a) => !a.seed); // seed-extensions.sql 계정은 seed-extensions.test.ts가 본다

const gid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const pid = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COUNSELOR1 = "20000000-0000-4000-8000-000000000011";
const DEMO_CHECKIN = gid(1);
const DEMO_SELECTED = gid(2);
const DEMO_WAITLIST = gid(3);
const JUDGE1 = gid(4);
const P1 = pid(1);
const P6 = pid(6);

async function seeded(): Promise<TestDb> {
  const t = await createTestDb();
  await t.db.exec(SEED_SQL);
  return t;
}

/** 시각을 뺀 데이터 지문. 같은 날 두 번 돌리면 같아야 한다 */
async function fingerprint(t: TestDb): Promise<string> {
  const [row] = await t.sql<{ fp: string }>(`
    select md5(concat_ws('|',
      (select string_agg(concat_ws(',', user_id, student_no, status, dept, grad_date, phone, counselor_id), ';' order by user_id) from public.graduates),
      (select string_agg(concat_ws(',', u.id, u.email, u.name, u.role), ';' order by u.id) from public.users u),
      (select string_agg(concat_ws(',', id, graduate_id, status, mood, desired_jobs::text, stage, needs::text), ';' order by id) from public.checkins),
      (select string_agg(concat_ws(',', id, program_id, graduate_id, status, waitlist_no, score), ';' order by id) from public.applications),
      (select string_agg(concat_ws(',', id, graduate_id, status, kind, note), ';' order by id) from public.counseling_sessions),
      (select string_agg(concat_ws(',', graduate_id, level, score, reasons::text), ';' order by graduate_id) from public.risk_scores),
      (select string_agg(concat_ws(',', id, title, capacity, selection_type), ';' order by id) from public.programs)
    )) as fp`);
  return row.fp;
}

describe("seed.sql (E20 시드·데모)", () => {
  let t: TestDb;
  let firstPrint: string;

  beforeAll(async () => {
    t = await seeded();
    firstPrint = await fingerprint(t);
  });
  afterAll(async () => {
    await t?.close();
  });

  const count = async (sql: string, params?: unknown[]) =>
    Number((await t.sql<{ n: number }>(sql, params))[0].n);

  it("같은 날 다시 돌리면 같은 데이터가 나온다 (결정적)", async () => {
    const t2 = await seeded();
    try {
      expect(await fingerprint(t2)).toBe(firstPrint);
    } finally {
      await t2.close();
    }
  });

  it("빈 DB가 아니면 멈춘다", async () => {
    await expect(t.db.exec(SEED_SQL)).rejects.toThrow(/빈 DB/);
  });

  it("설계서 시드 데이터 표의 개수", async () => {
    expect(await count(`select count(*) n from public.graduates`)).toBe(200);
    expect(await count(`select count(*) n from public.programs`)).toBe(12);
    expect(
      await count(`select count(*) n from public.counseling_sessions`),
    ).toBe(80);
    expect(
      await count(
        `select count(*) n from public.counseling_sessions where status = 'completed' and note is not null and ai_summary is not null`,
      ),
    ).toBe(72);
    expect(
      await count(
        `select count(*) n from public.users where role = 'counselor'`,
      ),
    ).toBe(3);
    expect(
      await count(`select count(*) n from public.users where role = 'admin'`),
    ).toBe(1);
    expect(
      await count(
        `select count(*) n from public.departments where default_counselor_id is not null`,
      ),
    ).toBe(10);
    expect(
      await count(`select count(distinct dept) n from public.graduates`),
    ).toBe(10);
    expect(
      await count(`select count(*) n from public.job_postings`),
    ).toBeGreaterThanOrEqual(3);
    expect(
      await count(`select count(*) n from public.notifications`),
    ).toBeGreaterThan(0);
    expect(
      await count(
        `select count(*) n from public.graduate_roster where registered_at is not null`,
      ),
    ).toBe(200);
    expect(
      await count(
        `select count(*) n from public.graduate_roster where registered_at is null`,
      ),
    ).toBeGreaterThan(0);

    const apps = await count(`select count(*) n from public.applications`);
    expect(apps).toBeGreaterThanOrEqual(280);
    expect(apps).toBeLessThanOrEqual(320);

    const types = await t.sql<{ selection_type: string; n: number }>(
      `select selection_type, count(*)::int n from public.programs group by 1`,
    );
    expect(
      Object.fromEntries(types.map((r) => [r.selection_type, r.n])),
    ).toEqual({
      first_come: 5,
      selective: 5,
      referral: 2,
    });

    const [ck] = await t.sql<{ min: number; max: number }>(`
      select min(c)::int min, max(c)::int max
      from (select count(k.id) c from public.graduates g left join public.checkins k on k.graduate_id = g.user_id group by g.user_id) x`);
    expect(ck.min).toBe(0);
    expect(ck.max).toBeLessThanOrEqual(6);

    const years = await t.sql<{ y: number }>(
      `select distinct extract(year from grad_date)::int y from public.graduates order by 1`,
    );
    expect(years.map((r) => r.y)).toEqual([2023, 2024, 2025, 2026]);
  });

  it("라이프사이클 8개 상태가 모두 있다", async () => {
    const rows = await t.sql<{ status: string; n: number }>(
      `select status, count(*)::int n from public.graduates group by 1`,
    );
    const byStatus = Object.fromEntries(rows.map((r) => [r.status, r.n]));
    expect(Object.keys(byStatus).sort()).toEqual(
      [...GRADUATE_STATUS.codes].sort(),
    );
    expect(byStatus).toEqual({
      invited: 14,
      active: 64,
      resting: 10,
      interviewing: 12,
      lost_contact: 14,
      pending_employment: 8,
      employed: 58,
      closed: 20,
    });
  });

  it("상태·코드 값이 모두 lib/codes.ts의 코드다 (check 제약을 통과)", async () => {
    const distinct = async (sql: string) =>
      (await t.sql<{ v: string }>(sql)).map((r) => r.v);
    const within = (values: string[], codes: readonly string[]) =>
      expect(values.filter((v) => !codes.includes(v))).toEqual([]);

    within(
      await distinct(`select distinct status v from public.graduates`),
      GRADUATE_STATUS.codes,
    );
    within(
      await distinct(`select distinct status v from public.applications`),
      APPLICATION_STATUS.codes,
    );
    within(
      await distinct(`select distinct status v from public.checkins`),
      CHECKIN_STATUS.codes,
    );
    within(
      await distinct(
        `select distinct stage v from public.checkins where stage is not null`,
      ),
      CHECKIN_STAGE.codes,
    );
    within(
      await distinct(`select distinct unnest(needs) v from public.checkins`),
      CHECKIN_NEED.codes,
    );
    within(
      await distinct(
        `select distinct unnest(desired_jobs) v from public.checkins`,
      ),
      JOB_CATEGORY.codes,
    );
    within(
      await distinct(`select distinct desired_region v from public.checkins`),
      DESIRED_REGION.codes,
    );
    within(
      await distinct(
        `select distinct desired_employment_type v from public.checkins`,
      ),
      DESIRED_EMPLOYMENT_TYPE.codes,
    );
    within(
      await distinct(
        `select distinct status v from public.counseling_sessions`,
      ),
      COUNSELING_STATUS.codes,
    );
    within(
      await distinct(`select distinct kind v from public.counseling_sessions`),
      COUNSELING_KIND.codes,
    );
    within(
      await distinct(
        `select distinct channel v from public.counseling_sessions`,
      ),
      COUNSELING_CHANNEL.codes,
    );
    within(
      await distinct(`select distinct type v from public.programs`),
      PROGRAM_TYPE.codes,
    );
    within(
      await distinct(`select distinct selection_type v from public.programs`),
      SELECTION_TYPE.codes,
    );
    within(
      await distinct(`select distinct unnest(job_tags) v from public.programs`),
      JOB_CATEGORY.codes,
    );
    within(
      await distinct(`select distinct level v from public.risk_scores`),
      RISK_LEVEL.codes,
    );
    // 신청 상태는 거의 다 쓴다 (화면 확인용)
    expect(
      (
        await distinct(`select distinct status v from public.applications`)
      ).sort(),
    ).toEqual(
      [
        "completed",
        "confirmed",
        "no_show",
        "rejected",
        "selected",
        "submitted",
        "waitlisted",
      ].sort(),
    );
  });

  it("개인정보는 모두 가상 값이다 (예약 도메인 메일, 010-0000 번호, T 학번)", async () => {
    expect(
      await count(
        `select count(*) n from public.users where email not like '%@example.test'`,
      ),
    ).toBe(0);
    expect(
      await count(
        `select count(*) n from public.graduate_roster where email is not null and email not like '%@example.test'`,
      ),
    ).toBe(0);
    expect(
      await count(
        `select count(*) n from public.graduates where phone not like '010-0000-%'`,
      ),
    ).toBe(0);
    expect(
      await count(
        `select count(*) n from public.graduate_roster where student_no not like 'T%'`,
      ),
    ).toBe(0);
    expect(
      await count(
        `select count(*) n from public.job_postings where source_url not like 'https://example.test/%'`,
      ),
    ).toBe(0);
    // seed.sql에 비밀번호를 넣지 않는다
    expect(SEED_SQL).not.toMatch(/crypt\(|gen_salt|password\s*=/i);
  });

  it("데모 계정 목록(seed-demo-accounts.json)과 seed의 계정이 같다", async () => {
    for (const a of ACCOUNTS) {
      const [u] = await t.sql<{ email: string; role: string; name: string }>(
        `select email, role, name from public.users where id = $1`,
        [a.id],
      );
      expect(u, a.email).toEqual({
        email: a.email,
        role: a.role,
        name: a.name,
      });
    }
    expect(ACCOUNTS.filter((a) => a.role !== "graduate")).toHaveLength(4);
  });

  it("시드가 만든 분석 이벤트는 모두 demo: true", async () => {
    expect(await count(`select count(*) n from public.events`)).toBeGreaterThan(
      0,
    );
    expect(
      await count(
        `select count(*) n from public.events where (props ->> 'demo') is distinct from 'true'`,
      ),
    ).toBe(0);
    // 이어서 시연하는 동안 생기는 이벤트에도 표시가 붙게 스위치를 켜 둔다
    expect(
      await count(
        `select count(*) n from public.feature_flags where name = 'demo_mode' and enabled`,
      ),
    ).toBe(1);
  });

  it("경쟁률이 0.6:1~4.2:1로 퍼진다 (데모 오픈 전인 P1 제외)", async () => {
    const rows = await t.sql<{ ratio: string }>(
      `select ratio from public.program_stats where program_id <> $1`,
      [P1],
    );
    const ratios = rows.map((r) => Number(r.ratio));
    expect(Math.min(...ratios)).toBeCloseTo(0.6, 5);
    expect(Math.max(...ratios)).toBeCloseTo(4.2, 5);
    expect(new Set(ratios).size).toBeGreaterThanOrEqual(8);
  });

  it("recompute_risk_all 뒤 위험도 관심·주의·긴급이 6:3:1 (±10%p), 긴급은 모두 6점", async () => {
    await t.sql(`select public.recompute_risk_all()`);
    const rows = await t.sql<{ level: string; n: number }>(
      `select level, count(*)::int n from public.risk_scores group by 1`,
    );
    const by = Object.fromEntries(rows.map((r) => [r.level, r.n]));
    const total = rows.reduce((s, r) => s + r.n, 0);
    expect(total).toBe(180); // 종결 20명은 대시보드에서 빠진다
    expect(Math.abs(by.watch / total - 0.6)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(by.caution / total - 0.3)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(by.urgent / total - 0.1)).toBeLessThanOrEqual(0.1);
    expect(by).toEqual({ watch: 108, caution: 54, urgent: 18 });
    expect(
      await count(
        `select max(score) n from public.risk_scores where level = 'urgent'`,
      ),
    ).toBe(6);
    // 학과·졸업연도도 고루 퍼진다
    expect(
      await count(
        `select count(distinct g.dept) n from public.risk_scores r join public.graduates g on g.user_id = r.graduate_id where r.level = 'urgent'`,
      ),
    ).toBeGreaterThanOrEqual(4);
  });

  it("데모 #1: 지금은 주의, 마음 상태 2로 체크인하면 긴급(6개월 이상 미취업·마음 상태 낮음·상담 이력 없음)", async () => {
    const [g] = await t.sql<{
      status: string;
      counselor_id: string;
      months: number;
    }>(
      `select status, counselor_id, public.scoring_months_between(grad_date, now()) months
       from public.graduates where user_id = $1`,
      [DEMO_CHECKIN],
    );
    expect(g.status).toBe("active");
    expect(g.counselor_id).toBe(COUNSELOR1);
    expect(g.months).toBeGreaterThanOrEqual(6);
    expect(g.months).toBeLessThan(12);
    expect(
      await count(
        `select count(*) n from public.counseling_sessions where graduate_id = $1`,
        [DEMO_CHECKIN],
      ),
    ).toBe(0);
    // 데모 상담사 담당에는 아직 긴급이 없다
    expect(
      await count(
        `select count(*) n from public.risk_scores r join public.graduates g on g.user_id = r.graduate_id
         where g.counselor_id = $1 and r.level = 'urgent'`,
        [COUNSELOR1],
      ),
    ).toBe(0);

    const [before] = await t.sql<{ level: string; score: number }>(
      `select level, score from public.risk_scores where graduate_id = $1`,
      [DEMO_CHECKIN],
    );
    expect(before).toEqual({ level: "caution", score: 3 });

    const [res] = await t.asUser<{
      r: { recommendation_count: number; first_checkin: boolean };
    }>(DEMO_CHECKIN, `select public.submit_checkin($1::jsonb) r`, [
      JSON.stringify({
        status: "job_seeking",
        desired_jobs: ["office", "marketing"],
        desired_region: "daegu_gyeongbuk",
        desired_employment_type: "full_time",
        stage: "documents",
        needs: ["document_review"],
        mood: 2,
      }),
    ]);
    expect(res.r.first_checkin).toBe(false);
    expect(res.r.recommendation_count).toBe(3);

    const [after] = await t.sql<{
      level: string;
      score: number;
      codes: string[];
    }>(
      `select level, score, array(select x ->> 'code' from jsonb_array_elements(reasons) x) codes
       from public.risk_scores where graduate_id = $1`,
      [DEMO_CHECKIN],
    );
    expect(after).toEqual({
      level: "urgent",
      score: 6,
      codes: ["unemployed_6m", "low_mood", "no_counseling"],
    });
    // 데모 상담사 대시보드(담당 졸업생, lib/staff-core sortByRisk 순서)의 맨 위
    const mine = await t.sql<{
      id: string;
      name: string | null;
      dept: string | null;
      grad_date: string | null;
      status: string;
      level: RiskLevelCode | null;
      score: number | null;
      reasons: unknown;
      last: Date | null;
      consent_at: Date | null;
    }>(
      `select g.user_id id, u.name, g.dept, g.grad_date::text grad_date, g.status, r.level, r.score, r.reasons,
              (select max(c.created_at) from public.checkins c where c.graduate_id = g.user_id) last, g.consent_at
       from public.graduates g
       join public.users u on u.id = g.user_id
       left join public.risk_scores r on r.graduate_id = g.user_id
       where g.counselor_id = $1`,
      [COUNSELOR1],
    );
    const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
    const dashboard = sortByRisk(
      mine.map((r) => ({
        id: r.id,
        name: r.name,
        dept: r.dept,
        gradDate: r.grad_date,
        status: r.status,
        level: r.level,
        score: r.score,
        reasons: normalizeReasons(r.reasons),
        lastCheckinAt: iso(r.last),
        consentAt: iso(r.consent_at),
        contactCheck: false,
      })),
      new Date(),
    );
    expect(dashboard.length).toBeGreaterThan(30);
    expect(dashboard[0].id).toBe(DEMO_CHECKIN);
    expect(dashboard.filter((d) => d.level === "urgent")).toHaveLength(1);
    // 담당 상담사(데모 상담사)에게 긴급 알림
    expect(
      await count(
        `select count(*) n from public.notifications where user_id = $1 and type = 'risk_urgent' and payload ->> 'graduate_id' = $2`,
        [COUNSELOR1, DEMO_CHECKIN],
      ),
    ).toBe(1);
  });

  it("P1: 정원 30 선착순, 오픈 전(seed 시각 + 2시간), 신청 0건·관심 담기 있음", async () => {
    const [p] = await t.sql<{
      capacity: number;
      selection_type: string;
      wait_min: number;
      apps: number;
      wishes: number;
      operator: boolean;
    }>(
      `select p.capacity, p.selection_type,
              (extract(epoch from p.apply_opens_at - now()) / 60)::float8 as wait_min,
              (select count(*)::int from public.applications a where a.program_id = p.id) apps,
              (select count(*)::int from public.wishlists w where w.program_id = p.id) wishes,
              exists (select 1 from public.program_operators o where o.program_id = p.id and o.counselor_id = $2) operator
       from public.programs p where p.id = $1`,
      [P1, COUNSELOR1],
    );
    expect(p.capacity).toBe(30);
    expect(p.selection_type).toBe("first_come");
    expect(p.wait_min).toBeGreaterThan(100);
    expect(p.wait_min).toBeLessThanOrEqual(120);
    expect(p.apps).toBe(0);
    expect(p.wishes).toBe(45);
    expect(p.operator).toBe(true);

    // 오픈 전이라 심사위원 계정의 신청은 not_open
    await expect(
      t.asUser(JUDGE1, `select public.apply_to_program($1)`, [P1]),
    ).rejects.toThrow(/not_open/);
    // 오픈하면(데모 직전 시각 조정) 바로 확정
    await t.sql(
      `update public.programs set apply_opens_at = now() - interval '1 second' where id = $1`,
      [P1],
    );
    const [r] = await t.asUser<{ r: { status: string } }>(
      JUDGE1,
      `select public.apply_to_program($1) r`,
      [P1],
    );
    expect(r.r.status).toBe("confirmed");
  });

  it("P6: 선발 실행 → #2 선발, #3 대기 1번 → 발표 → #2 확정 후 취소 → #3 승격 알림", async () => {
    const apps = await t.sql<{ graduate_id: string; status: string }>(
      `select graduate_id, status from public.applications where program_id = $1`,
      [P6],
    );
    expect(apps).toHaveLength(25);
    expect(apps.every((a) => a.status === "submitted")).toBe(true);

    await t.asUser(COUNSELOR1, `select public.run_selection($1)`, [P6]);
    const draft = await t.sql<{
      graduate_id: string;
      status: string;
      rank: number;
      waitlist_no: number | null;
    }>(
      `select a.graduate_id, d.status, d.rank, d.waitlist_no
       from public.selection_drafts d join public.applications a on a.id = d.application_id
       where d.program_id = $1 order by d.rank`,
      [P6],
    );
    const of = (g: string) => draft.find((d) => d.graduate_id === g)!;
    expect(of(DEMO_SELECTED).status).toBe("selected");
    expect(of(DEMO_WAITLIST)).toMatchObject({
      status: "waitlisted",
      rank: 11,
      waitlist_no: 1,
    });
    expect(draft.filter((d) => d.status === "selected")).toHaveLength(10);
    expect(draft.filter((d) => d.status === "waitlisted")).toHaveLength(5);

    await t.asUser(COUNSELOR1, `select public.publish_results($1)`, [P6]);
    const [mine] = await t.sql<{ id: string; status: string }>(
      `select id, status from public.applications where program_id = $1 and graduate_id = $2`,
      [P6, DEMO_SELECTED],
    );
    expect(mine.status).toBe("selected");
    await t.asUser(DEMO_SELECTED, `select public.confirm_selection($1)`, [
      mine.id,
    ]);
    await t.asUser(DEMO_SELECTED, `select public.cancel_application($1)`, [
      mine.id,
    ]);

    const [w] = await t.sql<{ id: string; status: string }>(
      `select id, status from public.applications where program_id = $1 and graduate_id = $2`,
      [P6, DEMO_WAITLIST],
    );
    expect(w.status).toBe("selected");
    expect(
      await count(
        `select count(*) n from public.notifications where user_id = $1 and type = 'waitlist_promoted'`,
        [DEMO_WAITLIST],
      ),
    ).toBe(1);
  });
});
