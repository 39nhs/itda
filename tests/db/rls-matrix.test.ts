import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { seedWorld, type World } from "./fixtures";

/**
 * 설계서 "권한 매트릭스"의 칸마다 허용·거부 테스트.
 * 열: 졸업생 본인(gradA) / 담당 상담사(c1) / 프로그램 운영 상담사(c2) / 다른 상담사(c3) / 관리자(admin)
 * 기업 담당자 열은 확장 단계라 다루지 않는다.
 *
 * 상태 전이 규칙이 있는 쓰기(신청 상태 변경·점수 조정, 취업 확인, 프로그램 정원·취소)는 RPC 전용이라
 * 여기서는 "직접 쓰기는 막힘 + RPC가 쓰는 역할 판정 함수가 맞게 답함"을 확인한다.
 */

const DENIED = /permission denied|row-level security/;

let t: TestDb;
let w: World;

beforeAll(async () => {
  t = await createTestDb();
  w = await seedWorld(t);
});
afterAll(() => t.close());

const ids = (rows: { [k: string]: unknown }[], key = "id") =>
  rows.map((r) => r[key]);

describe("프로필·연락처", () => {
  it("본인: 읽기·수정", async () => {
    const g = await t.asUser(
      w.gradA,
      `select user_id, phone from public.graduates`,
    );
    expect(ids(g, "user_id")).toEqual([w.gradA]);
    const u = await t.asUser(
      w.gradA,
      `select id from public.users where id = $1`,
      [w.gradA],
    );
    expect(u).toHaveLength(1);
    const upd = await t.asUser(
      w.gradA,
      `update public.graduates set phone = '010-1111-2222' where user_id = $1 returning user_id`,
      [w.gradA],
    );
    expect(upd).toHaveLength(1);
    const name = await t.asUser(
      w.gradA,
      `update public.users set name = '테스트 졸업생A' where id = $1 returning id`,
      [w.gradA],
    );
    expect(name).toHaveLength(1);
  });

  it("본인: 다른 졸업생 프로필은 못 보고, 상태·담당·역할은 직접 못 바꾼다", async () => {
    expect(
      await t.asUser(
        w.gradA,
        `select 1 from public.graduates where user_id = $1`,
        [w.gradB],
      ),
    ).toEqual([]);
    expect(
      await t.asUser(w.gradA, `select 1 from public.users where id = $1`, [
        w.gradB,
      ]),
    ).toEqual([]);
    await expect(
      t.asUser(
        w.gradA,
        `update public.graduates set status = 'employed' where user_id = $1`,
        [w.gradA],
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(
        w.gradA,
        `update public.graduates set counselor_id = $2 where user_id = $1`,
        [w.gradA, w.c3],
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(
        w.gradA,
        `update public.users set role = 'admin' where id = $1`,
        [w.gradA],
      ),
    ).rejects.toThrow(DENIED);
    const other = await t.asUser(
      w.gradA,
      `update public.graduates set phone = '010-9999-9999' where user_id = $1 returning user_id`,
      [w.gradB],
    );
    expect(other).toEqual([]);
  });

  it("담당 상담사: 읽기 (수정은 불가)", async () => {
    const g = await t.asUser<{ user_id: string; phone: string }>(
      w.c1,
      `select user_id, phone from public.graduates`,
    );
    expect(ids(g, "user_id")).toEqual([w.gradA]);
    expect(g[0].phone).toBeTruthy();
    const u = await t.asUser(
      w.c1,
      `select name, email from public.users where id = $1`,
      [w.gradA],
    );
    expect(u).toHaveLength(1);
    const upd = await t.asUser(
      w.c1,
      `update public.graduates set phone = '010-0000-1234' where user_id = $1 returning user_id`,
      [w.gradA],
    );
    expect(upd).toEqual([]);
  });

  it("프로그램 운영 상담사: 신청자의 이름·학과만", async () => {
    const rows = await t.asUser<Record<string, unknown>>(
      w.c2,
      `select * from public.program_applicant_profiles($1)`,
      [w.p1],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      graduate_id: w.gradA,
      name: "테스트 졸업생A",
      dept: "가상학과",
    });
    expect(Object.keys(rows[0]).sort()).toEqual([
      "dept",
      "desired_jobs",
      "graduate_id",
      "name",
    ]);
  });

  it("프로그램 운영 상담사: 프로필 테이블과 남의 프로그램 신청자는 불가", async () => {
    expect(
      await t.asUser(
        w.c2,
        `select 1 from public.graduates where user_id = $1`,
        [w.gradA],
      ),
    ).toEqual([]);
    expect(
      await t.asUser(w.c2, `select 1 from public.users where id = $1`, [
        w.gradA,
      ]),
    ).toEqual([]);
    await expect(
      t.asUser(w.c2, `select * from public.program_applicant_profiles($1)`, [
        w.p2,
      ]),
    ).rejects.toThrow("forbidden");
    await expect(
      t.asUser(w.c3, `select * from public.program_applicant_profiles($1)`, [
        w.p1,
      ]),
    ).rejects.toThrow("forbidden");
  });

  it("다른 상담사: 불가", async () => {
    expect(
      await t.asUser(
        w.c3,
        `select 1 from public.graduates where user_id = $1`,
        [w.gradA],
      ),
    ).toEqual([]);
    expect(
      await t.asUser(w.c3, `select 1 from public.users where id = $1`, [
        w.gradA,
      ]),
    ).toEqual([]);
  });

  it("관리자: 읽기 (수정은 불가)", async () => {
    const g = await t.asUser(
      w.admin,
      `select user_id from public.graduates order by student_no`,
    );
    expect(ids(g, "user_id")).toEqual([w.gradA, w.gradB]);
    expect(
      await t.asUser(w.admin, `select 1 from public.users where id = $1`, [
        w.gradA,
      ]),
    ).toHaveLength(1);
    const upd = await t.asUser(
      w.admin,
      `update public.graduates set phone = '010-0000-0001' where user_id = $1 returning user_id`,
      [w.gradA],
    );
    expect(upd).toEqual([]);
  });

  it("로그인 전(anon): 불가", async () => {
    await expect(t.asAnon(`select 1 from public.graduates`)).rejects.toThrow(
      DENIED,
    );
    await expect(t.asAnon(`select 1 from public.users`)).rejects.toThrow(
      DENIED,
    );
  });
});

describe("체크인 답 (마음 상태 제외)", () => {
  it("본인: 읽기 (직접 쓰기는 RPC 전용이라 불가)", async () => {
    const rows = await t.asUser<{
      graduate_id: string;
      desired_jobs: string[];
    }>(w.gradA, `select graduate_id, desired_jobs from public.checkins`);
    expect(ids(rows, "graduate_id")).toEqual([w.gradA]);
    await expect(
      t.asUser(
        w.gradA,
        `insert into public.checkins (graduate_id, status) values ($1, 'job_seeking')`,
        [w.gradA],
      ),
    ).rejects.toThrow(DENIED);
  });

  it("담당 상담사: 읽기", async () => {
    const rows = await t.asUser(
      w.c1,
      `select graduate_id, status, stage, needs from public.checkins`,
    );
    expect(ids(rows, "graduate_id")).toEqual([w.gradA]);
  });

  it("프로그램 운영 상담사: 희망 직무만", async () => {
    const rows = await t.asUser<{ desired_jobs: string[] }>(
      w.c2,
      `select desired_jobs from public.program_applicant_profiles($1)`,
      [w.p1],
    );
    expect(rows[0].desired_jobs).toEqual(["marketing"]);
    expect(await t.asUser(w.c2, `select 1 from public.checkins`)).toEqual([]);
  });

  it("다른 상담사: 불가", async () => {
    expect(
      await t.asUser(
        w.c3,
        `select 1 from public.checkins where graduate_id = $1`,
        [w.gradA],
      ),
    ).toEqual([]);
  });

  it("관리자: 집계만", async () => {
    expect(await t.asUser(w.admin, `select 1 from public.checkins`)).toEqual(
      [],
    );
    const stats = await t.asUser<{
      dept: string;
      graduates: string;
      checkins: string;
    }>(w.admin, `select * from public.stats_checkins_by_dept()`);
    expect(stats.find((s) => s.dept === "가상학과")).toMatchObject({
      graduates: 1,
      checkins: 1,
    });
    expect(Object.keys(stats[0])).not.toContain("mood");
    await expect(
      t.asUser(w.c1, `select * from public.stats_checkins_by_dept()`),
    ).rejects.toThrow("forbidden");
  });
});

describe("마음 상태·자유 메모", () => {
  const memo = `select memo from public.checkins where graduate_id = $1`;
  const notes = `select public.counselor_checkin_notes($1) as r`;

  it("본인: 읽기", async () => {
    expect(await t.asUser(w.gradA, memo, [w.gradA])).toEqual([
      { memo: "메모A" },
    ]);
    expect(
      await t.asUser(w.gradA, `select mood from public.my_checkin_moods()`),
    ).toEqual([{ mood: 2 }]);
    expect(await t.asUser(w.gradA, memo, [w.gradB])).toEqual([]);
  });

  it("담당 상담사: 읽기 (마음 상태는 공유에 동의했을 때, tests/db/mood-share.test.ts)", async () => {
    const [{ r }] = await t.asUser<{ r: { rows: object[] } }>(w.c1, notes, [
      w.gradA,
    ]);
    expect(r.rows).toMatchObject([{ mood: 2, memo: "메모A" }]);
  });

  it.each(["c2", "c3", "admin"] as const)(
    "운영 상담사·다른 상담사·관리자: 불가 (%s)",
    async (who) => {
      expect(await t.asUser(w[who], memo, [w.gradA])).toEqual([]);
      await expect(t.asUser(w[who], notes, [w.gradA])).rejects.toThrow(
        /forbidden/,
      );
    },
  );

  it("마음 상태 칸은 누구도 표에서 바로 읽지 못한다", async () => {
    for (const who of [w.gradA, w.c1, w.admin])
      await expect(
        t.asUser(who, `select mood from public.checkins`),
      ).rejects.toThrow(/permission denied/);
  });
});

describe("위험도와 이유", () => {
  const q = `select score, level, reasons from public.risk_scores where graduate_id = $1`;

  it("본인: 불가", async () => {
    expect(await t.asUser(w.gradA, q, [w.gradA])).toEqual([]);
  });

  it("담당 상담사: 읽기", async () => {
    const rows = await t.asUser<{ level: string; reasons: string[] }>(w.c1, q, [
      w.gradA,
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].level).toBe("urgent");
    expect(rows[0].reasons).toContain("mood_low");
  });

  it("프로그램 운영 상담사: 불가", async () => {
    expect(await t.asUser(w.c2, q, [w.gradA])).toEqual([]);
  });

  it("다른 상담사: 불가", async () => {
    expect(await t.asUser(w.c3, q, [w.gradA])).toEqual([]);
  });

  it("관리자: 집계만", async () => {
    expect(await t.asUser(w.admin, q, [w.gradA])).toEqual([]);
    const stats = await t.asUser<{
      dept: string;
      level: string;
      graduates: number;
    }>(w.admin, `select * from public.stats_risk_by_dept()`);
    expect(stats).toContainEqual({
      dept: "가상학과",
      level: "urgent",
      graduates: 1,
    });
    await expect(
      t.asUser(w.c3, `select * from public.stats_risk_by_dept()`),
    ).rejects.toThrow("forbidden");
  });
});

describe("상담 기록·AI 요약", () => {
  const q = `select note, ai_summary from public.counseling_sessions where graduate_id = $1`;
  const insert = `insert into public.counseling_sessions (graduate_id, counselor_id, status, note) values ($1, $2, 'completed', '메모')`;

  it("본인: 불가 (예약 정보만 my_counseling_sessions로)", async () => {
    expect(await t.asUser(w.gradA, q, [w.gradA])).toEqual([]);
    const mine = await t.asUser<Record<string, unknown>>(
      w.gradA,
      `select * from public.my_counseling_sessions()`,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      id: w.sessionA,
      counselor_name: "상담사 하나",
      question: "서류 준비",
    });
    expect(Object.keys(mine[0])).not.toContain("note");
    expect(Object.keys(mine[0])).not.toContain("ai_summary");
    expect(
      await t.asUser(w.gradB, `select * from public.my_counseling_sessions()`),
    ).toEqual([]);
  });

  it("담당 상담사: 읽기·작성", async () => {
    expect(await t.asUser(w.c1, q, [w.gradA])).toEqual([
      { note: "상담 메모A", ai_summary: { summary: ["요약"] } },
    ]);
    const upd = await t.asUser(
      w.c1,
      `update public.counseling_sessions set note = '상담 메모A 수정', next_due = '2027-02-01' where id = $1 returning id`,
      [w.sessionA],
    );
    expect(upd).toHaveLength(1);
    await t.asUser(w.c1, insert, [w.gradA, w.c1]);
    expect(await t.asUser(w.c1, q, [w.gradA])).toHaveLength(2);
  });

  it("프로그램 운영 상담사: 불가", async () => {
    expect(await t.asUser(w.c2, q, [w.gradA])).toEqual([]);
    await expect(t.asUser(w.c2, insert, [w.gradA, w.c2])).rejects.toThrow(
      DENIED,
    );
  });

  it("다른 상담사: 불가", async () => {
    expect(await t.asUser(w.c3, q, [w.gradA])).toEqual([]);
    const upd = await t.asUser(
      w.c3,
      `update public.counseling_sessions set note = 'x' where id = $1 returning id`,
      [w.sessionA],
    );
    expect(upd).toEqual([]);
    await expect(t.asUser(w.c3, insert, [w.gradA, w.c3])).rejects.toThrow(
      DENIED,
    );
  });

  it("관리자: 불가", async () => {
    expect(await t.asUser(w.admin, q, [w.gradA])).toEqual([]);
    await expect(t.asUser(w.admin, insert, [w.gradA, w.admin])).rejects.toThrow(
      DENIED,
    );
  });
});

describe("연락 시도 로그", () => {
  const q = `select channel, result from public.contacts where graduate_id = $1`;
  const insert = `insert into public.contacts (graduate_id, counselor_id, channel, result) values ($1, $2, 'phone', 'no_answer')`;

  it("본인: 불가", async () => {
    expect(await t.asUser(w.gradA, q, [w.gradA])).toEqual([]);
    await expect(t.asUser(w.gradA, insert, [w.gradA, w.c1])).rejects.toThrow(
      DENIED,
    );
  });

  it("담당 상담사: 읽기·작성", async () => {
    expect(await t.asUser(w.c1, q, [w.gradA])).toEqual([
      { channel: "phone", result: "reached" },
    ]);
    await t.asUser(w.c1, insert, [w.gradA, w.c1]);
    expect(await t.asUser(w.c1, q, [w.gradA])).toHaveLength(2);
    // 다른 상담사 이름으로는 기록할 수 없다
    await expect(t.asUser(w.c1, insert, [w.gradA, w.c3])).rejects.toThrow(
      DENIED,
    );
  });

  it("프로그램 운영 상담사: 불가", async () => {
    expect(await t.asUser(w.c2, q, [w.gradA])).toEqual([]);
    await expect(t.asUser(w.c2, insert, [w.gradA, w.c2])).rejects.toThrow(
      DENIED,
    );
  });

  it("다른 상담사: 불가", async () => {
    expect(await t.asUser(w.c3, q, [w.gradA])).toEqual([]);
    await expect(t.asUser(w.c3, insert, [w.gradA, w.c3])).rejects.toThrow(
      DENIED,
    );
  });

  it("관리자: 집계만", async () => {
    expect(await t.asUser(w.admin, q, [w.gradA])).toEqual([]);
    await expect(t.asUser(w.admin, insert, [w.gradA, w.admin])).rejects.toThrow(
      DENIED,
    );
    const stats = await t.asUser<{
      dept: string;
      result: string;
      contacts: number;
    }>(w.admin, `select * from public.stats_contacts_by_dept()`);
    expect(stats).toContainEqual({
      dept: "다른가상학과",
      result: "no_answer",
      contacts: 1,
    });
    await expect(
      t.asUser(w.gradA, `select * from public.stats_contacts_by_dept()`),
    ).rejects.toThrow("forbidden");
  });
});

describe("신청 내역", () => {
  const q = `select id from public.applications order by applied_at`;

  it("본인: 본인 것만 읽기 (상태는 직접 못 바꿈)", async () => {
    expect(ids(await t.asUser(w.gradA, q))).toEqual([w.appA]);
    await expect(
      t.asUser(
        w.gradA,
        `update public.applications set status = 'confirmed' where id = $1`,
        [w.appA],
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(
        w.gradA,
        `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'confirmed')`,
        [w.p2, w.gradA],
      ),
    ).rejects.toThrow(DENIED);
    const ev = await t.asUser(
      w.gradA,
      `select application_id from public.application_events`,
    );
    expect(ids(ev, "application_id")).toEqual([w.appA]);
  });

  it("담당 상담사: 읽기", async () => {
    expect(ids(await t.asUser(w.c1, q))).toEqual([w.appA]);
    expect(
      ids(
        await t.asUser(
          w.c1,
          `select application_id from public.application_events`,
        ),
        "application_id",
      ),
    ).toEqual([w.appA]);
  });

  it("프로그램 운영 상담사: 해당 프로그램 읽기·상태 변경(RPC 판정)", async () => {
    expect(ids(await t.asUser(w.c2, q))).toEqual([w.appA]);
    // 상태 변경은 RPC 전용. RPC가 쓰는 판정 함수가 운영 상담사에게만 참이다
    expect(
      await t.asUser(w.c2, `select public.is_program_operator($1) as ok`, [
        w.p1,
      ]),
    ).toEqual([{ ok: true }]);
    expect(
      await t.asUser(w.c2, `select public.is_program_operator($1) as ok`, [
        w.p2,
      ]),
    ).toEqual([{ ok: false }]);
    await expect(
      t.asUser(
        w.c2,
        `update public.applications set status = 'selected' where id = $1`,
        [w.appA],
      ),
    ).rejects.toThrow(DENIED);
  });

  it("다른 상담사: 불가", async () => {
    // c3는 gradB의 담당이므로 gradB 신청만 보인다
    expect(ids(await t.asUser(w.c3, q))).toEqual([w.appB]);
    expect(
      await t.asUser(w.c3, `select public.is_program_operator($1) as ok`, [
        w.p1,
      ]),
    ).toEqual([{ ok: false }]);
    expect(
      await t.asUser(
        w.c3,
        `select 1 from public.application_events where application_id = $1`,
        [w.appA],
      ),
    ).toEqual([]);
  });

  it("관리자: 읽기", async () => {
    expect((await t.asUser(w.admin, q)).length).toBe(2);
    await expect(
      t.asUser(
        w.admin,
        `update public.applications set status = 'cancelled' where id = $1`,
        [w.appA],
      ),
    ).rejects.toThrow(DENIED);
  });
});

describe("선발 점수", () => {
  const q = `select score, score_detail from public.applications where id = $1`;

  it("본인: 본인 항목별 구성", async () => {
    const rows = await t.asUser<{
      score: string;
      score_detail: Record<string, number>;
    }>(w.gradA, q, [w.appA]);
    expect(rows[0].score_detail).toEqual({
      job_match: 40,
      eligibility: 20,
      unemployed_period: 10,
    });
    expect(await t.asUser(w.gradB, q, [w.appA])).toEqual([]);
  });

  it("담당 상담사: 읽기", async () => {
    expect(await t.asUser(w.c1, q, [w.appA])).toHaveLength(1);
  });

  it("프로그램 운영 상담사: 읽기·조정(RPC 전용, 사유 필수)", async () => {
    expect(await t.asUser(w.c2, q, [w.appA])).toHaveLength(1);
    await expect(
      t.asUser(
        w.c2,
        `update public.applications set score = 99 where id = $1`,
        [w.appA],
      ),
    ).rejects.toThrow(DENIED);
  });

  it("다른 상담사: 불가", async () => {
    expect(await t.asUser(w.c3, q, [w.appA])).toEqual([]);
  });

  it("관리자: 읽기", async () => {
    expect(await t.asUser(w.admin, q, [w.appA])).toHaveLength(1);
  });
});

describe("경쟁률·신청 수", () => {
  const q = `select wish_count, applied_count, capacity, ratio, remaining from public.program_stats where program_id = $1`;
  const expected = {
    wish_count: 2,
    applied_count: 1,
    capacity: 2,
    ratio: "0.50",
    remaining: 2,
  };

  it.each([
    ["본인", "gradA"],
    ["담당 상담사", "c1"],
    ["프로그램 운영 상담사", "c2"],
    ["다른 상담사", "c3"],
    ["관리자", "admin"],
  ] as const)("%s: 읽기", async (_label, who) => {
    const rows = await t.asUser<Record<string, unknown>>(w[who], q, [w.p1]);
    expect(rows).toHaveLength(1);
    expect({ ...rows[0], ratio: String(rows[0].ratio) }).toEqual(expected);
  });

  it("졸업생은 남의 관심 담기 행은 못 보지만 집계에는 들어간다", async () => {
    expect(
      await t.asUser(w.gradA, `select graduate_id from public.wishlists`),
    ).toEqual([{ graduate_id: w.gradA }]);
  });

  it("로그인 전(anon): 불가", async () => {
    await expect(
      t.asAnon(`select * from public.program_stats`),
    ).rejects.toThrow(DENIED);
  });
});

describe("취업 정보", () => {
  const q = `select id from public.employments where graduate_id = $1`;

  it("본인: 읽기·등록", async () => {
    expect(ids(await t.asUser(w.gradA, q, [w.gradA]))).toEqual([w.employmentA]);
    await t.asUser(
      w.gradA,
      `insert into public.employments (graduate_id, company, job_title, start_date) values ($1, '가상회사2', '기획', '2027-04-01')`,
      [w.gradA],
    );
    expect(await t.asUser(w.gradA, q, [w.gradA])).toHaveLength(2);
  });

  it("본인: 확인 표시는 직접 못 하고 남의 것은 등록 불가", async () => {
    await expect(
      t.asUser(
        w.gradA,
        `insert into public.employments (graduate_id, company, verified_by, verified_at) values ($1, '가상', $1, now())`,
        [w.gradA],
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(
        w.gradA,
        `insert into public.employments (graduate_id, company) values ($1, '가상')`,
        [w.gradB],
      ),
    ).rejects.toThrow(DENIED);
  });

  it("담당 상담사: 읽기·확인(verify_employment RPC 전용)", async () => {
    expect(ids(await t.asUser(w.c1, q, [w.gradA]))).toContain(w.employmentA);
    expect(
      await t.asUser(w.c1, `select public.is_assigned_counselor($1) as ok`, [
        w.gradA,
      ]),
    ).toEqual([{ ok: true }]);
    await expect(
      t.asUser(
        w.c1,
        `update public.employments set verified_at = now() where id = $1`,
        [w.employmentA],
      ),
    ).rejects.toThrow(DENIED);
  });

  it("프로그램 운영 상담사: 불가", async () => {
    expect(await t.asUser(w.c2, q, [w.gradA])).toEqual([]);
  });

  it("다른 상담사: 불가", async () => {
    expect(await t.asUser(w.c3, q, [w.gradA])).toEqual([]);
    expect(
      await t.asUser(w.c3, `select public.is_assigned_counselor($1) as ok`, [
        w.gradA,
      ]),
    ).toEqual([{ ok: false }]);
  });

  it("관리자: 읽기", async () => {
    expect((await t.asUser(w.admin, q, [w.gradA])).length).toBeGreaterThan(0);
    expect(
      await t.asUser(w.admin, `select public.is_assigned_counselor($1) as ok`, [
        w.gradA,
      ]),
    ).toEqual([{ ok: false }]);
  });
});

describe("프로그램·공고", () => {
  const updTitle = `update public.programs set title = $2 where id = $1 returning id`;

  it("본인: 읽기 (등록·수정 불가)", async () => {
    expect(
      (await t.asUser(w.gradA, `select id from public.programs`)).length,
    ).toBe(2);
    expect(
      (await t.asUser(w.gradA, `select id from public.job_postings`)).length,
    ).toBe(1);
    expect(await t.asUser(w.gradA, updTitle, [w.p1, "바꿈"])).toEqual([]);
    await expect(
      t.asUser(
        w.gradA,
        `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
         values ('camp', 'x', 'first_come', 1, now(), now() + interval '1 day')`,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(
        w.gradA,
        `insert into public.job_postings (company, title) values ('x', 'y')`,
      ),
    ).rejects.toThrow(DENIED);
  });

  it("담당 상담사: 읽기 (수정 불가)", async () => {
    expect(
      (await t.asUser(w.c1, `select id from public.programs`)).length,
    ).toBe(2);
    expect(await t.asUser(w.c1, updTitle, [w.p1, "바꿈"])).toEqual([]);
  });

  it("프로그램 운영 상담사: 읽기·수정 (자기 프로그램 안내 문구)", async () => {
    expect(
      await t.asUser(w.c2, updTitle, [w.p1, "가상 인턴십 (수정)"]),
    ).toEqual([{ id: w.p1 }]);
    expect(await t.asUser(w.c2, updTitle, [w.p2, "바꿈"])).toEqual([]);
    // 정원·상태는 upsert_program / cancel_program RPC로만
    await expect(
      t.asUser(w.c2, `update public.programs set capacity = 10 where id = $1`, [
        w.p1,
      ]),
    ).rejects.toThrow(DENIED);
  });

  it("다른 상담사: 읽기 (수정 불가)", async () => {
    expect(
      (await t.asUser(w.c3, `select id from public.programs`)).length,
    ).toBe(2);
    expect(await t.asUser(w.c3, updTitle, [w.p1, "바꿈"])).toEqual([]);
  });

  it("관리자: 등록·수정·취소", async () => {
    const [{ id }] = await t.asUser<{ id: string }>(
      w.admin,
      `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
       values ('training', '가상 교육', 'first_come', 20, now() + interval '7 day', now() + interval '8 day') returning id`,
    );
    expect(await t.asUser(w.admin, updTitle, [id, "가상 교육 (수정)"])).toEqual(
      [{ id }],
    );
    const [{ id: jp }] = await t.asUser<{ id: string }>(
      w.admin,
      `insert into public.job_postings (company, title) values ('가상기업2', '가상 공고2') returning id`,
    );
    expect(
      await t.asUser(
        w.admin,
        `update public.job_postings set title = 'y' where id = $1 returning id`,
        [jp],
      ),
    ).toEqual([{ id: jp }]);
    expect(
      await t.asUser(
        w.admin,
        `delete from public.job_postings where id = $1 returning id`,
        [jp],
      ),
    ).toEqual([{ id: jp }]);
    // 운영 상담사 지정도 관리자만
    await t.asUser(
      w.admin,
      `insert into public.program_operators (program_id, counselor_id) values ($1, $2)`,
      [id, w.c3],
    );
    await expect(
      t.asUser(
        w.c3,
        `insert into public.program_operators (program_id, counselor_id) values ($1, $2)`,
        [w.p2, w.c3],
      ),
    ).rejects.toThrow(DENIED);
  });
});

describe("규칙 설정값", () => {
  const q = `select value from public.settings where key = 'application.selective_limit'`;
  const upd = `update public.settings set value = '4' where key = 'application.selective_limit' returning key`;

  it("본인: 불가", async () => {
    expect(await t.asUser(w.gradA, q)).toEqual([]);
    expect(await t.asUser(w.gradA, upd)).toEqual([]);
  });

  it.each([
    ["담당 상담사", "c1"],
    ["프로그램 운영 상담사", "c2"],
    ["다른 상담사", "c3"],
  ] as const)("%s: 읽기 (수정 불가)", async (_label, who) => {
    expect(await t.asUser(w[who], q)).toEqual([{ value: 3 }]);
    expect(await t.asUser(w[who], upd)).toEqual([]);
  });

  it("관리자: 수정 (감사 로그에 남음)", async () => {
    expect(await t.asUser(w.admin, upd)).toEqual([
      { key: "application.selective_limit" },
    ]);
    const [row] = await t.sql<{ value: number; updated_by: string }>(
      `select value, updated_by from public.settings where key = 'application.selective_limit'`,
    );
    expect(row).toEqual({ value: 4, updated_by: w.admin });
    const logs = await t.sql<{
      actor_id: string;
      detail: { old: number; new: number };
    }>(
      `select actor_id, detail from public.audit_logs where action = 'settings_update' and target_id = 'application.selective_limit'`,
    );
    expect(logs).toEqual([{ actor_id: w.admin, detail: { old: 3, new: 4 } }]);
    await t.asUser(
      w.admin,
      `update public.settings set value = '3' where key = 'application.selective_limit'`,
    );
  });
});

describe("감사 로그", () => {
  beforeAll(async () => {
    await t.asUser(
      w.c1,
      `select public.log_audit('contact_revealed', $1, '{}')`,
      [w.gradA],
    );
  });

  it.each([
    ["본인", "gradA"],
    ["담당 상담사", "c1"],
    ["프로그램 운영 상담사", "c2"],
    ["다른 상담사", "c3"],
  ] as const)("%s: 불가", async (_label, who) => {
    expect(await t.asUser(w[who], `select 1 from public.audit_logs`)).toEqual(
      [],
    );
  });

  it("관리자: 읽기 (쓰기·수정·삭제는 불가)", async () => {
    const rows = await t.asUser<{ actor_id: string }>(
      w.admin,
      `select actor_id from public.audit_logs where action = 'contact_revealed'`,
    );
    expect(rows).toEqual([{ actor_id: w.c1 }]);
    await expect(
      t.asUser(
        w.admin,
        `insert into public.audit_logs (actor_id, action) values ($1, 'fake')`,
        [w.admin],
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(w.admin, `update public.audit_logs set action = 'x'`),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(w.admin, `delete from public.audit_logs`),
    ).rejects.toThrow(DENIED);
  });
});
