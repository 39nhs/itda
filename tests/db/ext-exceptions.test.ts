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
 * X15 예외 처리 확장 (20261217005000_ext_exceptions.sql).
 * 기업 사정 취소, 결과 정정, 선발 결과 이의 신청, 체류 자격, 졸업 예정자 위험도 제외, 신청 자동 차단,
 * 내 정보 내려받기, 외부 요청 삭제, 위험도 기준점. 이름·학번은 모두 가짜다.
 */

const DENIED = /permission denied/;

let t: TestDb;
let admin: string, op: string, asg: string, other: string;

beforeAll(async () => {
  t = await createTestDb();
  admin = await makeStaff(t, "admin");
  op = await makeStaff(t, "counselor");
  asg = await makeStaff(t, "counselor");
  other = await makeStaff(t, "counselor");
});

afterAll(async () => {
  await t?.close();
});

/** 마감된 선발형 프로그램에 신청자를 넣고 선발·발표까지 한다. 신청 순서 = 순위 (점수가 같음) */
async function publishedProgram(opts: {
  capacity: number;
  waitlistLimit?: number | null;
  applicants: number;
  starts?: Date;
}) {
  const grads: string[] = [];
  for (let i = 0; i < opts.applicants; i++)
    grads.push(await makeGrad(t, { counselorId: asg }));
  const P = await makeProgram(t, {
    capacity: opts.capacity,
    waitlistLimit: opts.waitlistLimit ?? null,
    opens: daysFromNow(-10),
    closes: daysFromNow(-5),
    starts: opts.starts ?? daysFromNow(10),
    ends: daysFromNow(12),
    operator: op,
  });
  const apps: string[] = [];
  for (let i = 0; i < grads.length; i++)
    apps.push(
      await makeApplication(t, P, grads[i], {
        appliedAt: daysFromNow(-9 + i * 0.1),
      }),
    );
  await rpc(t, op, "public.run_selection($1)", [P]);
  await rpc(t, op, "public.publish_results($1)", [P]);
  return { P, grads, apps };
}

async function status(appId: string) {
  const [r] = await t.sql<{
    status: string;
    waitlist_no: number | null;
    confirm_due_at: string | null;
    late_cancel: boolean;
  }>(
    `select status, waitlist_no, confirm_due_at, late_cancel from public.applications where id = $1`,
    [appId],
  );
  return r;
}

async function notifTypes(uid: string) {
  const rows = await t.sql<{ type: string }>(
    `select type from public.notifications where user_id = $1 order by created_at`,
    [uid],
  );
  return rows.map((r) => r.type);
}

describe("기업 사정 취소", () => {
  it("선발·확정만 바꾸고, 제한·늦은 취소·알림·이력이 남는다", async () => {
    const { P, grads, apps } = await publishedProgram({
      capacity: 2,
      applicants: 3,
      starts: daysFromNow(1),
    });
    expect((await status(apps[0])).status).toBe("selected");

    await expect(
      rpc(t, other, "public.cancel_by_company($1, $2)", [apps[0], "기업 사정"]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      rpc(t, op, "public.cancel_by_company($1, $2)", [apps[0], " "]),
    ).rejects.toThrow(/reason_required/);
    await expect(
      rpc(t, op, "public.cancel_by_company($1, $2)", [apps[2], "기업 사정"]),
    ).rejects.toThrow(/invalid_transition/);

    const r = await rpc<{ status: string; changed: boolean }>(
      t,
      op,
      "public.cancel_by_company($1, $2)",
      [apps[0], "채용 계획 철회"],
    );
    expect(r).toMatchObject({ status: "company_cancelled", changed: true });
    const s = await status(apps[0]);
    expect(s).toMatchObject({
      status: "company_cancelled",
      late_cancel: false,
      confirm_due_at: null,
    });

    // 같은 요청을 다시 보내도 같은 결과
    const again = await rpc<{ changed: boolean }>(
      t,
      admin,
      "public.cancel_by_company($1, $2)",
      [apps[0], "채용 계획 철회"],
    );
    expect(again.changed).toBe(false);

    const pens = await t.sql(
      `select 1 from public.penalties where graduate_id = $1`,
      [grads[0]],
    );
    expect(pens).toHaveLength(0);
    const [ev] = await t.sql<{ reason: string }>(
      `select reason from public.application_events where application_id = $1 and to_status = 'company_cancelled'`,
      [apps[0]],
    );
    expect(ev.reason).toBe("채용 계획 철회");
    expect(await notifTypes(grads[0])).toContain("company_cancelled");
    // 졸업생은 이 RPC를 부를 수 없다
    await expect(
      rpc(t, grads[1], "public.cancel_by_company($1, $2)", [apps[1], "x"]),
    ).rejects.toThrow(/forbidden/);
    expect(P).toBeTruthy();
  });

  it("기업 사정 취소는 다음 선발 점수의 최근 참여 감점에 들지 않는다", async () => {
    const g = await makeGrad(t, { counselorId: asg });
    const past = await makeProgram(t, {
      opens: daysFromNow(-40),
      closes: daysFromNow(-35),
      starts: daysFromNow(-30),
      ends: daysFromNow(-20),
      operator: op,
    });
    const a = await makeApplication(t, past, g, {
      status: "company_cancelled",
    });
    const next = await makeProgram(t, {
      opens: daysFromNow(-10),
      closes: daysFromNow(-1),
      operator: op,
    });
    const b = await makeApplication(t, next, g);
    const [{ r }] = await t.sql<{
      r: { score_detail: { recent_participation: number } };
    }>(
      `select public.selection_score($1, now(), public.get_setting('selection.weights')) as r`,
      [b],
    );
    expect(r.score_detail.recent_participation).toBe(0);
    await t.sql(
      `update public.applications set status = 'completed' where id = $1`,
      [a],
    );
    const [{ r: r2 }] = await t.sql<{
      r: { score_detail: { recent_participation: number } };
    }>(
      `select public.selection_score($1, now(), public.get_setting('selection.weights')) as r`,
      [b],
    );
    expect(r2.score_detail.recent_participation).toBe(-10);
  });
});

describe("결과 정정", () => {
  it("발표 전에는 정정할 수 없다", async () => {
    const g = await makeGrad(t);
    const P = await makeProgram(t, {
      opens: daysFromNow(-10),
      closes: daysFromNow(-5),
      operator: op,
    });
    const a = await makeApplication(t, P, g);
    await rpc(t, op, "public.run_selection($1)", [P]);
    await expect(
      rpc(t, op, "public.correct_result($1, $2, $3)", [a, "rejected", "오류"]),
    ).rejects.toThrow(/not_published/);
  });

  it("선발 ↔ 탈락을 바꾸고, 정원·이력·알림·권한을 지킨다", async () => {
    // 정원 1, 대기 1: 0 선발, 1 대기, 2 탈락
    const { P, grads, apps } = await publishedProgram({
      capacity: 1,
      waitlistLimit: 1,
      applicants: 3,
    });
    expect((await status(apps[0])).status).toBe("selected");
    expect((await status(apps[1])).status).toBe("waitlisted");
    expect((await status(apps[2])).status).toBe("rejected");

    await expect(
      rpc(t, other, "public.correct_result($1, $2, $3)", [
        apps[0],
        "rejected",
        "점수 입력 오류",
      ]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      rpc(t, op, "public.correct_result($1, $2, $3)", [
        apps[0],
        "confirmed",
        "x",
      ]),
    ).rejects.toThrow(/invalid_status/);
    await expect(
      rpc(t, op, "public.correct_result($1, $2, $3)", [
        apps[2],
        "selected",
        "점수 입력 오류",
      ]),
    ).rejects.toThrow(/over_capacity/);

    const r1 = await rpc<{
      previous_status: string;
      status: string;
      changed: boolean;
    }>(t, op, "public.correct_result($1, $2, $3)", [
      apps[0],
      "rejected",
      "점수 입력 오류",
    ]);
    expect(r1).toMatchObject({
      previous_status: "selected",
      status: "rejected",
      changed: true,
    });
    const r2 = await rpc<{ status: string; confirm_due_at: string }>(
      t,
      op,
      "public.correct_result($1, $2, $3)",
      [apps[2], "selected", "점수 입력 오류"],
    );
    expect(r2.status).toBe("selected");
    const due = Date.parse(r2.confirm_due_at);
    expect(due).toBeGreaterThan(Date.now() + 47 * 3600_000);

    // 멱등
    const r3 = await rpc<{ changed: boolean; correction_id: string | null }>(
      t,
      op,
      "public.correct_result($1, $2, $3)",
      [apps[2], "selected", "점수 입력 오류"],
    );
    expect(r3).toMatchObject({ changed: false, correction_id: null });

    // 대기 → 탈락, 다시 대기로 오면 맨 뒤
    await rpc(t, admin, "public.correct_result($1, $2, $3)", [
      apps[0],
      "waitlisted",
      "대기로 정정",
    ]);
    expect((await status(apps[0])).waitlist_no).toBe(2);
    await rpc(t, admin, "public.correct_result($1, $2, $3)", [
      apps[1],
      "rejected",
      "자격 확인 오류",
    ]);
    expect((await status(apps[0])).waitlist_no).toBe(1);

    const hist = await t.sql<{ from_status: string; to_status: string }>(
      `select from_status, to_status from public.result_corrections where program_id = $1 order by created_at`,
      [P],
    );
    expect(hist).toEqual([
      { from_status: "selected", to_status: "rejected" },
      { from_status: "rejected", to_status: "selected" },
      { from_status: "rejected", to_status: "waitlisted" },
      { from_status: "waitlisted", to_status: "rejected" },
    ]);
    expect(await notifTypes(grads[2])).toContain("result_corrected");
    const [audit] = await t.sql<{ n: number }>(
      `select count(*)::int as n from public.audit_logs where action = 'result_corrected' and target_id = $1`,
      [apps[2]],
    );
    expect(audit.n).toBe(1);

    // 이력 읽기: 본인은 자기 것만, 운영 상담사는 목록 함수로
    const mine = await t.asUser(
      grads[2],
      `select to_status from public.result_corrections`,
    );
    expect(mine).toEqual([{ to_status: "selected" }]);
    const others = await t.asUser(
      other,
      `select 1 from public.result_corrections where program_id = $1`,
      [P],
    );
    expect(others).toHaveLength(0);
    const list = await t.asUser(
      op,
      `select * from public.program_result_corrections($1)`,
      [P],
    );
    expect(list).toHaveLength(4);
    await expect(
      t.asUser(other, `select * from public.program_result_corrections($1)`, [
        P,
      ]),
    ).rejects.toThrow(/forbidden/);
  });

  it("확정한 신청과 시작한 프로그램은 정정하지 않는다", async () => {
    const { apps, grads } = await publishedProgram({
      capacity: 1,
      applicants: 2,
    });
    await rpc(t, grads[0], "public.confirm_selection($1)", [apps[0]]);
    await expect(
      rpc(t, op, "public.correct_result($1, $2, $3)", [
        apps[0],
        "rejected",
        "오류",
      ]),
    ).rejects.toThrow(/invalid_transition/);

    const started = await publishedProgram({
      capacity: 1,
      applicants: 2,
      starts: daysFromNow(10),
    });
    await t.sql(
      `update public.programs set starts_at = now() - interval '1 hour' where id = $1`,
      [started.P],
    );
    await expect(
      rpc(t, op, "public.correct_result($1, $2, $3)", [
        started.apps[1],
        "selected",
        "오류",
      ]),
    ).rejects.toThrow(/program_started/);
  });
});

describe("선발 결과 이의 신청", () => {
  let P: string, grads: string[], apps: string[];
  beforeAll(async () => {
    ({ P, grads, apps } = await publishedProgram({
      capacity: 1,
      waitlistLimit: 1,
      applicants: 3,
    }));
  });

  it("탈락·대기 본인만, 한 번만, 기한 안에 낸다", async () => {
    await expect(
      rpc(t, grads[0], "public.submit_result_appeal($1, $2)", [
        apps[0],
        "선발됐지만",
      ]),
    ).rejects.toThrow(/invalid_state/);
    await expect(
      rpc(t, grads[0], "public.submit_result_appeal($1, $2)", [
        apps[2],
        "남의 신청",
      ]),
    ).rejects.toThrow(/not_found/);
    await expect(
      rpc(t, grads[2], "public.submit_result_appeal($1, $2)", [apps[2], "  "]),
    ).rejects.toThrow(/reason_required/);

    const r = await rpc<{ appeal_id: string; due_at: string; status: string }>(
      t,
      grads[2],
      "public.submit_result_appeal($1, $2)",
      [apps[2], "직무 일치 점수가 빠졌어요"],
    );
    expect(r.status).toBe("pending");
    const days = (Date.parse(r.due_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
    await expect(
      rpc(t, grads[2], "public.submit_result_appeal($1, $2)", [
        apps[2],
        "다시",
      ]),
    ).rejects.toThrow(/appeal_exists/);
    // 운영 상담사와 담당 상담사에게 알림
    expect(await notifTypes(op)).toContain("result_appeal_submitted");
    expect(await notifTypes(asg)).toContain("result_appeal_submitted");
    // 본인은 자기 이의 신청을 읽는다
    const mine = await t.asUser(
      grads[2],
      `select due_at from public.appeals where application_id = $1`,
      [apps[2]],
    );
    expect(mine).toHaveLength(1);
  });

  it("발표 후 기간이 지나면 받지 않는다", async () => {
    await t.sql(
      `update public.selection_runs set published_at = now() - interval '8 days' where program_id = $1`,
      [P],
    );
    await expect(
      rpc(t, grads[1], "public.submit_result_appeal($1, $2)", [
        apps[1],
        "대기 순번",
      ]),
    ).rejects.toThrow(/appeal_closed/);
    await t.sql(
      `update public.selection_runs set published_at = now() where program_id = $1`,
      [P],
    );
  });

  it("운영 상담사·관리자가 답한다 (담당 상담사는 답하지 못함), 기한 지남 표시", async () => {
    const list = await t.asUser<{ appeal_id: string; overdue: boolean }>(
      op,
      `select appeal_id, overdue from public.result_appeals($1)`,
      [P],
    );
    expect(list).toHaveLength(1);
    expect(list[0].overdue).toBe(false);
    const none = await t.asUser(
      asg,
      `select * from public.result_appeals(null)`,
    );
    expect(none).toHaveLength(0);
    await expect(
      t.asUser(grads[2], `select * from public.result_appeals(null)`),
    ).rejects.toThrow(/forbidden/);

    await t.sql(
      `update public.appeals set due_at = now() - interval '1 hour' where id = $1`,
      [list[0].appeal_id],
    );
    const [late] = await t.asUser<{ overdue: boolean }>(
      admin,
      `select overdue from public.result_appeals($1)`,
      [P],
    );
    expect(late.overdue).toBe(true);

    await expect(
      rpc(t, asg, "public.answer_appeal($1, $2, $3)", [
        list[0].appeal_id,
        "accepted",
        "확인",
      ]),
    ).rejects.toThrow(/forbidden/);
    const ans = await rpc<{
      status: string;
      penalty_lifted: boolean;
      application_id: string;
    }>(t, op, "public.answer_appeal($1, $2, $3)", [
      list[0].appeal_id,
      "accepted",
      "직무 점수 누락 확인",
    ]);
    expect(ans).toMatchObject({
      status: "accepted",
      penalty_lifted: false,
      application_id: apps[2],
    });
    expect(await notifTypes(grads[2])).toContain("result_appeal_answered");
    // 받아들여도 결과는 그대로. 정정은 따로 하고 이의 신청과 묶는다
    expect((await status(apps[2])).status).toBe("rejected");
    await rpc(t, op, "public.correct_result($1, $2, $3)", [
      apps[0],
      "rejected",
      "이의 신청 반영",
    ]);
    const c = await rpc<{ status: string }>(
      t,
      op,
      "public.correct_result($1, $2, $3, $4)",
      [apps[2], "selected", "이의 신청 반영", list[0].appeal_id],
    );
    expect(c.status).toBe("selected");
    const [row] = await t.sql<{ appeal_id: string }>(
      `select appeal_id from public.result_corrections where application_id = $1`,
      [apps[2]],
    );
    expect(row.appeal_id).toBe(list[0].appeal_id);
    // 다른 신청의 이의 신청 id는 받지 않는다
    await expect(
      rpc(t, op, "public.correct_result($1, $2, $3, $4)", [
        apps[1],
        "rejected",
        "x",
        list[0].appeal_id,
      ]),
    ).rejects.toThrow(/invalid_input/);
  });

  it("불참 제한 이의 신청은 이전처럼 답한다", async () => {
    const g = await makeGrad(t, { counselorId: asg });
    const [{ id: pen }] = await t.sql<{ id: string }>(
      `insert into public.penalties (graduate_id, reason, until) values ($1, 'no_show', now() + interval '30 days') returning id`,
      [g],
    );
    const ap = await rpc<{ appeal_id: string }>(
      t,
      g,
      "public.submit_appeal($1, $2)",
      [pen, "병원 진료"],
    );
    const r = await rpc<{ penalty_lifted: boolean }>(
      t,
      asg,
      "public.answer_appeal($1, $2, $3)",
      [ap.appeal_id, "accepted", "증빙 확인"],
    );
    expect(r.penalty_lifted).toBe(true);
    expect(await notifTypes(g)).toContain("appeal_answered");
  });
});

describe("체류 자격 (외국인 유학생)", () => {
  let citizen: string, d2: string, d10: string, FC: string;
  beforeAll(async () => {
    citizen = await makeGrad(t, { counselorId: asg });
    d2 = await makeGrad(t, { counselorId: asg });
    d10 = await makeGrad(t, { counselorId: asg });
    await t.sql(
      `update public.graduates set residence_status = 'd2' where user_id = $1`,
      [d2],
    );
    await t.sql(
      `update public.graduates set residence_status = 'd10' where user_id = $1`,
      [d10],
    );
    FC = await makeProgram(t, {
      selectionType: "first_come",
      capacity: 10,
      opens: daysFromNow(-1),
      closes: daysFromNow(5),
      eligibility: { residence_statuses: ["citizen", "d10"] },
    });
  });

  it("신청·관심 담기에서 체류 자격이 맞지 않으면 not_eligible(residence)", async () => {
    await expect(
      rpc(t, d2, "public.apply_to_program($1)", [FC]),
    ).rejects.toThrow(/not_eligible/);
    try {
      await rpc(t, d2, "public.apply_to_program($1)", [FC]);
    } catch (e) {
      expect((e as { detail?: string }).detail).toBe("residence");
    }
    await expect(
      rpc(t, d2, "public.toggle_wishlist($1)", [FC]),
    ).rejects.toThrow(/not_eligible/);
    // 기록이 없으면 내국인
    const a = await rpc<{ status: string }>(
      t,
      citizen,
      "public.apply_to_program($1)",
      [FC],
    );
    expect(a.status).toBe("confirmed");
    const b = await rpc<{ status: string }>(
      t,
      d10,
      "public.apply_to_program($1)",
      [FC],
    );
    expect(b.status).toBe("confirmed");
  });

  it("선발 점수: 체류 자격 미달이면 자격 점수 0과 이유 문구", async () => {
    const S = await makeProgram(t, {
      opens: daysFromNow(-10),
      closes: daysFromNow(-1),
      operator: op,
      eligibility: { residence_statuses: ["d10", "f2"] },
    });
    const a = await makeApplication(t, S, d2);
    const b = await makeApplication(t, S, d10);
    await rpc(t, op, "public.run_selection($1)", [S]);
    const rows = await t.sql<{
      id: string;
      score: string;
      score_detail: {
        eligibility: number;
        total: number;
        basis: { eligible: boolean; eligibility_messages: string[] };
      };
    }>(
      `select id, score, score_detail from public.applications where program_id = $1`,
      [S],
    );
    const ra = rows.find((r) => r.id === a)!;
    const rb = rows.find((r) => r.id === b)!;
    expect(ra.score_detail.eligibility).toBe(0);
    expect(ra.score_detail.basis.eligible).toBe(false);
    expect(ra.score_detail.basis.eligibility_messages).toEqual([
      "D-10(구직)·F-2(거주) 체류 자격만 가능",
    ]);
    expect(Number(ra.score)).toBe(ra.score_detail.total);
    expect(rb.score_detail.eligibility).toBe(20);
    expect(Number(rb.score) - Number(ra.score)).toBe(20);
    const drafts = await t.sql<{
      application_id: string;
      eligible: boolean;
      status: string;
    }>(
      `select application_id, eligible, status from public.selection_drafts where program_id = $1`,
      [S],
    );
    expect(drafts.find((d) => d.application_id === a)).toMatchObject({
      eligible: false,
      status: "rejected",
    });
  });

  it("추천: 체류 자격이 맞지 않는 프로그램은 not_eligible로 뺀다", async () => {
    const rows = await t.sql<{
      item_id: string;
      exclusions: string[];
      score: number | null;
    }>(
      `select item_id, exclusions, score from public.compute_recommendations($1, now()) where item_id = $2`,
      [d2, FC],
    );
    expect(rows[0].exclusions[0]).toBe("not_eligible");
    expect(rows[0].score).toBeNull();
    const ok = await t.sql<{ exclusions: string[] }>(
      `select exclusions from public.compute_recommendations($1, now()) where item_id = $2`,
      [d10, FC],
    );
    expect(ok[0].exclusions).not.toContain("not_eligible");
  });

  it("체류 자격 기록은 담당 상담사·관리자만", async () => {
    const [{ student_no }] = await t.sql<{ student_no: string }>(
      `select student_no from public.graduates where user_id = $1`,
      [d2],
    );
    const found = await rpc<{ residence_status: string; can_delete: boolean }>(
      t,
      asg,
      "public.exception_graduate_lookup($1)",
      [student_no],
    );
    expect(found).toMatchObject({ residence_status: "d2", can_delete: false });
    expect(
      await rpc(t, other, "public.exception_graduate_lookup($1)", [student_no]),
    ).toBeNull();
    await expect(
      rpc(t, other, "public.set_residence_status($1, $2)", [d2, "f2"]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      rpc(t, d2, "public.set_residence_status($1, $2)", [d2, "citizen"]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      rpc(t, asg, "public.set_residence_status($1, $2)", [d2, "x1"]),
    ).rejects.toThrow(/invalid_input/);
    const r = await rpc<{ changed: boolean }>(
      t,
      asg,
      "public.set_residence_status($1, $2)",
      [d2, "f2"],
    );
    expect(r.changed).toBe(true);
    // 졸업생은 이 컬럼을 직접 바꿀 수 없다
    await expect(
      t.asUser(
        d2,
        `update public.graduates set residence_status = 'citizen' where user_id = $1`,
        [d2],
      ),
    ).rejects.toThrow(DENIED);
    await rpc(t, admin, "public.set_residence_status($1, $2)", [d2, "d2"]);
  });
});

describe("졸업 예정자 위험도 제외", () => {
  it("졸업일 전에는 risk_scores에서 빠지고, 졸업일부터 계산한다", async () => {
    const future = new Date(Date.now() + 60 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const g = await makeGrad(t, { grad: future, counselorId: asg });
    await t.sql(
      `insert into public.risk_scores (graduate_id, score, level) values ($1, 5, 'caution')`,
      [g],
    );
    const [{ r }] = await t.sql<{
      r: { excluded: boolean; exclusion: string; previous_level: string };
    }>(`select public.recompute_risk_at($1, now()) as r`, [g]);
    expect(r).toMatchObject({
      excluded: true,
      exclusion: "pre_graduation",
      previous_level: "caution",
    });
    expect(
      await t.sql(`select 1 from public.risk_scores where graduate_id = $1`, [
        g,
      ]),
    ).toHaveLength(0);

    const [{ r: later }] = await t.sql<{ r: { level: string } }>(
      `select public.recompute_risk_at($1, now() + interval '61 days') as r`,
      [g],
    );
    expect(later.level).toBeTruthy();
    expect(
      await t.sql(`select 1 from public.risk_scores where graduate_id = $1`, [
        g,
      ]),
    ).toHaveLength(1);
  });

  it("졸업일 전이라도 위기 신호는 긴급으로 올린다", async () => {
    const future = new Date(Date.now() + 60 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const g = await makeGrad(t, { grad: future, counselorId: asg });
    const [{ id: ck }] = await t.sql<{ id: string }>(
      `insert into public.checkins (graduate_id, status, mood) values ($1, 'job_seeking', 1) returning id`,
      [g],
    );
    const [{ id: task }] = await t.sql<{ id: string }>(
      `insert into public.counselor_tasks (counselor_id, graduate_id, kind) values ($1, $2, 'crisis_contact') returning id`,
      [asg, g],
    );
    await t.sql(
      `insert into public.crisis_signals (graduate_id, checkin_id, sources, task_id, after_hours) values ($1, $2, '{mood}', $3, false)`,
      [g, ck, task],
    );
    const [{ r }] = await t.sql<{
      r: { level: string; score: number; reasons: { code: string }[] };
    }>(`select public.recompute_risk_at($1, now()) as r`, [g]);
    expect(r.level).toBe("urgent");
    expect(r.score).toBe(0);
    expect(r.reasons.map((x) => x.code)).toEqual(["crisis_signal"]);
  });
});

describe("신청 남용 자동 차단", () => {
  it("짧은 시간에 반복 위반이 쌓이면 신청을 막고, 관리자가 풀 수 있다", async () => {
    const g = await makeGrad(t);
    const P = await makeProgram(t, {
      selectionType: "first_come",
      opens: daysFromNow(-1),
      closes: daysFromNow(5),
    });
    // 신청과 관계없는 action, 오래된 기록은 세지 않는다
    await t.sql(
      `insert into public.security_events (user_id, kind, action, created_at) values
         ($1, 'rate_limited', 'checkin', now()),
         ($1, 'rate_limited', 'apply', now() - interval '1 hour'),
         ($1, 'rate_limited', 'apply', now() - interval '1 minute'),
         ($1, 'open_burst', 'apply', now())`,
      [g],
    );
    expect(
      await t.sql(
        `select 1 from public.application_blocks where user_id = $1`,
        [g],
      ),
    ).toHaveLength(0);
    await t.sql(
      `insert into public.security_events (user_id, kind, action) values ($1, 'rate_limited', 'wishlist')`,
      [g],
    );
    const blocks = await t.sql<{ id: string; event_count: number }>(
      `select id, event_count from public.application_blocks where user_id = $1`,
      [g],
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0].event_count).toBe(3);
    const ev = await t.sql(
      `select 1 from public.security_events where user_id = $1 and kind = 'apply_blocked'`,
      [g],
    );
    expect(ev).toHaveLength(1);
    // 이미 막혀 있으면 새로 만들지 않는다
    await t.sql(
      `insert into public.security_events (user_id, kind, action) values ($1, 'rate_limited', 'apply')`,
      [g],
    );
    expect(
      await t.sql(
        `select 1 from public.application_blocks where user_id = $1`,
        [g],
      ),
    ).toHaveLength(1);

    await expect(rpc(t, g, "public.apply_to_program($1)", [P])).rejects.toThrow(
      /apply_blocked/,
    );
    const mine = await t.asUser(
      g,
      `select blocked_until from public.application_blocks`,
    );
    expect(mine).toHaveLength(1);

    const list = await t.asUser<{ block_id: string; active: boolean }>(
      admin,
      `select * from public.list_application_blocks(true)`,
    );
    expect(list.some((b) => b.block_id === blocks[0].id && b.active)).toBe(
      true,
    );
    await expect(
      t.asUser(op, `select * from public.list_application_blocks(true)`),
    ).rejects.toThrow(/forbidden/);
    await expect(
      rpc(t, op, "public.lift_application_block($1, $2)", [
        blocks[0].id,
        "오탐",
      ]),
    ).rejects.toThrow(/forbidden/);
    const lifted = await rpc<{ already_lifted: boolean }>(
      t,
      admin,
      "public.lift_application_block($1, $2)",
      [blocks[0].id, "오탐 확인"],
    );
    expect(lifted.already_lifted).toBe(false);
    const a = await rpc<{ status: string }>(
      t,
      g,
      "public.apply_to_program($1)",
      [P],
    );
    expect(a.status).toBe("confirmed");
  });

  it("check_rate_limit 초과가 쌓여도 같은 흐름으로 막힌다", async () => {
    const g = await makeGrad(t);
    await t.sql(
      `update public.settings set value = '{"default": {"limit": 30, "window_seconds": 60}, "apply": {"limit": 1, "window_seconds": 3600}}'::jsonb
        where key = 'security.rate_limits'`,
    );
    for (let i = 0; i < 2; i++)
      await rpc(t, g, "public.check_rate_limit($1, $2)", ["apply", null]);
    // 창마다 한 번만 기록되므로, 다른 창(시각)으로 두 번 더 넘긴다
    for (const h of [1, 2])
      await t.sql(
        `select public.rate_limit_hit($1, 'apply', null, now() + make_interval(hours => $2)),
                public.rate_limit_hit($1, 'apply', null, now() + make_interval(hours => $2))`,
        [g, h],
      );
    const events = await t.sql(
      `select 1 from public.security_events where user_id = $1 and kind = 'rate_limited'`,
      [g],
    );
    expect(events.length).toBe(3);
    // 기록 시각(created_at)은 모두 지금이라 창 안에 든다
    expect(
      await t.sql(
        `select 1 from public.application_blocks where user_id = $1`,
        [g],
      ),
    ).toHaveLength(1);
  });
});

describe("내 정보 내려받기", () => {
  it("본인의 프로필·체크인·신청 기록, 감사 로그", async () => {
    const g = await makeGrad(t);
    await t.sql(
      `insert into public.checkins (graduate_id, status, mood, memo) values ($1, 'job_seeking', 4, '메모')`,
      [g],
    );
    const P = await makeProgram(t, {
      selectionType: "first_come",
      opens: daysFromNow(-1),
      closes: daysFromNow(5),
    });
    await rpc(t, g, "public.apply_to_program($1)", [P]);
    const r = await rpc<{
      profile: { student_no: string; dept: string };
      checkins: { memo: string }[];
      applications: { status: string; events: { to_status: string }[] }[];
    }>(t, g, "public.export_my_data()");
    expect(r.profile.dept).toBe("경영학과");
    expect(r.checkins).toHaveLength(1);
    expect(r.checkins[0].memo).toBe("메모");
    expect(r.applications).toHaveLength(1);
    expect(r.applications[0].events[0].to_status).toBe("confirmed");
    const logs = await t.sql(
      `select 1 from public.audit_logs where action = 'self_export' and actor_id = $1`,
      [g],
    );
    expect(logs).toHaveLength(1);
    await expect(rpc(t, op, "public.export_my_data()")).rejects.toThrow(
      /not_registered/,
    );
    await expect(t.asAnon(`select public.export_my_data()`)).rejects.toThrow(
      DENIED,
    );
  });
});

describe("외부 요청에 의한 삭제", () => {
  it("관리자만, 사유와 처리자를 감사 로그에 남기고 개인 식별 정보를 지운다", async () => {
    const g = await makeGrad(t, { counselorId: asg });
    const P = await makeProgram(t, {
      selectionType: "first_come",
      opens: daysFromNow(-1),
      closes: daysFromNow(5),
    });
    await rpc(t, g, "public.apply_to_program($1)", [P]);

    await expect(
      rpc(t, asg, "public.admin_delete_graduate($1, $2, $3)", [
        g,
        "deceased",
        "유족 요청",
      ]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      rpc(t, admin, "public.admin_delete_graduate($1, $2, $3)", [
        g,
        "unknown",
        "유족 요청",
      ]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      rpc(t, admin, "public.admin_delete_graduate($1, $2, $3)", [
        g,
        "deceased",
        " ",
      ]),
    ).rejects.toThrow(/invalid_input/);

    const r = await rpc<{
      already_deleted: boolean;
      cancelled_applications: number;
    }>(t, admin, "public.admin_delete_graduate($1, $2, $3)", [
      g,
      "deceased",
      "유족 요청 (공문 확인)",
    ]);
    expect(r).toMatchObject({
      already_deleted: false,
      cancelled_applications: 1,
    });
    const [gr] = await t.sql<{ student_no: string; status: string }>(
      `select student_no, status from public.graduates where user_id = $1`,
      [g],
    );
    expect(gr.student_no.startsWith("purged:")).toBe(true);
    expect(gr.status).toBe("closed");
    const [u] = await t.sql<{ name: string | null; is_active: boolean }>(
      `select name, is_active from public.users where id = $1`,
      [g],
    );
    expect(u).toEqual({ name: null, is_active: false });
    const [log] = await t.sql<{
      actor_id: string;
      detail: { reason_code: string; reason: string };
    }>(
      `select actor_id, detail from public.audit_logs where action = 'graduate_deleted_external' and target_id = $1`,
      [g],
    );
    expect(log.actor_id).toBe(admin);
    expect(log.detail).toMatchObject({
      reason_code: "deceased",
      reason: "유족 요청 (공문 확인)",
    });

    const again = await rpc<{ already_deleted: boolean }>(
      t,
      admin,
      "public.admin_delete_graduate($1, $2, $3)",
      [g, "deceased", "유족 요청"],
    );
    expect(again.already_deleted).toBe(true);
    // 파기된 졸업생은 찾지 않는다
    expect(
      await rpc(t, admin, "public.exception_graduate_lookup($1)", [
        gr.student_no,
      ]),
    ).toBeNull();
  });
});

describe("위험도 기준점 조정", () => {
  it("미리 보기와 적용, 관리자만", async () => {
    const ids: string[] = [];
    for (const score of [2, 4, 6, 7]) {
      const g = await makeGrad(t);
      ids.push(g);
      await t.sql(
        `insert into public.risk_scores (graduate_id, score, level) values ($1, $2,
           case when $2 >= 6 then 'urgent' when $2 >= 3 then 'caution' else 'watch' end)`,
        [g, score],
      );
    }
    await expect(
      t.asUser(op, `select public.risk_threshold_preview(3, 7)`),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.asUser(admin, `select public.risk_threshold_preview(5, 5)`),
    ).rejects.toThrow(/invalid_input/);
    const [{ p }] = await t.asUser<{
      p: { counts_new: { urgent: number }; counts_now: { urgent: number } };
    }>(admin, `select public.risk_threshold_preview(3, 7) as p`);
    expect(p.counts_new.urgent).toBe(p.counts_now.urgent - 1);

    const r = await rpc<{ changed: boolean; recomputed: number }>(
      t,
      admin,
      "public.apply_risk_thresholds($1, $2)",
      [3, 7],
    );
    expect(r.changed).toBe(true);
    expect(r.recomputed).toBeGreaterThanOrEqual(1);
    const [s] = await t.sql<{ value: { caution: number; urgent: number } }>(
      `select value from public.settings where key = 'risk.thresholds'`,
    );
    expect(s.value).toEqual({ caution: 3, urgent: 7 });
    const audit = await t.sql(
      `select 1 from public.audit_logs where target_id = 'risk.thresholds'`,
    );
    expect(audit.length).toBeGreaterThanOrEqual(1);
    await expect(
      rpc(t, op, "public.apply_risk_thresholds($1, $2)", [3, 7]),
    ).rejects.toThrow(/forbidden/);
  });
});

describe("권한: 새 함수는 anon에게 열지 않는다", () => {
  it.each([
    "public.cancel_by_company(gen_random_uuid(), 'x')",
    "public.correct_result(gen_random_uuid(), 'selected', 'x')",
    "public.submit_result_appeal(gen_random_uuid(), 'x')",
    "public.result_appeals(null, null)",
    "public.export_my_data()",
    "public.admin_delete_graduate(gen_random_uuid(), 'other', 'x')",
    "public.risk_threshold_preview(3, 6)",
    "public.apply_risk_thresholds(3, 6)",
    "public.list_application_blocks(true)",
    "public.lift_application_block(gen_random_uuid(), 'x')",
    "public.exception_graduate_lookup('x')",
    "public.set_residence_status(gen_random_uuid(), null)",
    "public.check_eligibility_full('a', 'bachelor', null, null, '{}'::jsonb, now())",
    "public.selection_score_base(gen_random_uuid(), now(), '{}'::jsonb)",
  ])("anon: %s", async (call) => {
    await expect(t.asAnon(`select ${call}`)).rejects.toThrow(DENIED);
  });

  it("내부 도우미는 로그인 사용자에게도 열지 않는다", async () => {
    await expect(
      t.asUser(
        op,
        `select public.check_eligibility_full('a', 'bachelor', null, null, '{}'::jsonb, now())`,
      ),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(op, `select public.compute_risk(gen_random_uuid(), now())`),
    ).rejects.toThrow(DENIED);
    await expect(
      t.asUser(op, `select * from public.application_blocks`),
    ).resolves.toEqual([]);
  });
});
