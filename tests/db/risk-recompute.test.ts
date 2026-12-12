import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  PROFILE,
  answers,
  insertCheckin,
  makeGraduate,
  makeStaff,
  submit,
} from "./graduate-helpers";
import { computeRisk } from "@/lib/scoring/risk";
import { DAY_MS } from "@/lib/scoring/common";
import {
  fromScoringRiskLevel,
  toScoringCheckin,
  toScoringGraduate,
  type CheckinRow,
  type GraduateRow,
} from "@/lib/codes";

/**
 * 계획서 E5: recompute_risk가 lib/scoring/risk.ts(computeRisk)와 같은 결과를 낸다.
 * lib/scoring/risk.test.ts의 "조건별 가상 졸업생 10명"을 DB로 옮겼다.
 */

const NOW = "2026-12-13T01:00:00.000Z"; // 2026-12-13 10:00 KST
const daysAgo = (n: number) =>
  new Date(Date.parse(NOW) - n * DAY_MS).toISOString();

type Case = {
  name: string;
  gradDate?: string;
  gradStatus?: string;
  checkin?: { status?: string; mood?: number; created_at?: string } | null;
  counseling?: number;
  score: number;
  level: "watch" | "caution" | "urgent";
  tags: string[];
};

const CASES: Case[] = [
  { name: "1. 해당 조건 없음", score: 0, level: "watch", tags: [] },
  {
    name: "2. 졸업 후 딱 6개월 미취업",
    gradDate: "2026-06-13",
    score: 2,
    level: "watch",
    tags: ["unemployed_6m"],
  },
  {
    name: "3. 졸업 후 딱 12개월 (+3)",
    gradDate: "2025-12-13",
    score: 3,
    level: "caution",
    tags: ["unemployed_12m"],
  },
  {
    name: "4. 딱 60일 무응답",
    checkin: { created_at: daysAgo(60) },
    score: 2,
    level: "watch",
    tags: ["no_response_60d"],
  },
  {
    name: "5. 마음 상태 2",
    checkin: { mood: 2 },
    score: 3,
    level: "caution",
    tags: ["low_mood"],
  },
  {
    name: "6. 잠시 쉬는 중",
    checkin: { status: "resting" },
    score: 2,
    level: "watch",
    tags: ["resting"],
  },
  {
    name: "7. 상담 이력 없음",
    counseling: 0,
    score: 1,
    level: "watch",
    tags: ["no_counseling"],
  },
  {
    name: "8. 데모: 6개월 이상 미취업 + 마음 2 + 상담 없음",
    gradDate: "2026-05-01",
    checkin: { mood: 2, created_at: daysAgo(0) },
    counseling: 0,
    score: 6,
    level: "urgent",
    tags: ["unemployed_6m", "low_mood", "no_counseling"],
  },
  {
    name: "9. 군 복무 중: 미취업 기간 멈춤",
    gradDate: "2025-01-01",
    checkin: { status: "military", mood: 3, created_at: daysAgo(70) },
    counseling: 0,
    score: 3,
    level: "caution",
    tags: ["no_response_60d", "no_counseling"],
  },
  {
    name: "10. 모든 조건",
    gradDate: "2024-12-01",
    checkin: { status: "resting", mood: 1, created_at: daysAgo(90) },
    counseling: 0,
    score: 11,
    level: "urgent",
    tags: [
      "unemployed_12m",
      "no_response_60d",
      "low_mood",
      "resting",
      "no_counseling",
    ],
  },
];

let t: TestDb;
let counselor: string;

beforeAll(async () => {
  t = await createTestDb();
  counselor = await makeStaff(t, "counselor");
});
afterAll(() => t.close());

async function setup(c: Case): Promise<string> {
  const g = await makeGraduate(t, {
    gradDate: c.gradDate ?? "2026-08-20",
    status: c.gradStatus ?? "active",
    counselorId: counselor,
  });
  if (c.checkin !== null) {
    await insertCheckin(t, g, {
      status: c.checkin?.status ?? "job_seeking",
      mood: c.checkin?.mood ?? 4,
      created_at: c.checkin?.created_at ?? daysAgo(10),
    });
  }
  for (let i = 0; i < (c.counseling ?? 1); i += 1) {
    await t.sql(
      `insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, status) values ($1, $2, $3, 'completed')`,
      [g, counselor, daysAgo(100)],
    );
  }
  return g;
}

/** DB 행을 lib/codes로 바꿔 TS computeRisk에 넣은 결과 */
async function tsRisk(g: string) {
  const [grad] = await t.sql<GraduateRow>(
    `select user_id, dept, degree, grad_date::text as grad_date, status, consent_at from public.graduates where user_id = $1`,
    [g],
  );
  const [ck] = await t.sql<CheckinRow>(
    `select status, desired_jobs, desired_region, desired_employment_type, stage, needs, mood, created_at
     from public.checkins where graduate_id = $1 order by created_at desc limit 1`,
    [g],
  );
  const [{ n }] = await t.sql<{ n: number }>(
    `select count(*)::int as n from public.counseling_sessions where graduate_id = $1 and status = 'completed'`,
    [g],
  );
  return computeRisk({
    graduate: toScoringGraduate(grad),
    latestCheckin: ck ? toScoringCheckin(ck) : null,
    counselingCount: n,
    now: NOW,
  });
}

type Saved = {
  score: number;
  level: string;
  reasons: { code: string; label: string; points: number }[];
};

describe("위험도 10명: SQL = 규칙 표 = lib/scoring", () => {
  for (const c of CASES) {
    it(c.name, async () => {
      const g = await setup(c);
      const [{ r }] = await t.asService<{ r: Saved }>(
        `select public.recompute_risk_at($1, $2) as r`,
        [g, NOW],
      );
      expect(r.score).toBe(c.score);
      expect(r.level).toBe(c.level);
      expect(r.reasons.map((x) => x.code)).toEqual(c.tags);

      const ts = await tsRisk(g);
      expect(r.score).toBe(ts.score);
      expect(r.level).toBe(fromScoringRiskLevel(ts.level));
      expect(r.reasons).toEqual(ts.reasons);

      const [saved] = await t.sql<Saved>(
        `select score, level, reasons from public.risk_scores where graduate_id = $1`,
        [g],
      );
      expect(saved).toEqual({
        score: r.score,
        level: r.level,
        reasons: r.reasons,
      });
    });
  }
});

describe("경계값과 세부 규칙 (SQL)", () => {
  const scoreAt = async (g: string, now: string) =>
    (
      await t.asService<{ r: Saved }>(
        `select public.recompute_risk_at($1, $2) as r`,
        [g, now],
      )
    )[0].r;

  it("월말 졸업과 KST 날짜 경계", async () => {
    const g = await setup({
      name: "",
      gradDate: "2025-08-31",
      score: 0,
      level: "watch",
      tags: [],
    });
    expect(
      (await scoreAt(g, "2026-02-28T03:00:00Z")).reasons.map((x) => x.code),
    ).toEqual([]);
    expect(
      (await scoreAt(g, "2026-03-01T03:00:00Z")).reasons.map((x) => x.code),
    ).toEqual(["unemployed_6m"]);
    const h = await setup({
      name: "",
      gradDate: "2025-12-13",
      checkin: { created_at: "2026-06-10T00:00:00Z" },
      score: 0,
      level: "watch",
      tags: [],
    });
    expect((await scoreAt(h, "2026-06-12T14:59:59Z")).reasons).toEqual([]);
    expect(
      (await scoreAt(h, "2026-06-12T15:00:00Z")).reasons.map((x) => x.code),
    ).toEqual(["unemployed_6m"]);
  });

  it("체크인이 없으면 가입 시각부터 60일, 상태 휴식이면 +2, 취업 확인 대기는 미취업", async () => {
    const g = await makeGraduate(t, {
      consentAt: daysAgo(61),
      gradDate: "2026-08-20",
      counselorId: counselor,
    });
    await t.sql(
      `insert into public.counseling_sessions (graduate_id, status) values ($1, 'completed')`,
      [g],
    );
    expect((await scoreAt(g, NOW)).reasons.map((x) => x.code)).toEqual([
      "no_response_60d",
    ]);
    const r = await makeGraduate(t, {
      status: "resting",
      gradDate: "2026-08-20",
    });
    await insertCheckin(t, r, { created_at: daysAgo(1) });
    expect((await scoreAt(r, NOW)).reasons.map((x) => x.code)).toEqual([
      "resting",
      "no_counseling",
    ]);
    const p = await makeGraduate(t, {
      status: "pending_employment",
      gradDate: "2024-01-01",
    });
    await insertCheckin(t, p, { created_at: daysAgo(1) });
    expect((await scoreAt(p, NOW)).reasons.map((x) => x.code)).toEqual([
      "unemployed_12m",
      "no_counseling",
    ]);
    expect(await tsRisk(p).then((x) => x.reasons.map((y) => y.code))).toEqual([
      "unemployed_12m",
      "no_counseling",
    ]);
  });

  it("배점·기준점은 settings에서 읽는다 (긴급 기준 7이면 데모 졸업생은 주의)", async () => {
    const g = await setup(CASES[7]);
    await t.sql(
      `update public.settings set value = '{"caution": 3, "urgent": 7}' where key = 'risk.thresholds'`,
    );
    expect((await scoreAt(g, NOW)).level).toBe("caution");
    await t.sql(
      `update public.settings set value = '{"caution": 3, "urgent": 6}' where key = 'risk.thresholds'`,
    );
    expect((await scoreAt(g, NOW)).level).toBe("urgent");
  });
});

describe("등급 변경 이벤트와 긴급 알림, 전체 재계산", () => {
  it("데모 졸업생: 마음 2로 체크인하면 긴급, 담당 상담사에게 한 번 알림, risk_level_changed", async () => {
    // 졸업 7개월 전, 상담 이력 없음 (설계서 5분 데모 시나리오 2·3번)
    const kstToday = new Date(Date.now() + 9 * 3600_000);
    kstToday.setUTCMonth(kstToday.getUTCMonth() - 7);
    const g = await makeGraduate(t, {
      status: "invited",
      gradDate: kstToday.toISOString().slice(0, 10),
      counselorId: counselor,
    });
    await submit(
      t,
      g,
      answers({ profile: { ...PROFILE, grad_date: undefined }, mood: 2 }),
    );
    const [risk] = await t.sql<Saved>(
      `select score, level, reasons from public.risk_scores where graduate_id = $1`,
      [g],
    );
    expect(risk.level).toBe("urgent");
    expect(risk.reasons.map((x) => x.code)).toEqual([
      "unemployed_6m",
      "low_mood",
      "no_counseling",
    ]);

    const notes = await t.sql<{
      user_id: string;
      payload: { graduate_id: string; reasons: string[] };
    }>(
      `select user_id, payload from public.notifications where type = 'risk_urgent' and payload->>'graduate_id' = $1`,
      [g],
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].user_id).toBe(counselor);
    expect(notes[0].payload.reasons).toEqual([
      "unemployed_6m",
      "low_mood",
      "no_counseling",
    ]);

    const [ev] = await t.sql<{ props: { from: string | null; to: string } }>(
      `select props from public.events where name = 'risk_level_changed' and graduate_hash = public.graduate_hash($1)
       order by id desc limit 1`,
      [g],
    );
    expect(ev.props).toEqual({ from: null, to: "urgent" });

    // 같은 등급으로 다시 계산하면 이벤트·알림이 늘지 않는다
    const before = await t.sql(
      `select 1 from public.events where name = 'risk_level_changed'`,
    );
    await t.asService(`select public.recompute_risk($1)`, [g]);
    expect(
      await t.sql(
        `select 1 from public.events where name = 'risk_level_changed'`,
      ),
    ).toHaveLength(before.length);
    expect(
      await t.sql(
        `select 1 from public.notifications where type = 'risk_urgent' and payload->>'graduate_id' = $1`,
        [g],
      ),
    ).toHaveLength(1);
  });

  it("recompute_risk_all: 종결이 아닌 졸업생 전체, 종결은 대시보드에서 뺀다", async () => {
    const closed = await makeGraduate(t, { status: "active" });
    await t.asService(`select public.recompute_risk_at($1, $2)`, [closed, NOW]);
    await t.sql(
      `update public.graduates set status = 'closed' where user_id = $1`,
      [closed],
    );
    const [{ n }] = await t.asService<{ n: number }>(
      `select public.recompute_risk_all($1) as n`,
      [NOW],
    );
    const [{ total }] = await t.sql<{ total: number }>(
      `select count(*)::int as total from public.graduates where status <> 'closed'`,
    );
    expect(n).toBe(total);
    expect(
      await t.sql(`select 1 from public.risk_scores where graduate_id = $1`, [
        closed,
      ]),
    ).toHaveLength(0);
    const [{ missing }] = await t.sql<{ missing: number }>(
      `select count(*)::int as missing from public.graduates g
       where g.status <> 'closed' and not exists (select 1 from public.risk_scores r where r.graduate_id = g.user_id)`,
    );
    expect(missing).toBe(0);
  });
});

describe("권한", () => {
  it("졸업생·상담사는 재계산 함수를 부를 수 없고, 졸업생은 자기 위험도도 못 본다", async () => {
    const g = await setup(CASES[0]);
    await t.asService(`select public.recompute_risk_at($1, $2)`, [g, NOW]);
    for (const uid of [g, counselor]) {
      await expect(
        t.asUser(uid, `select public.recompute_risk($1)`, [g]),
      ).rejects.toThrow(/permission denied/);
      await expect(
        t.asUser(uid, `select public.recompute_risk_all()`),
      ).rejects.toThrow(/permission denied/);
      await expect(
        t.asUser(uid, `select public.compute_risk($1)`, [g]),
      ).rejects.toThrow(/permission denied/);
    }
    expect(await t.asUser(g, `select 1 from public.risk_scores`)).toHaveLength(
      0,
    );
    expect(
      await t.asUser(
        counselor,
        `select 1 from public.risk_scores where graduate_id = $1`,
        [g],
      ),
    ).toHaveLength(1);
  });
});
