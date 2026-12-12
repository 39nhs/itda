import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  daysFromNow,
  makeApplication,
  makeGrad,
  makeProgram,
  makeStaff,
  rpc,
} from "./selection-fixtures";

/**
 * 선발 조정·발표·출석·불참 제한·이의 신청 흐름과 권한 (계획서 E12).
 *
 * 등장인물
 * - op: 프로그램 P의 운영 상담사 / asg: 졸업생들의 담당 상담사 / other: 관계없는 상담사 / admin
 * - g1~g4: P에 차례로 신청 (점수가 같아 신청 시각 순). 정원 2, 대기 1
 * - Q·R: 앞으로 마감되는 선발형 (불참 제한 until은 가장 먼저 마감되는 Q)
 */

const DENIED = /permission denied/;

let t: TestDb;
let admin: string, op: string, asg: string, other: string;
let g1: string, g2: string, g3: string, g4: string;
let P: string;
let qCloses: Date;
let a1: string, a2: string, a3: string, a4: string;

beforeAll(async () => {
  t = await createTestDb();
  admin = await makeStaff(t, "admin");
  op = await makeStaff(t, "counselor");
  asg = await makeStaff(t, "counselor");
  other = await makeStaff(t, "counselor");
  [g1, g2, g3, g4] = await Promise.all(
    [0, 1, 2, 3].map(() => makeGrad(t, { counselorId: asg })),
  );
  P = await makeProgram(t, {
    capacity: 2,
    waitlistLimit: 1,
    opens: daysFromNow(-10),
    closes: daysFromNow(-5),
    starts: daysFromNow(-1),
    ends: daysFromNow(1),
    confirmHours: 48,
    operator: op,
  });
  qCloses = daysFromNow(20);
  await makeProgram(t, { opens: daysFromNow(10), closes: qCloses });
  await makeProgram(t, { opens: daysFromNow(30), closes: daysFromNow(40) });
  // 선착순·마감 전 프로그램은 until 계산에 쓰이지 않는다
  await makeProgram(t, {
    selectionType: "first_come",
    opens: daysFromNow(1),
    closes: daysFromNow(3),
  });

  a1 = await makeApplication(t, P, g1, { appliedAt: daysFromNow(-9) });
  a2 = await makeApplication(t, P, g2, { appliedAt: daysFromNow(-8) });
  a3 = await makeApplication(t, P, g3, { appliedAt: daysFromNow(-7) });
  a4 = await makeApplication(t, P, g4, { appliedAt: daysFromNow(-6) });
});
afterAll(() => t.close());

describe("run_selection 권한", () => {
  it("졸업생·담당 상담사·다른 상담사는 forbidden, 로그인 전은 실행 권한 없음", async () => {
    for (const uid of [g1, asg, other]) {
      await expect(
        t.asUser(uid, `select public.run_selection($1)`, [P]),
      ).rejects.toThrow(/forbidden/);
    }
    await expect(
      t.asAnon(`select public.run_selection($1)`, [P]),
    ).rejects.toThrow(DENIED);
  });

  it("운영 상담사가 실행: 정원 2 선발, 대기 1, 나머지 탈락", async () => {
    const r = await rpc<{
      rows: {
        application_id: string;
        status: string;
        waitlist_no: number | null;
      }[];
    }>(t, op, `public.run_selection($1)`, [P]);
    expect(
      r.rows.map((x) => [x.application_id, x.status, x.waitlist_no]),
    ).toEqual([
      [a1, "selected", null],
      [a2, "selected", null],
      [a3, "waitlisted", 1],
      [a4, "rejected", null],
    ]);
  });
});

describe("선발 점수 열람 권한", () => {
  it("졸업생은 본인 신청의 점수 구성만 보고, 남의 점수·초안·실행 기록은 못 본다", async () => {
    const own = await t.asUser<{
      id: string;
      status: string;
      score_detail: { total: number };
    }>(g1, `select id, status, score_detail from public.applications`);
    expect(own.map((r) => r.id)).toEqual([a1]);
    expect(own[0].status).toBe("submitted");
    expect(own[0].score_detail.total).toEqual(expect.any(Number));
    expect(
      await t.asUser(
        g1,
        `select score from public.applications where id = $1`,
        [a2],
      ),
    ).toEqual([]);
    expect(await t.asUser(g1, `select * from public.selection_drafts`)).toEqual(
      [],
    );
    expect(await t.asUser(g1, `select * from public.selection_runs`)).toEqual(
      [],
    );
  });

  it("다른 상담사는 초안을 못 보고, 운영 상담사·관리자는 본다", async () => {
    expect(
      await t.asUser(other, `select * from public.selection_drafts`),
    ).toEqual([]);
    expect(
      await t.asUser(op, `select * from public.selection_drafts`),
    ).toHaveLength(4);
    expect(
      await t.asUser(admin, `select * from public.selection_drafts`),
    ).toHaveLength(4);
  });

  it("직접 쓰기는 막힌다", async () => {
    await expect(
      t.asUser(op, `update public.selection_drafts set status = 'selected'`),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(op, `update public.applications set score = 100 where id = $1`, [
        a4,
      ]),
    ).rejects.toThrow(DENIED);
  });
});

describe("adjust_selection", () => {
  it("사유가 없으면 reason_required, 잘못된 상태는 invalid_status, 다른 상담사는 forbidden", async () => {
    for (const reason of ["", "   ", null]) {
      await expect(
        t.asUser(op, `select public.adjust_selection($1, 'waitlisted', $2)`, [
          a4,
          reason,
        ]),
      ).rejects.toThrow(/reason_required/);
    }
    await expect(
      t.asUser(op, `select public.adjust_selection($1, 'confirmed', '사유')`, [
        a4,
      ]),
    ).rejects.toThrow(/invalid_status/);
    await expect(
      t.asUser(
        other,
        `select public.adjust_selection($1, 'waitlisted', '사유')`,
        [a4],
      ),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.asUser(g4, `select public.adjust_selection($1, 'selected', '사유')`, [
        a4,
      ]),
    ).rejects.toThrow(/forbidden/);
  });

  it("조정하면 초안만 바뀌고 application_events에 사유가 남는다 (졸업생에게는 안 보임)", async () => {
    const r = await rpc<{
      status: string;
      waitlist_no: number;
      changed: boolean;
    }>(t, op, `public.adjust_selection($1, 'waitlisted', $2)`, [
      a4,
      "면담 결과 반영",
    ]);
    expect(r).toMatchObject({
      status: "waitlisted",
      waitlist_no: 2,
      changed: true,
    });
    const [{ status }] = await t.sql<{ status: string }>(
      `select status from public.applications where id = $1`,
      [a4],
    );
    expect(status).toBe("submitted");

    const ev = await t.asUser<{
      from_status: string;
      to_status: string;
      reason: string;
      draft: boolean;
    }>(
      op,
      `select from_status, to_status, reason, draft from public.application_events where application_id = $1`,
      [a4],
    );
    expect(ev).toEqual([
      {
        from_status: "rejected",
        to_status: "waitlisted",
        reason: "면담 결과 반영",
        draft: true,
      },
    ]);
    expect(
      await t.asUser(
        g4,
        `select * from public.application_events where application_id = $1`,
        [a4],
      ),
    ).toEqual([]);
  });

  it("같은 조정을 다시 보내면 바뀌는 것이 없다 (멱등)", async () => {
    const r = await rpc<{ changed: boolean }>(
      t,
      op,
      `public.adjust_selection($1, 'waitlisted', $2)`,
      [a4, "면담 결과 반영"],
    );
    expect(r.changed).toBe(false);
    const ev = await t.sql(
      `select 1 from public.application_events where application_id = $1`,
      [a4],
    );
    expect(ev).toHaveLength(1);
  });

  it("다시 run_selection을 돌려도 조정한 행은 유지된다", async () => {
    await rpc(t, op, `public.run_selection($1)`, [P]);
    const [d] = await t.sql<{
      status: string;
      adjusted: boolean;
      waitlist_no: number;
    }>(
      `select status, adjusted, waitlist_no from public.selection_drafts where application_id = $1`,
      [a4],
    );
    expect(d).toEqual({ status: "waitlisted", adjusted: true, waitlist_no: 2 });
  });
});

describe("publish_results", () => {
  it("선발이 정원을 넘으면 over_capacity", async () => {
    await rpc(t, op, `public.adjust_selection($1, 'selected', $2)`, [
      a3,
      "직무 경험 우대",
    ]);
    await expect(
      t.asUser(op, `select public.publish_results($1)`, [P]),
    ).rejects.toThrow(/over_capacity/);
    await expect(
      t.asUser(other, `select public.publish_results($1)`, [P]),
    ).rejects.toThrow(/forbidden/);
    await rpc(t, op, `public.adjust_selection($1, 'waitlisted', $2)`, [
      a2,
      "순서 조정",
    ]);
  });

  it("발표: 상태·대기 순번·confirm_due_at(48시간)·이력·선발 결과 알림", async () => {
    const before = Date.now();
    const r = await rpc<{
      published_at: string;
      already_published: boolean;
      confirm_due_at: string;
      counts: Record<string, number>;
      notified: number;
    }>(t, op, `public.publish_results($1)`, [P]);
    expect(r).toMatchObject({
      already_published: false,
      counts: { selected: 2, waitlisted: 2, rejected: 0 },
      notified: 4,
    });
    const due = new Date(r.confirm_due_at).getTime();
    expect(due - new Date(r.published_at).getTime()).toBe(48 * 3600 * 1000);
    expect(due).toBeGreaterThanOrEqual(before + 48 * 3600 * 1000 - 5_000);

    const apps = await t.sql<{
      id: string;
      status: string;
      waitlist_no: number | null;
      confirm_due_at: Date | null;
      decided_at: Date | null;
    }>(
      `select id, status, waitlist_no, confirm_due_at, decided_at from public.applications where program_id = $1`,
      [P],
    );
    const by = Object.fromEntries(apps.map((a) => [a.id, a]));
    expect([
      by[a1].status,
      by[a3].status,
      by[a2].status,
      by[a4].status,
    ]).toEqual(["selected", "selected", "waitlisted", "waitlisted"]);
    expect([by[a2].waitlist_no, by[a4].waitlist_no]).toEqual([1, 2]);
    expect(new Date(by[a1].confirm_due_at!).getTime()).toBe(due);
    expect(by[a2].confirm_due_at).toBeNull();
    expect(by[a4].decided_at).not.toBeNull();

    const notes = await t.sql<{
      user_id: string;
      target_id: string;
      payload: {
        result: string;
        confirm_due_at: string | null;
        waitlist_no: number | null;
      };
    }>(
      `select user_id, target_id, payload from public.notifications where type = 'selection_result'`,
    );
    expect(notes).toHaveLength(4);
    const n1 = notes.find((n) => n.user_id === g1)!;
    expect(n1.target_id).toBe(a1);
    expect(n1.payload.result).toBe("selected");
    expect(new Date(n1.payload.confirm_due_at!).getTime()).toBe(due);
    expect(notes.find((n) => n.user_id === g4)!.payload).toMatchObject({
      result: "waitlisted",
      waitlist_no: 2,
    });

    // 졸업생 타임라인: 발표된 변경만 보인다
    const ev = await t.asUser<{
      from_status: string;
      to_status: string;
      draft: boolean;
    }>(
      g2,
      `select from_status, to_status, draft from public.application_events`,
    );
    expect(ev).toEqual([
      { from_status: "submitted", to_status: "waitlisted", draft: false },
    ]);
  });

  it("다시 발표해도 알림·이력이 늘지 않고, 발표 뒤 선발·조정은 already_published", async () => {
    const r = await rpc<{ already_published: boolean }>(
      t,
      op,
      `public.publish_results($1)`,
      [P],
    );
    expect(r.already_published).toBe(true);
    expect(
      await t.sql(
        `select 1 from public.notifications where type = 'selection_result'`,
      ),
    ).toHaveLength(4);
    await expect(
      t.asUser(op, `select public.run_selection($1)`, [P]),
    ).rejects.toThrow(/already_published/);
    await expect(
      t.asUser(op, `select public.adjust_selection($1, 'rejected', '사유')`, [
        a1,
      ]),
    ).rejects.toThrow(/already_published/);
  });

  it("초안 뒤에 신청이 취소되면 draft_stale", async () => {
    const p2 = await makeProgram(t, {
      opens: daysFromNow(-10),
      closes: daysFromNow(-5),
      operator: op,
    });
    const x = await makeApplication(t, p2, g1);
    await makeApplication(t, p2, g2);
    await rpc(t, op, `public.run_selection($1)`, [p2]);
    await t.sql(
      `update public.applications set status = 'cancelled' where id = $1`,
      [x],
    );
    await expect(
      t.asUser(op, `select public.publish_results($1)`, [p2]),
    ).rejects.toThrow(/draft_stale/);
  });
});

describe("record_attendance와 불참 제한", () => {
  let penalty: string;

  beforeAll(async () => {
    // 확정은 confirm_selection(E11) 몫이라 여기서는 직접 바꾼다
    await t.sql(
      `update public.applications set status = 'confirmed' where id in ($1, $2)`,
      [a1, a3],
    );
  });

  it("권한·상태 검사", async () => {
    await expect(
      t.asUser(other, `select public.record_attendance($1, 'completed')`, [a1]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.asUser(g1, `select public.record_attendance($1, 'completed')`, [a1]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.asUser(op, `select public.record_attendance($1, 'confirmed')`, [a1]),
    ).rejects.toThrow(/invalid_status/);
    await expect(
      t.asUser(op, `select public.record_attendance($1, 'completed')`, [a2]),
    ).rejects.toThrow(/invalid_transition/);
  });

  it("시작 전 프로그램은 not_started", async () => {
    const future = await makeProgram(t, {
      selectionType: "first_come",
      opens: daysFromNow(-10),
      closes: daysFromNow(-5),
      starts: daysFromNow(2),
      operator: op,
    });
    const x = await makeApplication(t, future, g4, { status: "confirmed" });
    await expect(
      t.asUser(op, `select public.record_attendance($1, 'no_show')`, [x]),
    ).rejects.toThrow(/not_started/);
  });

  it("수료: 상태·이력·수료 축하 알림", async () => {
    const r = await rpc<{
      status: string;
      previous_status: string;
      penalty: unknown;
    }>(t, op, `public.record_attendance($1, 'completed')`, [a1]);
    expect(r).toMatchObject({
      status: "completed",
      previous_status: "confirmed",
      penalty: null,
    });
    expect(
      await t.sql(
        `select 1 from public.notifications where type = 'program_completed' and user_id = $1`,
        [g1],
      ),
    ).toHaveLength(1);
  });

  it("불참: 다음 선발형 회차 마감일까지 제한, 불참 제한 안내 알림, 다시 보내도 하나", async () => {
    const r = await rpc<{
      status: string;
      penalty: { id: string; until: string };
    }>(t, op, `public.record_attendance($1, 'no_show')`, [a3]);
    expect(r.status).toBe("no_show");
    penalty = r.penalty.id;
    expect(new Date(r.penalty.until).getTime()).toBe(qCloses.getTime());

    const again = await rpc<{ changed: boolean; penalty: { id: string } }>(
      t,
      op,
      `public.record_attendance($1, 'no_show')`,
      [a3],
    );
    expect(again).toMatchObject({ changed: false, penalty: { id: penalty } });
    expect(
      await t.sql(`select 1 from public.penalties where graduate_id = $1`, [
        g3,
      ]),
    ).toHaveLength(1);

    const [n] = await t.sql<{
      target_id: string;
      payload: { until: string; penalty_id: string };
    }>(
      `select target_id, payload from public.notifications where type = 'no_show_penalty' and user_id = $1`,
      [g3],
    );
    expect(n.target_id).toBe(penalty);
    expect(new Date(n.payload.until).getTime()).toBe(qCloses.getTime());

    // 본인은 자기 제한을 읽는다
    expect(await t.asUser(g3, `select id from public.penalties`)).toEqual([
      { id: penalty },
    ]);
  });

  it("수료 → 불참 → 수료로 정정하면 정정으로 생긴 제한은 풀린다", async () => {
    const r = await rpc<{ penalty: { id: string } }>(
      t,
      op,
      `public.record_attendance($1, 'no_show')`,
      [a1],
    );
    const back = await rpc<{ status: string }>(
      t,
      op,
      `public.record_attendance($1, 'completed')`,
      [a1],
    );
    expect(back.status).toBe("completed");
    const [p] = await t.sql<{ lifted_at: Date | null; lift_reason: string }>(
      `select lifted_at, lift_reason from public.penalties where id = $1`,
      [r.penalty.id],
    );
    expect(p.lifted_at).not.toBeNull();
    expect(p.lift_reason).toBe("attendance_corrected");
    expect(
      await t.sql(
        `select 1 from public.notifications where type = 'program_completed' and user_id = $1`,
        [g1],
      ),
    ).toHaveLength(1);
  });

  describe("이의 신청 → 해제", () => {
    let appeal: string;

    it("사유 필수, 증빙은 본인 폴더 경로만, 남의 제한은 not_found", async () => {
      await expect(
        t.asUser(g3, `select public.submit_appeal($1, '', null)`, [penalty]),
      ).rejects.toThrow(/reason_required/);
      for (const file of [`${g1}/proof.pdf`, `${g3}/../x.pdf`, "proof.pdf"]) {
        await expect(
          t.asUser(g3, `select public.submit_appeal($1, '병원 진료', $2)`, [
            penalty,
            file,
          ]),
        ).rejects.toThrow(/invalid_file/);
      }
      await expect(
        t.asUser(g1, `select public.submit_appeal($1, '병원 진료', null)`, [
          penalty,
        ]),
      ).rejects.toThrow(/not_found/);
    });

    it("제출하면 pending, 두 번째는 appeal_exists, 담당·운영 상담사에게 알림", async () => {
      const r = await rpc<{
        appeal_id: string;
        status: string;
        file_url: string;
      }>(t, g3, `public.submit_appeal($1, $2, $3)`, [
        penalty,
        "당일 병원 진료 (진료확인서 첨부)",
        `${g3}/appeal-1.pdf`,
      ]);
      expect(r).toMatchObject({
        status: "pending",
        file_url: `${g3}/appeal-1.pdf`,
      });
      appeal = r.appeal_id;
      await expect(
        t.asUser(g3, `select public.submit_appeal($1, '다시', null)`, [
          penalty,
        ]),
      ).rejects.toThrow(/appeal_exists/);
      const notes = await t.sql<{ user_id: string }>(
        `select user_id from public.notifications where type = 'appeal_submitted' order by user_id`,
      );
      expect(notes.map((n) => n.user_id).sort()).toEqual([asg, op].sort());
    });

    it("이의 신청 열람: 본인은 테이블로, 답할 상담사(담당·운영)·관리자는 penalty_appeals()로만", async () => {
      expect(await t.asUser(g3, `select id from public.appeals`)).toEqual([
        { id: appeal },
      ]);
      expect(await t.asUser(g1, `select id from public.appeals`)).toEqual([]);
      for (const uid of [asg, op, admin]) {
        // 테이블 RLS는 E2 결정(본인만) 그대로
        expect(await t.asUser(uid, `select id from public.appeals`)).toEqual(
          [],
        );
        const rows = await t.asUser<{
          appeal_id: string;
          penalty_id: string;
          program_id: string;
          file_url: string;
        }>(
          uid,
          `select appeal_id, penalty_id, program_id, file_url from public.penalty_appeals()`,
        );
        expect(rows, uid).toEqual([
          {
            appeal_id: appeal,
            penalty_id: penalty,
            program_id: P,
            file_url: `${g3}/appeal-1.pdf`,
          },
        ]);
      }
      expect(
        await t.asUser(other, `select * from public.penalty_appeals()`),
      ).toEqual([]);
      await expect(
        t.asUser(g3, `select * from public.penalty_appeals()`),
      ).rejects.toThrow(/forbidden/);
    });

    it("answer_appeal 검사: 다른 상담사 forbidden, 결정 값·사유 필수", async () => {
      await expect(
        t.asUser(other, `select public.answer_appeal($1, 'accepted', '확인')`, [
          appeal,
        ]),
      ).rejects.toThrow(/forbidden/);
      await expect(
        t.asUser(g3, `select public.answer_appeal($1, 'accepted', '확인')`, [
          appeal,
        ]),
      ).rejects.toThrow(/forbidden/);
      await expect(
        t.asUser(asg, `select public.answer_appeal($1, 'maybe', '확인')`, [
          appeal,
        ]),
      ).rejects.toThrow(/invalid_decision/);
      await expect(
        t.asUser(asg, `select public.answer_appeal($1, 'accepted', ' ')`, [
          appeal,
        ]),
      ).rejects.toThrow(/reason_required/);
    });

    it("받아들이면 제한이 풀리고(lift_penalty) 답변 알림, 같은 답은 멱등·다른 답은 already_answered", async () => {
      const r = await rpc<{ status: string; penalty_lifted: boolean }>(
        t,
        asg,
        `public.answer_appeal($1, 'accepted', $2)`,
        [appeal, "진료확인서 확인"],
      );
      expect(r).toMatchObject({ status: "accepted", penalty_lifted: true });
      const [p] = await t.sql<{
        lifted_at: Date | null;
        lifted_by: string;
        lift_reason: string;
        until: Date;
      }>(
        `select lifted_at, lifted_by, lift_reason, until from public.penalties where id = $1`,
        [penalty],
      );
      expect(p.lifted_at).not.toBeNull();
      expect(p.lifted_by).toBe(asg);
      expect(p.lift_reason).toBe("진료확인서 확인");
      expect(new Date(p.until).getTime()).toBeLessThanOrEqual(Date.now());

      const [n] = await t.sql<{
        user_id: string;
        payload: { decision: string; reason: string };
      }>(
        `select user_id, payload from public.notifications where type = 'appeal_answered'`,
      );
      expect(n).toMatchObject({
        user_id: g3,
        payload: { decision: "accepted", reason: "진료확인서 확인" },
      });

      const again = await rpc<{ already_answered: boolean }>(
        t,
        asg,
        `public.answer_appeal($1, 'accepted', '확인')`,
        [appeal],
      );
      expect(again.already_answered).toBe(true);
      await expect(
        t.asUser(asg, `select public.answer_appeal($1, 'rejected', '번복')`, [
          appeal,
        ]),
      ).rejects.toThrow(/already_answered/);
      await expect(
        t.asUser(g3, `select public.submit_appeal($1, '다시', null)`, [
          penalty,
        ]),
      ).rejects.toThrow(/already_lifted|appeal_exists/);
    });

    it("받아들이지 않으면 제한은 그대로", async () => {
      const [{ id: pen }] = await t.sql<{ id: string }>(
        `insert into public.penalties (graduate_id, reason, until) values ($1, 'no_show', now() + interval '10 days') returning id`,
        [g2],
      );
      const { appeal_id } = await rpc<{ appeal_id: string }>(
        t,
        g2,
        `public.submit_appeal($1, '사정', null)`,
        [pen],
      );
      const r = await rpc<{ status: string; penalty_lifted: boolean }>(
        t,
        asg,
        `public.answer_appeal($1, 'rejected', '증빙 없음')`,
        [appeal_id],
      );
      expect(r).toMatchObject({ status: "rejected", penalty_lifted: false });
      const [p] = await t.sql<{ lifted_at: Date | null }>(
        `select lifted_at from public.penalties where id = $1`,
        [pen],
      );
      expect(p.lifted_at).toBeNull();
    });
  });

  it("lift_penalty: 관계없는 상담사 forbidden, 사유 필수, 다시 보내면 already_lifted, 감사 로그", async () => {
    const [{ id: pen }] = await t.sql<{ id: string }>(
      `insert into public.penalties (graduate_id, reason, until) values ($1, 'late_cancel', now() + interval '10 days') returning id`,
      [g4],
    );
    // op는 이 제한이 생긴 프로그램의 운영자가 아니다 (application_id 없음)
    await expect(
      t.asUser(op, `select public.lift_penalty($1, '사유')`, [pen]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.asUser(g4, `select public.lift_penalty($1, '사유')`, [pen]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.asUser(admin, `select public.lift_penalty($1, '')`, [pen]),
    ).rejects.toThrow(/reason_required/);
    const r = await rpc<{ already_lifted: boolean }>(
      t,
      admin,
      `public.lift_penalty($1, $2)`,
      [pen, "학과 사정 확인"],
    );
    expect(r.already_lifted).toBe(false);
    const again = await rpc<{ already_lifted: boolean }>(
      t,
      asg,
      `public.lift_penalty($1, $2)`,
      [pen, "중복"],
    );
    expect(again.already_lifted).toBe(true);
    const logs = await t.sql<{ actor_id: string; detail: { reason: string } }>(
      `select actor_id, detail from public.audit_logs where action = 'penalty_lifted' and target_id = $1`,
      [pen],
    );
    expect(logs).toEqual([
      {
        actor_id: admin,
        detail: { reason: "학과 사정 확인", graduate_id: g4 },
      },
    ]);
  });
});

describe("함수 실행 권한", () => {
  it("내부 도우미는 클라이언트가 부를 수 없다", async () => {
    await expect(
      t.asUser(op, `select public.selection_score($1, now(), '{}')`, [a1]),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(op, `select public.selection_summary($1)`, [P]),
    ).rejects.toThrow(DENIED);
  });
});
