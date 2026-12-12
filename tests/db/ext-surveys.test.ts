import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { createGraduate, createStaff } from "./fixtures";
import { call, notificationsOf } from "./staff-fixtures";

/** X4 프로그램 만족도와 효과 평가: 설문 예약·제출, 체크인에 붙인 문항, 회차 리포트, 공개 후기. 데이터는 모두 가상이다. */

let t: TestDb;
let admin: string;
let counselor: string;
let seq = 0;

async function grad() {
  seq += 1;
  return createGraduate(t, {
    email: `sv-${seq}@example.test`,
    name: `가상 설문${seq}`,
    studentNo: `SV${String(seq).padStart(6, "0")}`,
    dept: "가상학과",
    counselorId: counselor,
  });
}

/** 끝난 지 endedDaysAgo일 된 프로그램 (같은 묶음이면 seriesId) */
async function program(
  endedDaysAgo: number,
  seriesId: string | null = null,
  title = "가상 교육",
) {
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at, starts_at, ends_at, series_id)
     values ('training', $3, 'first_come', 10,
             now() - make_interval(days => $1 + 30), now() - make_interval(days => $1 + 20),
             now() - make_interval(days => $1 + 7), now() - make_interval(days => $1), $2)
     returning id`,
    [endedDaysAgo, seriesId, title],
  );
  return id;
}

async function confirmed(programId: string, graduateId: string) {
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'confirmed') returning id`,
    [programId, graduateId],
  );
  return id;
}

async function complete(appId: string) {
  await t.sql(
    `update public.applications set status = 'completed' where id = $1`,
    [appId],
  );
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "sv-admin@example.test", "admin", "관리자");
  counselor = await createStaff(
    t,
    "sv-c1@example.test",
    "counselor",
    "상담사 하나",
  );
});
afterAll(() => t.close());

describe("수료 → 설문 알림 자동 예약", () => {
  it("수료로 바뀌면 설문 행과 program_survey 알림이 한 번 생기고, 불참으로 정정하면 건너뛴다", async () => {
    const g = await grad();
    const p = await program(1);
    const app = await confirmed(p, g);
    await complete(app);
    const [s] = await t.sql<{ opens_at: Date; closes_at: Date }>(
      `select opens_at, closes_at from public.program_surveys where application_id = $1`,
      [app],
    );
    expect(s.closes_at.getTime() - s.opens_at.getTime()).toBe(
      30 * 86400 * 1000,
    );
    let [n] = await notificationsOf(t, g, "program_survey");
    expect(n).toMatchObject({ target_id: app, status: "pending" });
    expect(n.payload.program_title).toBe("가상 교육");

    await t.sql(
      `update public.applications set status = 'no_show' where id = $1`,
      [app],
    );
    [n] = await notificationsOf(t, g, "program_survey");
    expect(n.status).toBe("skipped");
    await complete(app);
    const all = await notificationsOf(t, g, "program_survey");
    expect(all).toHaveLength(1);
    expect(all[0].status).toBe("pending");
  });

  it("끝나기 전에 수료를 기록하면 설문은 종료 시각부터 열린다", async () => {
    const g = await grad();
    const [{ id: p }] = await t.sql<{ id: string }>(
      `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at, starts_at, ends_at)
       values ('camp', '가상 캠프', 'first_come', 10, now() - interval '20 days', now() - interval '10 days',
               now() - interval '1 day', now() + interval '1 day') returning id`,
    );
    const app = await confirmed(p, g);
    await complete(app);
    const [n] = await notificationsOf(t, g, "program_survey");
    expect(n.scheduled_at.getTime()).toBeGreaterThan(
      Date.now() + 23 * 3600 * 1000,
    );
    const form = await call(t, g, "my_program_survey($1)", [app]);
    expect(form.open).toBe(false);
    await expect(
      call(t, g, "submit_program_survey($1, $2, $3, $4, $5)", [
        app,
        5,
        [],
        null,
        false,
      ]),
    ).rejects.toThrow(/survey_closed/);
  });
});

describe("설문 제출 (3문항)", () => {
  it("본인 수료 신청만, 값 검사, 다시 보내면 덮어쓴다. 의견이 없으면 공개 동의는 false", async () => {
    const g = await grad();
    const other = await grad();
    const p = await program(2);
    const app = await confirmed(p, g);
    await complete(app);

    await expect(
      call(t, other, "submit_program_survey($1, $2, $3, $4, $5)", [
        app,
        4,
        [],
        null,
        false,
      ]),
    ).rejects.toThrow(/not_found/);
    await expect(
      call(t, admin, "submit_program_survey($1, $2, $3, $4, $5)", [
        app,
        4,
        [],
        null,
        false,
      ]),
    ).rejects.toThrow(/forbidden/);
    for (const [score, choices, comment] of [
      [0, [], null],
      [6, [], null],
      [4, ["nope"], null],
      [4, ["documents", "documents"], null],
      [4, [], "가".repeat(101)],
    ] as const) {
      await expect(
        call(t, g, "submit_program_survey($1, $2, $3, $4, $5)", [
          app,
          score,
          choices,
          comment,
          true,
        ]),
      ).rejects.toThrow(/invalid_input/);
    }

    const r1 = await call(t, g, "submit_program_survey($1, $2, $3, $4, $5)", [
      app,
      4,
      ["interview", "documents"],
      null,
      true,
    ]);
    expect(r1).toMatchObject({ score: 4, public_consent: false });
    const r2 = await call(t, g, "submit_program_survey($1, $2, $3, $4, $5)", [
      app,
      5,
      ["documents"],
      "면접 연습이 도움이 됐어요",
      true,
    ]);
    expect(r2).toMatchObject({
      score: 5,
      public_consent: true,
      submitted_at: r1.submitted_at,
    });
    const form = await call(t, g, "my_program_survey($1)", [app]);
    expect(form).toMatchObject({
      open: true,
      score: 5,
      choices: ["documents"],
      public_consent: true,
    });
  });

  it("수료하지 않은 신청은 설문이 없다 (not_found)", async () => {
    const g = await grad();
    const p = await program(2);
    const app = await confirmed(p, g);
    await expect(call(t, g, "my_program_survey($1)", [app])).rejects.toThrow(
      /not_found/,
    );
  });

  it("졸업생은 자기 설문 행만 읽는다", async () => {
    const g = await grad();
    const other = await grad();
    const p = await program(2);
    const app = await confirmed(p, g);
    await complete(app);
    expect(
      await t.asUser(
        g,
        `select 1 from public.program_surveys where application_id = $1`,
        [app],
      ),
    ).toHaveLength(1);
    expect(
      await t.asUser(
        other,
        `select 1 from public.program_surveys where application_id = $1`,
        [app],
      ),
    ).toHaveLength(0);
    expect(
      await t.asUser(
        counselor,
        `select 1 from public.program_surveys where application_id = $1`,
        [app],
      ),
    ).toHaveLength(0);
    await expect(
      t.asAnon(`select public.program_public_reviews($1)`, [p]),
    ).rejects.toThrow();
  });
});

describe("종료 3개월 뒤 체크인에 붙인 문항", () => {
  it("3개월이 지난 수료 프로그램 1개를 묻고, 방금 낸 체크인에 답을 붙인다", async () => {
    const g = await grad();
    const old = await program(100, null, "가상 오래된 교육");
    const recent = await program(10);
    const a1 = await confirmed(old, g);
    await complete(a1);
    const a2 = await confirmed(recent, g);
    await complete(a2);

    const qs = await t.asUser<{
      q: { kind: string; target_id: string; program_title: string }[];
    }>(g, `select public.checkin_extra_questions() as q`);
    expect(qs[0].q).toEqual([
      expect.objectContaining({
        kind: "program_outcome",
        target_id: a1,
        program_title: "가상 오래된 교육",
      }),
    ]);

    await expect(
      call(t, g, "answer_checkin_extra($1, $2, $3)", [
        "program_outcome",
        a1,
        { employed: true },
      ]),
    ).rejects.toThrow(/invalid_state/);
    const [{ id: checkin }] = await t.sql<{ id: string }>(
      `insert into public.checkins (graduate_id, status, mood) values ($1, 'job_seeking', 3) returning id`,
      [g],
    );
    await expect(
      call(t, g, "answer_checkin_extra($1, $2, $3)", [
        "program_outcome",
        a1,
        { salary: 1 },
      ]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, g, "answer_checkin_extra($1, $2, $3)", ["other_kind", a1, {}]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, g, "answer_checkin_extra($1, $2, $3)", [
        "program_outcome",
        a2,
        { employed: true },
      ]),
    ).rejects.toThrow(/invalid_state/);

    const r = await call(t, g, "answer_checkin_extra($1, $2, $3)", [
      "program_outcome",
      a1,
      { documents: true, interview: true, employed: false },
    ]);
    expect(r).toMatchObject({ skipped: false, checkin_id: checkin });
    const again = await call(t, g, "answer_checkin_extra($1, $2, $3)", [
      "program_outcome",
      a1,
      { employed: true },
    ]);
    expect(again.answered_at).toBe(r.answered_at);
    const [row] = await t.sql<{ outcome: Record<string, boolean> }>(
      `select outcome from public.program_surveys where application_id = $1`,
      [a1],
    );
    expect(row.outcome).toEqual({
      documents: true,
      interview: true,
      employed: false,
    });
    const after = await t.asUser<{ q: unknown[] }>(
      g,
      `select public.checkin_extra_questions() as q`,
    );
    expect(after[0].q).toEqual([]);
  });

  it("건너뛰면 다시 묻지 않는다", async () => {
    const g = await grad();
    const old = await program(95);
    const a = await confirmed(old, g);
    await complete(a);
    await t.sql(
      `insert into public.checkins (graduate_id, status, mood) values ($1, 'job_seeking', 3)`,
      [g],
    );
    const r = await call(t, g, "answer_checkin_extra($1, $2, $3)", [
      "program_outcome",
      a,
      { skip: true },
    ]);
    expect(r.skipped).toBe(true);
    const after = await t.asUser<{ q: unknown[] }>(
      g,
      `select public.checkin_extra_questions() as q`,
    );
    expect(after[0].q).toEqual([]);
  });

  it("submit_checkin은 그대로다: 붙인 문항 키를 체크인 답에 넣으면 거절한다", async () => {
    const g = await grad();
    await expect(
      call(t, g, "submit_checkin($1)", [
        { status: "job_seeking", mood: 3, program_outcome: { employed: true } },
      ]),
    ).rejects.toThrow(/invalid_answer/);
  });
});

describe("회차 리포트와 공개 후기", () => {
  it("응답자 5명 미만이면 만족도를 숨기고, 5명이면 평균·선택 항목·의견을 보여 준다. 취업 연결률은 비참여자와 나란히", async () => {
    const [{ id: series }] = await t.sql<{ id: string }>(
      `select gen_random_uuid() as id`,
    );
    const p = await program(120, series, "가상 직무 교육 1회차");
    const apps: { g: string; app: string }[] = [];
    for (let i = 0; i < 6; i += 1) {
      const g = await grad();
      const app = await confirmed(p, g);
      await complete(app);
      apps.push({ g, app });
    }
    const ns = await grad();
    const nsApp = await confirmed(p, ns);
    await t.sql(
      `update public.applications set status = 'no_show' where id = $1`,
      [nsApp],
    );
    // 설문 기간을 지금으로 당긴다 (오래전에 끝난 회차)
    await t.sql(
      `update public.program_surveys set opens_at = now() - interval '1 day', closes_at = now() + interval '1 day' where program_id = $1`,
      [p],
    );
    for (let i = 0; i < 4; i += 1) {
      await call(t, apps[i].g, "submit_program_survey($1, $2, $3, $4, $5)", [
        apps[i].app,
        4,
        ["documents"],
        i === 0 ? "가상 후기 공개" : "가상 후기 비공개",
        i === 0,
      ]);
    }
    let rep = await call(t, counselor, "program_survey_report($1)", [p]);
    expect(rep).toMatchObject({
      applied: 7,
      completed: 6,
      no_show: "<5",
      satisfaction_hidden: true,
      avg_score: null,
      choices: [],
      comments: [],
      respondents: "<5",
    });
    expect(rep.completion_rate).toBe(85.7);
    expect(rep.attendance_rate).toBe(85.7);

    await call(t, apps[4].g, "submit_program_survey($1, $2, $3, $4, $5)", [
      apps[4].app,
      2,
      ["network"],
      null,
      false,
    ]);
    rep = await call(t, counselor, "program_survey_report($1)", [p]);
    expect(rep).toMatchObject({
      satisfaction_hidden: false,
      avg_score: 3.6,
      respondents: 5,
    });
    expect(rep.choices).toEqual([
      { code: "documents", count: "<5" },
      { code: "network", count: "<5" },
    ]);
    expect(rep.comments).toHaveLength(4);
    expect(rep.connect).toMatchObject({
      months: 3,
      complete: true,
      participants: 6,
    });

    // 참여자 5명 취업 확인 (시작일이 종료 뒤 3개월 안)
    for (let i = 0; i < 5; i += 1) {
      await t.sql(
        `insert into public.employments (graduate_id, company, start_date, verified_at)
         values ($1, '가상회사', (now() - interval '100 days')::date, now() - interval '90 days')`,
        [apps[i].g],
      );
    }
    rep = await call(t, counselor, "program_survey_report($1)", [p]);
    expect(rep.connect.participants_employed).toBe(5);
    expect(rep.connect.participant_rate).toBe(83.3);
    expect(rep.connect.other_rate).not.toBeUndefined();

    await expect(
      call(t, apps[5].g, "program_survey_report($1)", [p]),
    ).rejects.toThrow(/forbidden/);

    const list = await t.asUser<{
      r: { program_id: string; avg_score: number | null }[];
    }>(
      admin,
      `select public.program_survey_reports(now() - interval '1 year', now()) as r`,
    );
    expect(list[0].r.find((x) => x.program_id === p)).toMatchObject({
      avg_score: 3.6,
    });

    // 다음 회차 상세에서 지난 회차 후기: 공개 동의한 것만, 작성자 정보 없음
    const next = await program(-30, series, "가상 직무 교육 2회차");
    const viewer = await grad();
    const reviews = await call(t, viewer, "program_public_reviews($1)", [next]);
    expect(reviews).toMatchObject({
      respondents: 5,
      avg_score: 3.6,
      hidden: false,
    });
    expect(reviews.reviews).toEqual([
      {
        comment: "가상 후기 공개",
        round_title: "가상 직무 교육 1회차",
        ended_at: expect.any(String),
      },
    ]);
  });

  it("응답자가 5명 미만이면 공개 평균도 숨긴다", async () => {
    const p = await program(40);
    const g = await grad();
    const app = await confirmed(p, g);
    await complete(app);
    await t.sql(
      `update public.program_surveys set opens_at = now() - interval '1 day', closes_at = now() + interval '1 day' where program_id = $1`,
      [p],
    );
    await call(t, g, "submit_program_survey($1, $2, $3, $4, $5)", [
      app,
      5,
      [],
      "가상 짧은 후기",
      true,
    ]);
    const r = await call(t, g, "program_public_reviews($1)", [p]);
    expect(r).toMatchObject({ respondents: 1, avg_score: null, hidden: true });
    expect(r.reviews).toHaveLength(1);
  });

  it("새 함수는 anon이 실행할 수 없다", async () => {
    const rows = await t.sql<{ proname: string }>(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = any ($1) and has_function_privilege('anon', p.oid, 'execute')`,
      [
        [
          "my_program_survey",
          "submit_program_survey",
          "checkin_extra_questions",
          "answer_checkin_extra",
          "program_public_reviews",
          "program_survey_report",
          "program_survey_reports",
          "my_followups",
          "submit_followup",
          "set_followup_enabled",
          "staff_followups",
          "stats_followup_retention",
          "schedule_followups",
          "cancel_followups",
        ],
      ],
    );
    expect(rows).toEqual([]);
  });
});
