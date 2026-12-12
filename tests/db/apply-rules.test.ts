import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  apply,
  newGraduate,
  newGraduates,
  newProgram,
  notificationsOf,
} from "./apply-fixtures";

/**
 * E8 신청 엔진: apply_to_program의 규칙 (설계서 "신청 규칙", "동시 접속 처리", "예외 상황 > 신청").
 * PGlite는 연결이 하나라 진짜 동시 요청은 재현하지 못한다. 동시성은 행 잠금 SQL(아래 마지막 테스트로 존재만 확인)과
 * k6 부하 테스트(tests/load/apply-burst.js)가 맡는다.
 */

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(() => t.close());

describe("정원과 대기", () => {
  it("정원 30인 선착순에서 30명은 확정, 31번째는 대기 1번", async () => {
    const p = await newProgram(t, { selection: "first_come", capacity: 30 });
    const grads = await newGraduates(t, 31);
    const results = [];
    for (const g of grads) results.push(await apply(t, g, p));
    expect(results.slice(0, 30).every((r) => r.status === "confirmed")).toBe(
      true,
    );
    expect(results[30].status).toBe("waitlisted");
    expect(results[30].waitlist_no).toBe(1);

    const [stats] = await t.sql<{
      applied_count: number;
      confirmed_count: number;
      waitlist_count: number;
      remaining: number;
    }>(
      `select applied_count, confirmed_count, waitlist_count, remaining from public.program_stats where program_id = $1`,
      [p],
    );
    expect(stats).toMatchObject({
      applied_count: 31,
      confirmed_count: 30,
      waitlist_count: 1,
      remaining: 0,
    });
  });

  it("대기 한도까지 차면 waitlist_full, 다음 회차 알림 받기를 누를 수 있다", async () => {
    const p = await newProgram(t, {
      selection: "first_come",
      capacity: 1,
      waitlistLimit: 1,
    });
    const [a, b, c] = await newGraduates(t, 3);
    expect((await apply(t, a, p)).status).toBe("confirmed");
    expect((await apply(t, b, p)).status).toBe("waitlisted");
    await expect(apply(t, c, p)).rejects.toThrow(/waitlist_full/);
    const [{ r }] = await t.asUser<{
      r: { requested: boolean; series_id: string };
    }>(c, `select public.request_next_round_alert($1) as r`, [p]);
    expect(r).toMatchObject({ requested: true, series_id: p });
    // 두 번 눌러도 1건
    await t.asUser(c, `select public.request_next_round_alert($1)`, [p]);
    const rows = await t.asUser(c, `select * from public.next_round_alerts`);
    expect(rows.length).toBe(1);
  });

  it("선발형은 마감 전 신청이 모두 submitted (정원과 무관)", async () => {
    const p = await newProgram(t, { selection: "selective", capacity: 1 });
    const [a, b] = await newGraduates(t, 2);
    expect((await apply(t, a, p)).status).toBe("submitted");
    expect((await apply(t, b, p)).status).toBe("submitted");
  });
});

describe("멱등: 연타·재요청", () => {
  it("같은 사람이 여러 번 보내도 신청은 1건이고 같은 결과를 돌려준다", async () => {
    const p = await newProgram(t, { selection: "first_come", capacity: 5 });
    const g = await newGraduate(t);
    const first = await apply(t, g, p);
    const second = await apply(t, g, p);
    const third = await apply(t, g, p);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    const rows = await t.sql(
      `select 1 from public.applications where program_id = $1 and graduate_id = $2`,
      [p, g],
    );
    expect(rows.length).toBe(1);
    const events = await t.sql(
      `select 1 from public.application_events where application_id = $1`,
      [first.application_id],
    );
    expect(events.length).toBe(1);
    expect((await notificationsOf(t, g, "application_result")).length).toBe(1);
  });

  it("대기 결과도 다시 보내면 같은 대기 번호", async () => {
    const p = await newProgram(t, { selection: "first_come", capacity: 1 });
    const [a, b] = await newGraduates(t, 2);
    await apply(t, a, p);
    const w1 = await apply(t, b, p);
    const w2 = await apply(t, b, p);
    expect(w2).toEqual(w1);
    expect(w2.waitlist_no).toBe(1);
  });

  it("마감 뒤에 다시 보내도 기존 결과를 돌려준다 (closed가 아니라)", async () => {
    const p = await newProgram(t, { selection: "first_come", capacity: 1 });
    const g = await newGraduate(t);
    const first = await apply(t, g, p);
    await t.sql(
      `update public.programs set apply_closes_at = clock_timestamp() where id = $1`,
      [p],
    );
    expect(await apply(t, g, p)).toEqual(first);
  });
});

describe("서버 시각 기준 오픈·마감", () => {
  it("오픈 1초 전 요청은 not_open", async () => {
    const p = await newProgram(t, {
      selection: "first_come",
      opens: "+1 second",
    });
    const g = await newGraduate(t);
    await expect(apply(t, g, p)).rejects.toThrow(/not_open/);
  });

  it("오픈 직후 요청은 허용", async () => {
    const p = await newProgram(t, {
      selection: "first_come",
      opens: "+1 second",
    });
    await t.sql(
      `update public.programs set apply_opens_at = clock_timestamp() where id = $1`,
      [p],
    );
    const g = await newGraduate(t);
    expect((await apply(t, g, p)).status).toBe("confirmed");
  });

  it("마감 직후 요청은 closed", async () => {
    const p = await newProgram(t, { selection: "first_come" });
    await t.sql(
      `update public.programs set apply_closes_at = clock_timestamp() where id = $1`,
      [p],
    );
    const g = await newGraduate(t);
    await expect(apply(t, g, p)).rejects.toThrow(/closed/);
  });

  it("일시 중지된 프로그램은 paused, 운영 취소된 프로그램은 closed", async () => {
    const p1 = await newProgram(t, { selection: "first_come" });
    const p2 = await newProgram(t, { selection: "first_come" });
    await t.sql(`update public.programs set status = 'paused' where id = $1`, [
      p1,
    ]);
    await t.sql(
      `update public.programs set status = 'cancelled' where id = $1`,
      [p2],
    );
    const g = await newGraduate(t);
    await expect(apply(t, g, p1)).rejects.toThrow(/paused/);
    await expect(apply(t, g, p2)).rejects.toThrow(/closed/);
  });
});

describe("신청 규칙", () => {
  it("선발형은 동시에 3개까지, 선착순은 제한 없음", async () => {
    const g = await newGraduate(t);
    const sel = [];
    for (let i = 0; i < 4; i += 1)
      sel.push(await newProgram(t, { selection: "selective" }));
    for (let i = 0; i < 3; i += 1)
      expect((await apply(t, g, sel[i])).status).toBe("submitted");
    await expect(apply(t, g, sel[3])).rejects.toThrow(/limit_exceeded/);
    // 선착순은 한도와 무관
    const fc = await newProgram(t, { selection: "first_come" });
    expect((await apply(t, g, fc)).status).toBe("confirmed");
  });

  it("확정한 프로그램과 진행 기간이 겹치는 선착순은 schedule_conflict", async () => {
    const g = await newGraduate(t);
    const p1 = await newProgram(t, {
      selection: "first_come",
      starts: "+30 days",
      ends: "+32 days",
    });
    const p2 = await newProgram(t, {
      selection: "first_come",
      starts: "+31 days",
      ends: "+33 days",
    });
    const p3 = await newProgram(t, {
      selection: "first_come",
      starts: "+40 days",
      ends: "+41 days",
    });
    expect((await apply(t, g, p1)).status).toBe("confirmed");
    await expect(apply(t, g, p2)).rejects.toThrow(/schedule_conflict/);
    expect((await apply(t, g, p3)).status).toBe("confirmed");
  });

  it("신청 제한 기간 중에는 선발형 penalized, 선착순은 허용", async () => {
    const g = await newGraduate(t);
    await t.sql(
      `insert into public.penalties (graduate_id, reason, until) values ($1, 'no_show', now() + interval '10 days')`,
      [g],
    );
    const sel = await newProgram(t, { selection: "selective" });
    const fc = await newProgram(t, { selection: "first_come" });
    await expect(apply(t, g, sel)).rejects.toThrow(/penalized/);
    expect((await apply(t, g, fc)).status).toBe("confirmed");
  });

  it("해제됐거나 기간이 지난 제한은 막지 않는다", async () => {
    const g = await newGraduate(t);
    await t.sql(
      `insert into public.penalties (graduate_id, reason, until, lifted_at)
       values ($1, 'no_show', now() + interval '10 days', now()), ($1, 'no_show', now() - interval '1 day', null)`,
      [g],
    );
    const sel = await newProgram(t, { selection: "selective" });
    expect((await apply(t, g, sel)).status).toBe("submitted");
  });

  it("자격 미달은 not_eligible (졸업 연도·졸업 후 기간·학과·학위)", async () => {
    const g = await newGraduate(t, {
      dept: "가상학과",
      degree: "bachelor",
      gradDate: "2020-02-20",
    });
    const cases: Record<string, unknown>[] = [
      { grad_years: [2025, 2026] },
      { grad_within_months: 24 },
      { depts: ["다른학과"] },
      { degrees: ["석사"] },
    ];
    for (const eligibility of cases) {
      const p = await newProgram(t, { selection: "first_come", eligibility });
      await expect(apply(t, g, p), JSON.stringify(eligibility)).rejects.toThrow(
        /not_eligible/,
      );
    }
    const ok = await newProgram(t, {
      selection: "first_come",
      eligibility: {
        grad_years: [2020],
        depts: ["가상학과"],
        degrees: ["학사"],
      },
    });
    expect((await apply(t, g, ok)).status).toBe("confirmed");
    const okCode = await newProgram(t, {
      selection: "first_come",
      eligibility: { degrees: ["bachelor"] },
    });
    expect((await apply(t, g, okCode)).status).toBe("confirmed");
  });

  it("가입 승인 대기자는 선발형 approval_pending, 선착순은 허용", async () => {
    const g = await newGraduate(t, { approval: "pending" });
    const sel = await newProgram(t, { selection: "selective" });
    const fc = await newProgram(t, { selection: "first_come" });
    await expect(apply(t, g, sel)).rejects.toThrow(/approval_pending/);
    expect((await apply(t, g, fc)).status).toBe("confirmed");
  });
});

describe("기록: 이력·알림·분석 이벤트", () => {
  it("신청하면 application_events, 신청 결과 알림, application_submitted 이벤트가 남는다", async () => {
    const p = await newProgram(t, { selection: "first_come", capacity: 1 });
    const [a, b] = await newGraduates(t, 2);
    const ra = await apply(t, a, p);
    await apply(t, b, p);
    const ev = await t.sql<{
      from_status: string | null;
      to_status: string;
      actor_id: string;
    }>(
      `select from_status, to_status, actor_id from public.application_events where application_id = $1`,
      [ra.application_id],
    );
    expect(ev).toEqual([
      { from_status: null, to_status: "confirmed", actor_id: a },
    ]);
    const [na] = await notificationsOf(t, a, "application_result");
    expect(na.payload).toMatchObject({ status: "confirmed", program_id: p });
    const [nb] = await notificationsOf(t, b, "application_result");
    expect(nb.payload).toMatchObject({ status: "waitlisted", waitlist_no: 1 });

    const events = await t.sql<{
      props: { result: string; seconds_since_open: number; program_id: string };
    }>(
      `select props from public.events where name = 'application_submitted' and props ->> 'program_id' = $1`,
      [p],
    );
    expect(events.map((e) => e.props.result).sort()).toEqual([
      "confirmed",
      "waitlisted",
    ]);
    expect(events[0].props.seconds_since_open).toBeGreaterThan(3000);
  });
});

describe("권한과 잠금", () => {
  it("상담사·관리자는 신청할 수 없다 (졸업생만)", async () => {
    const p = await newProgram(t, { selection: "first_come" });
    const staff = await t.createAuthUser("apply-staff@example.test");
    await t.sql(`update public.users set role = 'counselor' where id = $1`, [
      staff,
    ]);
    await expect(apply(t, staff, p)).rejects.toThrow(/forbidden/);
    await expect(
      t.asAnon(`select public.apply_to_program($1)`, [p]),
    ).rejects.toThrow();
  });

  it("신청은 프로그램 행을 SELECT … FOR UPDATE로 잠그고 clock_timestamp()로 판정한다", async () => {
    const [{ src }] = await t.sql<{ src: string }>(
      `select prosrc as src from pg_proc where proname = 'apply_to_program'`,
    );
    expect(src).toMatch(
      /from public\.programs where id = p_program_id for update/,
    );
    expect(src).toMatch(/clock_timestamp\(\)/);
  });
});
