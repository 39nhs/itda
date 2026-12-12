import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  draftSelection,
  lotteryKey,
  rankApplications,
  selectionScore,
  type ScoreDetail,
  type SelectionInput,
} from "@/lib/scoring/selection";
import type {
  ApplicationStatus,
  CheckinStatus,
  SelectionType,
} from "@/lib/scoring/types";
import { createTestDb, type TestDb } from "./harness";
import {
  DAY_MS,
  daysFromNow,
  makeApplication,
  makeGrad,
  makeProgram,
  makeStaff,
  rpc,
} from "./selection-fixtures";

/**
 * 계획서 E12 "선발 점수 20명 테스트": lib/scoring/selection.test.ts의 20명을 DB에 그대로 옮겨
 * run_selection(SQL)이 TS 기준 구현과 같은 점수·항목별 구성·순위·초안을 내는지 확인한다.
 *
 * - DB 테스트는 실제 시계로 돌고 run_selection은 마감 뒤에만 돌므로, 기준 시각(신청 마감)을
 *   TS 테스트보다 정확히 1년 앞(2025-12-13 10:00 KST)으로 옮기고 졸업일도 1년씩 당겼다.
 *   개월 수·일 수는 그대로라서 기대 점수도 같다.
 * - TS는 한국어 라벨, DB는 영어 코드를 쓴다 (아래 표로 변환).
 * - 신청 id가 uuid라서 추첨 순서(A09~A11)는 TS 테스트와 다를 수 있다. 같은 uuid로 TS를 돌려 비교한다.
 */

type Row = {
  application_id: string;
  graduate_id: string;
  rank: number | null;
  status: string;
  waitlist_no: number | null;
  score: number;
  eligible: boolean;
  adjusted: boolean;
};
type Summary = {
  program_id: string;
  seed: string;
  lottery_used: boolean;
  run_count: number;
  applicants: number;
  eligible: number;
  under_capacity: boolean;
  vacancies: number;
  counts: Record<string, number>;
  rows: Row[];
};

const AS_OF = new Date("2025-12-13T01:00:00Z");
const ago = (d: number) => new Date(AS_OF.getTime() - d * DAY_MS).toISOString();
const APPLY_BASE = new Date("2025-12-01T01:00:00Z").getTime();
const appliedMin = (m: number) =>
  new Date(APPLY_BASE + m * 60_000).toISOString();

const JOBS = {
  2: ["마케팅", "영업"],
  1: ["마케팅", "디자인"],
  0: ["IT"],
} as const;

// 라벨 ↔ 코드
const CHECKIN_CODE: Partial<Record<CheckinStatus, string>> = {
  "구직 중": "job_seeking",
  "취업했지만 이직 준비 중": "employed_job_changing",
};
const APP_CODE: Partial<Record<ApplicationStatus, string>> = {
  확정: "confirmed",
  수료: "completed",
  불참: "no_show",
  취소: "cancelled",
};
const SELECTION_CODE: Record<SelectionType, string> = {
  선착순: "first_come",
  선발형: "selective",
  추천형: "referral",
};
const DEGREE_LABEL: Record<string, string> = {
  bachelor: "학사",
  master: "석사",
};
const DRAFT_CODE = { 선발: "selected", 대기: "waitlisted", 탈락: "rejected" };

interface Other {
  status: ApplicationStatus;
  startAgo: number;
  endAgo: number;
  selection?: SelectionType;
}
interface Spec {
  id: string;
  jobs: 0 | 1 | 2 | null;
  grad: string;
  degree?: string;
  checkinStatus?: CheckinStatus;
  checkins?: number[];
  counsel?: number[];
  others?: Other[];
  applied: number;
}

const 선발형수료 = (startAgo: number, endAgo: number): Other => ({
  status: "수료",
  startAgo,
  endAgo,
});

// lib/scoring/selection.test.ts의 SPECS (졸업일만 1년 앞으로)
const SPECS: Spec[] = [
  {
    id: "A01",
    jobs: 2,
    grad: "2023-12-13",
    checkins: [10, 40],
    counsel: [20, 50],
    applied: 10,
  },
  {
    id: "A02",
    jobs: 2,
    grad: "2024-06-13",
    checkins: [5, 35, 65],
    counsel: [30],
    applied: 30,
  },
  { id: "A03", jobs: 1, grad: "2023-12-13", checkins: [10], applied: 40 },
  {
    id: "A04",
    jobs: 1,
    grad: "2024-12-13",
    checkins: [10, 40],
    counsel: [60],
    applied: 20,
  },
  {
    id: "A05",
    jobs: 2,
    grad: "2023-06-13",
    checkins: [1, 31],
    counsel: [2, 32],
    others: [{ status: "확정", startAgo: 30, endAgo: -30 }],
    applied: 25,
  },
  { id: "A06", jobs: 0, grad: "2025-06-13", checkins: [120], applied: 1 },
  {
    id: "A07",
    jobs: 2,
    grad: "2023-12-13",
    degree: "master",
    checkins: [10],
    applied: 2,
  },
  { id: "A08", jobs: 2, grad: "2022-06-13", checkins: [10], applied: 3 },
  { id: "A09", jobs: 1, grad: "2024-12-13", checkins: [10], applied: 100 },
  { id: "A10", jobs: 1, grad: "2024-12-13", checkins: [11], applied: 100 },
  { id: "A11", jobs: 1, grad: "2024-12-13", checkins: [12], applied: 100 },
  {
    id: "A12",
    jobs: 2,
    grad: "2023-12-13",
    checkinStatus: "취업했지만 이직 준비 중",
    checkins: [3],
    applied: 50,
  },
  {
    id: "A13",
    jobs: 1,
    grad: "2025-06-13",
    checkins: [100],
    counsel: [80],
    applied: 60,
  },
  {
    id: "A14",
    jobs: 2,
    grad: "2024-12-13",
    checkins: [10],
    others: [선발형수료(200, 170)],
    applied: 45,
  },
  {
    id: "A15",
    jobs: 2,
    grad: "2024-12-13",
    checkins: [10],
    others: [선발형수료(230, 200)],
    applied: 70,
  },
  {
    id: "A16",
    jobs: 1,
    grad: "2024-06-13",
    others: [{ ...선발형수료(30, 20), selection: "선착순" }],
    applied: 90,
  },
  {
    id: "A17",
    jobs: 0,
    grad: "2023-12-13",
    counsel: [15],
    others: [
      { status: "불참", startAgo: 40, endAgo: 35 },
      { status: "취소", startAgo: 20, endAgo: 10 },
    ],
    applied: 80,
  },
  { id: "A18", jobs: null, grad: "2024-12-13", applied: 5 },
  {
    id: "A19",
    jobs: 0,
    grad: "2025-09-01",
    checkins: [200],
    others: [선발형수료(90, 60)],
    applied: 4,
  },
  { id: "A20", jobs: 2, grad: "2026-02-20", applied: 6 },
];

const EXPECTED_SCORES: Record<string, number> = {
  A01: 100,
  A02: 90,
  A03: 65,
  A04: 65,
  A05: 90,
  A06: 25,
  A07: 65,
  A08: 65,
  A09: 55,
  A10: 55,
  A11: 55,
  A12: 65,
  A13: 50,
  A14: 65,
  A15: 75,
  A16: 55,
  A17: 45,
  A18: 30,
  A19: 10,
  A20: 60,
};

const SEED = "selection-2025-12-13-prog";

let t: TestDb;
let admin: string;
let op: string;
let mainProgram: string;
const appOf: Record<string, string> = {}; // spec id → application id
const specOf: Record<string, string> = {}; // application id → spec id
const tsInputs: Record<string, SelectionInput> = {};
let result: Summary;

const sortDetail = (d: ScoreDetail) => ({
  ...d,
  basis: {
    ...d.basis,
    recent_program_ids: [...d.basis.recent_program_ids].sort(),
  },
});

beforeAll(async () => {
  t = await createTestDb();
  admin = await makeStaff(t, "admin");
  op = await makeStaff(t, "counselor");

  mainProgram = await makeProgram(t, {
    selectionType: "selective",
    capacity: 5,
    waitlistLimit: 5,
    jobTags: ["마케팅", "영업"],
    eligibility: { grad_within_months: 36, degrees: ["bachelor"] },
    opens: new Date(APPLY_BASE - DAY_MS),
    closes: AS_OF,
    operator: op,
  });

  for (const s of SPECS) {
    const degree = s.degree ?? "bachelor";
    const g = await makeGrad(t, { grad: s.grad, degree });

    // 체크인: 최신 체크인이 희망 직무·상태를 정한다. 체크인 기록이 없는 사람(A16·A17·A20)은
    // 두 기간 밖(400일 전)에 한 건 넣어 희망 직무만 남긴다.
    const checkinDays =
      s.jobs == null
        ? []
        : s.checkins && s.checkins.length > 0
          ? s.checkins
          : [400];
    const checkinStatus = s.checkinStatus ?? "구직 중";
    for (const d of checkinDays) {
      await t.sql(
        `insert into public.checkins (graduate_id, status, desired_jobs, created_at) values ($1, $2, $3, $4)`,
        [g, CHECKIN_CODE[checkinStatus], [...JOBS[s.jobs!]], ago(d)],
      );
    }
    for (const d of s.counsel ?? []) {
      await t.sql(
        `insert into public.counseling_sessions (graduate_id, scheduled_at, status) values ($1, $2, 'completed')`,
        [g, ago(d)],
      );
    }
    const otherApplications: SelectionInput["otherApplications"] = [];
    for (const o of s.others ?? []) {
      const selection = o.selection ?? "선발형";
      const pid = await makeProgram(t, {
        selectionType: SELECTION_CODE[selection] as "selective" | "first_come",
        opens: ago(o.startAgo + 30),
        closes: ago(o.startAgo + 20),
        starts: ago(o.startAgo),
        ends: ago(o.endAgo),
      });
      await makeApplication(t, pid, g, { status: APP_CODE[o.status] });
      otherApplications.push({
        program_id: pid,
        status: o.status,
        selection_type: selection,
        starts_at: ago(o.startAgo),
        ends_at: ago(o.endAgo),
      });
    }
    const appId = await makeApplication(t, mainProgram, g, {
      appliedAt: appliedMin(s.applied),
    });
    appOf[s.id] = appId;
    specOf[appId] = s.id;

    tsInputs[s.id] = {
      application: { id: appId, applied_at: appliedMin(s.applied) },
      graduate: {
        dept: "경영학과",
        degree: DEGREE_LABEL[degree],
        grad_date: s.grad,
        status: "활동 중",
      },
      latestCheckin:
        s.jobs == null
          ? null
          : { status: checkinStatus, desired_jobs: [...JOBS[s.jobs]] },
      program: {
        id: mainProgram,
        job_tags: ["마케팅", "영업"],
        eligibility: { grad_within_months: 36, degrees: ["학사"] },
      },
      checkins: checkinDays.map((d) => ({ created_at: ago(d) })),
      counselingSessions: (s.counsel ?? []).map((d) => ({
        scheduled_at: ago(d),
      })),
      otherApplications,
      asOf: AS_OF,
    };
  }

  // 추첨 시드를 미리 정해 두면 run_selection이 그 시드를 쓴다 (재현용)
  await t.sql(
    `insert into public.selection_runs (program_id, seed) values ($1, $2)`,
    [mainProgram, SEED],
  );
  result = await rpc<Summary>(t, op, `public.run_selection($1)`, [mainProgram]);
});
afterAll(() => t.close());

describe("선발 점수 20명: SQL = TS (계획서 E12)", () => {
  it("20명 모두 기대 점수", async () => {
    const rows = await t.sql<{ id: string; score: string }>(
      `select id, score from public.applications where program_id = $1`,
      [mainProgram],
    );
    expect(rows).toHaveLength(20);
    expect(
      Object.fromEntries(rows.map((r) => [specOf[r.id], Number(r.score)])),
    ).toEqual(EXPECTED_SCORES);
  });

  it("항목별 구성(score_detail)이 TS selectionScore와 똑같다", async () => {
    const rows = await t.sql<{ id: string; score_detail: ScoreDetail }>(
      `select id, score_detail from public.applications where program_id = $1`,
      [mainProgram],
    );
    for (const r of rows) {
      const ts = selectionScore(tsInputs[specOf[r.id]]);
      expect(sortDetail(r.score_detail), specOf[r.id]).toEqual(
        sortDetail(ts.score_detail),
      );
    }
  });

  it("감점과 자격 미달: A05·A14·A19는 -10, A07·A08은 자격 0점과 이유", async () => {
    const rows = await t.sql<{ id: string; score_detail: ScoreDetail }>(
      `select id, score_detail from public.applications where program_id = $1`,
      [mainProgram],
    );
    const d = Object.fromEntries(
      rows.map((r) => [specOf[r.id], r.score_detail]),
    );
    expect(d.A05.recent_participation).toBe(-10);
    expect(d.A14.recent_participation).toBe(-10);
    expect(d.A19.recent_participation).toBe(-10);
    expect(d.A15.recent_participation).toBe(0); // 200일 전 종료
    expect(d.A16.recent_participation).toBe(0); // 선착순
    expect(d.A17.recent_participation).toBe(0); // 불참·취소
    expect(d.A07.eligibility).toBe(0);
    expect(d.A07.basis.eligibility_messages).toEqual(["학사 학위만 가능"]);
    expect(d.A08.basis.eligibility_messages).toEqual(["졸업 3년 이내만 가능"]);
    expect(d.A12.unemployed_period).toBe(0);
  });

  it("순위·선발 초안이 TS rankApplications·draftSelection과 같다 (정원 5, 대기 5)", () => {
    const scored = SPECS.map((s) => selectionScore(tsInputs[s.id]));
    const ranking = rankApplications(scored, SEED);
    const draft = draftSelection(ranking, { capacity: 5, waitlist_limit: 5 });
    const sqlRows = Object.fromEntries(
      result.rows.map((r) => [r.application_id, r]),
    );
    for (const d of draft) {
      const r = sqlRows[d.application_id];
      expect(
        { status: r.status, rank: r.rank, waitlist_no: r.waitlist_no },
        specOf[d.application_id],
      ).toEqual({
        status: DRAFT_CODE[d.status],
        rank: d.rank,
        waitlist_no: d.waitlist_no,
      });
    }
    expect(result.lottery_used).toBe(ranking.lottery_used);
  });

  it("순서: 점수 → 신청 시각 → 시드 추첨 (TS 테스트의 기대 순서)", () => {
    const lottery = ["A09", "A10", "A11"].sort((a, b) =>
      lotteryKey(SEED, appOf[a]) < lotteryKey(SEED, appOf[b]) ? -1 : 1,
    );
    const expected = [
      "A01",
      "A05",
      "A02",
      "A15",
      "A04",
      "A03",
      "A14",
      "A12",
      "A20",
      "A16",
      ...lottery,
      "A13",
      "A17",
      "A18",
      "A06",
      "A19",
      "A07",
      "A08", // 자격 미달 (순위 없음)
    ];
    const ranked = result.rows.filter((r) => r.rank != null);
    expect(ranked.map((r) => r.rank)).toEqual(ranked.map((_, i) => i + 1));
    expect(
      result.rows.slice(0, 18).map((r) => specOf[r.application_id]),
    ).toEqual(expected.slice(0, 18));
    expect(
      result.rows
        .slice(18)
        .map((r) => specOf[r.application_id])
        .sort(),
    ).toEqual(["A07", "A08"]);
    expect(
      result.rows
        .slice(18)
        .every((r) => r.rank == null && r.status === "rejected"),
    ).toBe(true);
    const pick = (s: string) =>
      result.rows
        .filter((r) => r.status === s)
        .map((r) => specOf[r.application_id]);
    expect(pick("selected")).toEqual(["A01", "A05", "A02", "A15", "A04"]);
    expect(pick("waitlisted")).toEqual(["A03", "A14", "A12", "A20", "A16"]);
    expect(result.counts).toEqual({
      selected: 5,
      waitlisted: 5,
      rejected: 10,
      pending: 0,
    });
  });

  it("시드를 기록하고, 추첨을 썼다고 표시한다", async () => {
    expect(result.seed).toBe(SEED);
    expect(result.lottery_used).toBe(true);
    const [run] = await t.sql<{
      seed: string;
      lottery_used: boolean;
      as_of: Date;
    }>(
      `select seed, lottery_used, as_of from public.selection_runs where program_id = $1`,
      [mainProgram],
    );
    expect(run).toMatchObject({ seed: SEED, lottery_used: true });
    expect(new Date(run.as_of).getTime()).toBe(AS_OF.getTime());
  });

  it("발표 전에는 신청 상태가 접수 그대로다 (초안은 selection_drafts에만)", async () => {
    const rows = await t.sql<{ status: string }>(
      `select distinct status from public.applications where program_id = $1`,
      [mainProgram],
    );
    expect(rows).toEqual([{ status: "submitted" }]);
  });

  it("관리자도 실행할 수 있고, 다시 돌려도 같은 결과(멱등)", async () => {
    const again = await rpc<Summary>(t, admin, `public.run_selection($1)`, [
      mainProgram,
    ]);
    expect(again.seed).toBe(SEED);
    expect(again.run_count).toBe(2);
    expect(again.rows).toEqual(result.rows);
  });
});

describe("동점 추첨 시드 재현", () => {
  let program: string;
  const apps: string[] = [];
  beforeAll(async () => {
    program = await makeProgram(t, {
      capacity: 2,
      waitlistLimit: 2,
      opens: daysFromNow(-10),
      closes: daysFromNow(-1),
      operator: op,
    });
    const appliedAt = daysFromNow(-5);
    for (let i = 0; i < 6; i++) {
      const g = await makeGrad(t, { grad: "2025-02-20" });
      apps.push(await makeApplication(t, program, g, { appliedAt }));
    }
  });

  it("점수·신청 시각이 같은 6명은 md5(seed:id) 순서, 시드는 기록되고 다시 돌려도 같다", async () => {
    const first = await rpc<Summary>(t, op, `public.run_selection($1)`, [
      program,
    ]);
    expect(first.seed).toMatch(/^[0-9a-f]{32}$/);
    expect(first.lottery_used).toBe(true);
    expect(new Set(first.rows.map((r) => r.score)).size).toBe(1);
    const expected = [...apps].sort((a, b) =>
      lotteryKey(first.seed, a) < lotteryKey(first.seed, b) ? -1 : 1,
    );
    expect(first.rows.map((r) => r.application_id)).toEqual(expected);
    expect(first.rows.map((r) => r.status)).toEqual([
      "selected",
      "selected",
      "waitlisted",
      "waitlisted",
      "rejected",
      "rejected",
    ]);
    const [{ seed }] = await t.sql<{ seed: string }>(
      `select seed from public.selection_runs where program_id = $1`,
      [program],
    );
    expect(seed).toBe(first.seed);

    const second = await rpc<Summary>(t, op, `public.run_selection($1)`, [
      program,
    ]);
    expect(second.seed).toBe(first.seed);
    expect(second.rows).toEqual(first.rows);
  });
});

describe("신청자가 정원보다 적음, 추천형, 실행 조건", () => {
  it("자격 충족자 전원 선발, 미달은 탈락, 빈자리 수를 돌려준다", async () => {
    const program = await makeProgram(t, {
      capacity: 10,
      waitlistLimit: 0,
      eligibility: { degrees: ["bachelor"] },
      opens: daysFromNow(-10),
      closes: daysFromNow(-1),
      operator: op,
    });
    for (const degree of ["bachelor", "bachelor", "master"]) {
      await makeApplication(t, program, await makeGrad(t, { degree }));
    }
    const r = await rpc<Summary>(t, op, `public.run_selection($1)`, [program]);
    expect(r.counts).toEqual({
      selected: 2,
      waitlisted: 0,
      rejected: 1,
      pending: 0,
    });
    expect(r).toMatchObject({
      applicants: 3,
      eligible: 2,
      under_capacity: true,
      vacancies: 8,
    });
  });

  it("추천형: 점수만 계산하고 후보 검토(pending), 상담사가 사유와 함께 골라 발표", async () => {
    const program = await makeProgram(t, {
      selectionType: "referral",
      capacity: 1,
      eligibility: { degrees: ["bachelor"] },
      opens: daysFromNow(-10),
      closes: daysFromNow(-1),
      operator: op,
    });
    const a1 = await makeApplication(t, program, await makeGrad(t));
    const a2 = await makeApplication(t, program, await makeGrad(t));
    const a3 = await makeApplication(
      t,
      program,
      await makeGrad(t, { degree: "master" }),
    );
    const r = await rpc<Summary>(t, op, `public.run_selection($1)`, [program]);
    expect(r.counts).toEqual({
      selected: 0,
      waitlisted: 0,
      rejected: 1,
      pending: 2,
    });

    await expect(
      t.asUser(op, `select public.publish_results($1)`, [program]),
    ).rejects.toThrow(/no_selection/);

    await rpc(t, op, `public.adjust_selection($1, 'selected', $2)`, [
      a2,
      "기업 요구 직무 경험이 가장 가까움",
    ]);
    const pub = await rpc<{ counts: Record<string, number> }>(
      t,
      op,
      `public.publish_results($1)`,
      [program],
    );
    expect(pub.counts).toEqual({ selected: 1, waitlisted: 0, rejected: 2 });
    const rows = await t.sql<{
      id: string;
      status: string;
      confirm_due_at: Date | null;
    }>(
      `select id, status, confirm_due_at from public.applications where program_id = $1`,
      [program],
    );
    const by = Object.fromEntries(rows.map((x) => [x.id, x]));
    expect(by[a2].status).toBe("selected");
    expect(by[a2].confirm_due_at).not.toBeNull();
    expect(by[a1].status).toBe("rejected");
    expect(by[a3].status).toBe("rejected");
  });

  it("마감 전이면 not_closed, 선착순이면 invalid_selection_type", async () => {
    const open = await makeProgram(t, {
      opens: daysFromNow(-1),
      closes: daysFromNow(1),
      operator: op,
    });
    await expect(
      t.asUser(op, `select public.run_selection($1)`, [open]),
    ).rejects.toThrow(/not_closed/);
    const fc = await makeProgram(t, {
      selectionType: "first_come",
      opens: daysFromNow(-10),
      closes: daysFromNow(-1),
      operator: op,
    });
    await expect(
      t.asUser(op, `select public.run_selection($1)`, [fc]),
    ).rejects.toThrow(/invalid_selection_type/);
  });
});
