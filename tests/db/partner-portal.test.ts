import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { seedWorld, type World, createGraduate } from "./fixtures";
import { call, notificationsOf, type Json } from "./staff-fixtures";

/**
 * 20261218003000_partner_portal.sql (X11 기업·기관 파트너 포털).
 * 흐름 6단계(공고 등록·검토 → 모집 → 서류 → 면접 → 결과 → 종료 보고), 졸업생 동의·철회, 예약 작업(14일·90일),
 * 권한 매트릭스 "기업 담당자" 열의 칸마다 하나씩. 데이터는 모두 가상이다.
 */

let t: TestDb;
let w: World;
let partnerA: string; // 기업 A
let partnerB: string; // 기업 B
let pa1: string; // 기업 A 담당자
let pb1: string; // 기업 B 담당자
let g1: string; // 동의, 서류 통과 → 면접 → 합격
let g2: string; // 동의 후 철회
let g3: string; // 동의 안 함
let g4: string; // 동의, 서류 불통과
let postingA: string;
let programA: string;
let postingB: string;
let programB: string;
let app1: string;
let app2: string;
let app3: string;
let app4: string;
let slot1: string;

async function rejects(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  return "(성공함)";
}

/** 사용자 세션으로 읽은 행 수. 권한 자체가 없으면 -1 */
async function visibleRows(uid: string, table: string): Promise<number> {
  try {
    const rows = await t.asUser(uid, `select * from public.${table}`);
    return rows.length;
  } catch (e) {
    if (/permission denied/.test((e as Error).message)) return -1;
    throw e;
  }
}

function postingData(extra: Json = {}): Json {
  return {
    job_title: "가상 마케팅 인턴",
    headcount: 2,
    employment_type: "intern",
    starts_on: "2027-03-02",
    ends_on: "2027-06-30",
    location: "가상시 가상구",
    region: "daegu_gyeongbuk",
    qualifications: "가상 자격 요건",
    description: "가상 업무 설명",
    job_tags: ["marketing"],
    deadline: new Date(Date.now() + 20 * 86400_000).toISOString(),
    selection_method: "documents_interview",
    ...extra,
  };
}

const opensIn8Days = () =>
  ({
    apply_opens_at: new Date(Date.now() + 8 * 86400_000).toISOString(),
  }) as Json;

/** 게시된 프로그램의 모집을 지금 기준으로 옮긴다 (마감 전: closed = false, 마감 뒤: true) */
async function moveProgram(programId: string, closed: boolean) {
  await t.sql(
    `update public.programs
        set wish_opens_at = null,
            apply_opens_at = now() - interval '3 days',
            apply_closes_at = case when $2 then now() - interval '1 minute' else now() + interval '1 day' end
      where id = $1`,
    [programId, closed],
  );
}

async function apply(programId: string, graduateId: string): Promise<string> {
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.applications (program_id, graduate_id, status, score) values ($1, $2, 'submitted', 55) returning id`,
    [programId, graduateId],
  );
  return id;
}

async function newPartnerUser(email: string, partnerId: string) {
  const uid = await t.createAuthUser(email, { name: `담당 ${email}` });
  await call(t, w.admin, "set_partner_user($1, $2)", [uid, partnerId]);
  return uid;
}

beforeAll(async () => {
  t = await createTestDb();
  // 기업 포털은 처음에 꺼져 있다 (20261219002000). 이 파일은 켠 상태의 규칙을 본다
  await t.sql(
    `update public.feature_flags set enabled = true where name = 'partners'`,
  );
  w = await seedWorld(t);
  partnerA = (
    await call(t, w.admin, "upsert_partner($1)", [
      {
        name: "가상 주식회사 가",
        agreement_starts_on: "2026-01-01",
        agreement_ends_on: "2030-12-31",
      },
    ])
  ).id;
  partnerB = (
    await call(t, w.admin, "upsert_partner($1)", [
      {
        name: "가상 기관 나",
        agreement_starts_on: "2026-01-01",
        agreement_ends_on: "2030-12-31",
      },
    ])
  ).id;
  pa1 = await newPartnerUser("pa1@example.test", partnerA);
  pb1 = await newPartnerUser("pb1@example.test", partnerB);

  const grad = (n: number) =>
    createGraduate(t, {
      email: `pg${n}@example.test`,
      name: `가상 지원자${n}`,
      studentNo: `PT00000${n}`,
      dept: "가상학과",
      counselorId: w.c1,
    });
  g1 = await grad(1);
  g2 = await grad(2);
  g3 = await grad(3);
  g4 = await grad(4);
  // 지원자 g1에게 민감 정보(마음 상태·위험도·상담·연락)를 둔다 — 기업에게 보이면 안 된다
  await t.sql(
    `insert into public.checkins (graduate_id, status, mood, memo) values ($1, 'job_seeking', 1, '가상 메모')`,
    [g1],
  );
  await t.sql(
    `insert into public.risk_scores (graduate_id, score, level, reasons) values ($1, 7, 'urgent', '["mood_low"]')`,
    [g1],
  );
  await t.sql(
    `insert into public.counseling_sessions (graduate_id, counselor_id, status, note) values ($1, $2, 'completed', '가상 상담')`,
    [g1, w.c1],
  );
});
afterAll(() => t.close());

// ───────────────────────────── 역할과 관리자 ─────────────────────────────

describe("역할 partner와 관리자 기능", () => {
  it("users.role 제약이 partner를 받고 다른 값은 그대로 받는다", async () => {
    const [{ role }] = await t.sql<{ role: string }>(
      `select role from public.users where id = $1`,
      [pa1],
    );
    expect(role).toBe("partner");
    const tmp = await t.createAuthUser("p-tmp@example.test");
    await t.sql(`update public.users set role = 'professor' where id = $1`, [
      tmp,
    ]);
    expect(
      await rejects(
        t.sql(`update public.users set role = 'bogus' where id = $1`, [tmp]),
      ),
    ).toMatch(/users_role_check/);
  });

  it("upsert_partner·set_partner_user는 관리자만, 졸업생·상담사 계정은 바꾸지 않는다", async () => {
    expect(
      await rejects(
        call(t, w.c1, "upsert_partner($1)", [
          {
            name: "x",
            agreement_starts_on: "2026-01-01",
            agreement_ends_on: "2026-12-31",
          },
        ]),
      ),
    ).toMatch(/forbidden/);
    expect(await rejects(call(t, pa1, "list_partners()"))).toMatch(/forbidden/);
    expect(
      await rejects(
        call(t, w.admin, "set_partner_user($1, $2)", [g1, partnerA]),
      ),
    ).toMatch(/invalid_state/);
    expect(
      await rejects(
        call(t, w.admin, "set_partner_user($1, $2)", [w.c1, partnerA]),
      ),
    ).toMatch(/invalid_state/);
    const again = await call(t, w.admin, "set_partner_user($1, $2)", [
      pa1,
      partnerA,
    ]);
    expect(again.changed).toBe(false);
    expect(
      await rejects(
        call(t, w.admin, "upsert_partner($1)", [
          {
            name: " 가상 주식회사 가 ",
            agreement_starts_on: "2026-01-01",
            agreement_ends_on: "2026-12-31",
          },
        ]),
      ),
    ).toMatch(/invalid_input/);
  });

  it("같은 내용으로 upsert_partner를 다시 부르면 바뀌지 않는다(멱등)", async () => {
    const r = await call(t, w.admin, "upsert_partner($1)", [
      {
        id: partnerA,
        name: "가상 주식회사 가",
        agreement_starts_on: "2026-01-01",
        agreement_ends_on: "2030-12-31",
      },
    ]);
    expect(r.changed).toBe(false);
  });

  it("list_partners: 기업마다 담당자와 공고 수", async () => {
    const list = (await call(
      t,
      w.admin,
      "list_partners()",
    )) as unknown as Json[];
    const a = list.find((p) => p.id === partnerA)!;
    expect(a.agreement_active).toBe(true);
    expect(a.users.map((u: Json) => u.user_id)).toEqual([pa1]);
  });

  it("partner_touch_login: 마지막 로그인 시각을 남기고 기업 정보를 돌려준다", async () => {
    const r = await call(t, pa1, "partner_touch_login()");
    expect(r.partner.id).toBe(partnerA);
    expect(r.last_login_at).not.toBeNull();
    expect(await rejects(call(t, g1, "partner_touch_login()"))).toMatch(
      /forbidden/,
    );
  });
});

// ───────────────────────────── 1. 공고 등록·검토 ─────────────────────────────

describe("1단계 공고 등록과 관리자 검토", () => {
  it("기업 담당자가 공고를 올리면 검토 대기가 되고 관리자에게 알림이 간다. 같은 내용은 멱등", async () => {
    const r = await call(t, pa1, "partner_save_posting($1)", [postingData()]);
    postingA = r.id;
    expect(r.status).toBe("pending");
    expect(r.changed).toBe(true);
    const again = await call(t, pa1, "partner_save_posting($1)", [
      { ...postingData(), id: postingA, deadline: r.deadline },
    ]);
    expect(again.changed).toBe(false);
    const notes = await notificationsOf(
      t,
      w.admin,
      "partner_posting_submitted",
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].payload.partner_name).toBe("가상 주식회사 가");
  });

  it("입력 검증: 칸 이름을 detail로 돌려준다", async () => {
    const bad = async (extra: Json) => {
      try {
        await call(t, pa1, "partner_save_posting($1)", [postingData(extra)]);
        return "(성공함)";
      } catch (e) {
        return (e as Error).message;
      }
    };
    expect(await bad({ job_title: "" })).toMatch(/invalid_input/);
    expect(await bad({ headcount: 0 })).toMatch(/invalid_input/);
    expect(await bad({ deadline: "2020-01-01T00:00:00Z" })).toMatch(
      /invalid_input/,
    );
    expect(await bad({ selection_method: "lottery" })).toMatch(/invalid_input/);
    expect(await bad({ location: "<b>x</b>" })).toMatch(/invalid_input/);
  });

  it("다른 기업의 공고 id로 저장할 수 없고, 협약 기간이 끝난 기업은 올릴 수 없다", async () => {
    expect(
      await rejects(
        call(t, pb1, "partner_save_posting($1)", [
          { ...postingData(), id: postingA },
        ]),
      ),
    ).toMatch(/forbidden/);
    const expired = (
      await call(t, w.admin, "upsert_partner($1)", [
        {
          name: "가상 협약종료 기업",
          agreement_starts_on: "2020-01-01",
          agreement_ends_on: "2021-12-31",
        },
      ])
    ).id;
    const pe = await newPartnerUser("pe@example.test", expired);
    expect(
      await rejects(call(t, pe, "partner_save_posting($1)", [postingData()])),
    ).toMatch(/agreement_inactive/);
  });

  it("수정 요청은 사유가 필요하고 기업 담당자에게 사유와 함께 알린다. 다시 고치면 검토 대기", async () => {
    expect(
      await rejects(
        call(t, w.admin, "review_partner_posting($1, $2, $3, $4)", [
          postingA,
          "changes_requested",
          null,
          null,
        ]),
      ),
    ).toMatch(/reason_required/);
    expect(
      await rejects(
        call(t, pa1, "review_partner_posting($1, $2, $3, $4)", [
          postingA,
          "approved",
          null,
          opensIn8Days(),
        ]),
      ),
    ).toMatch(/forbidden/);
    const r = await call(t, w.admin, "review_partner_posting($1, $2, $3, $4)", [
      postingA,
      "changes_requested",
      "근무 기간을 적어 주세요",
      null,
    ]);
    expect(r.status).toBe("changes_requested");
    const notes = await notificationsOf(t, pa1, "partner_posting_reviewed");
    expect(notes[0].payload.reason).toBe("근무 기간을 적어 주세요");
    const re = await call(t, pa1, "partner_save_posting($1)", [
      { ...postingData({ headcount: 3 }), id: postingA },
    ]);
    expect(re.status).toBe("pending");
    expect(re.headcount).toBe(3);
  });

  it("게시하면 추천형 프로그램이 만들어지고(정원 = 인원, 마감 = 마감일) 기업에 알린다. 다시 게시해도 그대로", async () => {
    const r = await call(t, w.admin, "review_partner_posting($1, $2, $3, $4)", [
      postingA,
      "approved",
      null,
      opensIn8Days(),
    ]);
    expect(r.status).toBe("approved");
    programA = r.program.id;
    const [prog] = await t.sql<Json>(
      `select type, selection_type, capacity, org_name, title, apply_closes_at = $2::timestamptz as same_deadline
         from public.programs where id = $1`,
      [programA, r.deadline],
    );
    expect(prog).toMatchObject({
      type: "internship",
      selection_type: "referral",
      capacity: 3,
      org_name: "가상 주식회사 가",
      title: "가상 마케팅 인턴",
      same_deadline: true,
    });
    const again = await call(
      t,
      w.admin,
      "review_partner_posting($1, $2, $3, $4)",
      [postingA, "approved", null, opensIn8Days()],
    );
    expect(again.changed).toBe(false);
    expect(
      await rejects(
        call(t, pa1, "partner_save_posting($1)", [
          { ...postingData(), id: postingA },
        ]),
      ),
    ).toMatch(/invalid_state/);
  });

  it("기업 B의 서류만 받는 공고 (다른 기업 비교용)", async () => {
    postingB = (
      await call(t, pb1, "partner_save_posting($1)", [
        postingData({
          job_title: "가상 사무 보조",
          selection_method: "documents",
          employment_type: "contract",
        }),
      ])
    ).id;
    const r = await call(t, w.admin, "review_partner_posting($1, $2, $3, $4)", [
      postingB,
      "approved",
      null,
      opensIn8Days(),
    ]);
    programB = r.program.id;
  });
});

// ───────────────────────────── 2. 모집, 졸업생 동의 ─────────────────────────────

describe("2단계 모집과 졸업생 동의", () => {
  it("졸업생은 기업 공고에만 동의할 수 있고, 같은 값은 멱등이다", async () => {
    await moveProgram(programA, false);
    expect(
      await rejects(call(t, g1, "set_partner_consent($1, $2)", [w.p1, true])),
    ).toMatch(/not_found/);
    for (const g of [g1, g2, g4]) {
      const r = await call(t, g, "set_partner_consent($1, $2)", [
        programA,
        true,
      ]);
      expect(r.active).toBe(true);
    }
    const again = await call(t, g1, "set_partner_consent($1, $2)", [
      programA,
      true,
    ]);
    expect(again.changed).toBe(false);
    expect(
      await rejects(
        call(t, pa1, "set_partner_consent($1, $2)", [programA, true]),
      ),
    ).toMatch(/forbidden/);
    app1 = await apply(programA, g1);
    app2 = await apply(programA, g2);
    app3 = await apply(programA, g3);
    app4 = await apply(programA, g4);
  });

  it("마감 전: 기업은 지원자 수와 경쟁률만 보고 지원자 명단은 비어 있다", async () => {
    const r = await call(t, pa1, "partner_posting_applicants($1)", [postingA]);
    expect(r.closed).toBe(false);
    expect(r.applicants).toEqual([]);
    expect(r.posting.stats).toMatchObject({
      applied: 4,
      capacity: 3,
      consented: 3,
    });
    const overview = await call(t, pa1, "partner_overview()");
    expect(overview.postings.map((p: Json) => p.id)).toEqual([postingA]);
    const [stats] = await t.asUser<Json>(
      pa1,
      `select applied_count, ratio from public.program_stats where program_id = $1`,
      [programA],
    );
    expect(stats.applied_count).toBe(4);
    expect(Number(stats.ratio)).toBeCloseTo(1.33, 2);
  });

  it("마감 전에는 서류 결과를 넣을 수 없다", async () => {
    expect(
      await rejects(
        call(t, pa1, "partner_set_doc_result($1, $2)", [app1, "pass"]),
      ),
    ).toMatch(/not_closed/);
  });

  it("my_partner_application: 기업 공고면 동의 상태와 신청을 돌려주고, 아니면 null", async () => {
    const r = await call(t, g1, "my_partner_application($1)", [programA]);
    expect(r.partner_name).toBe("가상 주식회사 가");
    expect(r.consent.active).toBe(true);
    expect(r.application.id).toBe(app1);
    expect(await call(t, g1, "my_partner_application($1)", [w.p1])).toBeNull();
  });
});

// ───────────────────────────── 3. 서류 검토 ─────────────────────────────

describe("3단계 서류 검토", () => {
  it("마감 뒤: 동의한 지원자의 이름·학과만 보이고 민감 정보·연락처·졸업일은 없다", async () => {
    await moveProgram(programA, true);
    const r = await call(t, pa1, "partner_posting_applicants($1)", [postingA]);
    expect(r.closed).toBe(true);
    const ids = r.applicants.map((a: Json) => a.application_id).sort();
    expect(ids).toEqual([app1, app2, app4].sort());
    const a1 = r.applicants.find((a: Json) => a.application_id === app1);
    expect(a1).toMatchObject({ name: "가상 지원자1", dept: "가상학과" });
    expect(a1.resumes).toEqual([]);
    expect(a1.contact_available).toBe(false);
    const keys = JSON.stringify(r);
    for (const banned of [
      "mood",
      "memo",
      "risk",
      "score",
      "grad_date",
      "phone",
      "email",
      "student_no",
      "counsel",
      "graduate_id",
    ])
      expect(keys).not.toContain(banned);
  });

  it("동의를 철회하면 기업 화면과 결과 행에서 바로 빠진다", async () => {
    await call(t, pa1, "partner_set_doc_result($1, $2)", [app2, "pass"]);
    expect(
      await t.asUser(
        pa1,
        `select 1 from public.partner_reviews where application_id = $1`,
        [app2],
      ),
    ).toHaveLength(1);
    const w2 = await call(t, g2, "set_partner_consent($1, $2)", [
      programA,
      false,
    ]);
    expect(w2.active).toBe(false);
    const r = await call(t, pa1, "partner_posting_applicants($1)", [postingA]);
    expect(r.applicants.map((a: Json) => a.application_id)).not.toContain(app2);
    expect(
      await t.asUser(
        pa1,
        `select 1 from public.partner_reviews where application_id = $1`,
        [app2],
      ),
    ).toHaveLength(0);
    expect(
      await rejects(
        call(t, pa1, "partner_set_doc_result($1, $2)", [app2, "fail"]),
      ),
    ).toMatch(/consent_required/);
  });

  it("서류 통과·불통과를 넣는다. 동의하지 않은 지원자와 남의 공고 지원자는 안 된다", async () => {
    const r = await call(t, pa1, "partner_set_doc_result($1, $2)", [
      app1,
      "pass",
    ]);
    expect(r.doc_result).toBe("pass");
    expect(
      (await call(t, pa1, "partner_set_doc_result($1, $2)", [app1, "pass"]))
        .changed,
    ).toBe(false);
    await call(t, pa1, "partner_set_doc_result($1, $2)", [app4, "fail"]);
    expect(
      await rejects(
        call(t, pa1, "partner_set_doc_result($1, $2)", [app3, "pass"]),
      ),
    ).toMatch(/consent_required/);
    expect(
      await rejects(
        call(t, pb1, "partner_set_doc_result($1, $2)", [app1, "fail"]),
      ),
    ).toMatch(/not_found/);
  });

  it("연락처는 면접 확정 전까지 가린다", async () => {
    expect(
      await rejects(call(t, pa1, "partner_reveal_contact($1)", [app1])),
    ).toMatch(/contact_hidden/);
  });
});

// ───────────────────────────── 4. 면접 일정 ─────────────────────────────

describe("4단계 면접 일정", () => {
  it("가능한 시간이 없으면 선택 요청을 보낼 수 없다", async () => {
    expect(
      await rejects(
        call(t, pa1, "partner_request_interview_choice($1)", [postingA]),
      ),
    ).toMatch(/no_slots/);
  });

  it("가능한 시간을 등록한다(같은 시각이면 멱등). 서류만 뽑는 공고와 지난 시간은 안 된다", async () => {
    const starts = new Date(Date.now() + 3 * 86400_000);
    starts.setUTCMinutes(0, 0, 0);
    const ends = new Date(starts.getTime() + 30 * 60_000);
    const s = await call(
      t,
      pa1,
      "partner_add_interview_slot($1, $2, $3, $4, $5)",
      [postingA, starts.toISOString(), ends.toISOString(), "가상 본사 3층", 1],
    );
    slot1 = s.id;
    expect(s.created).toBe(true);
    const again = await call(
      t,
      pa1,
      "partner_add_interview_slot($1, $2, $3, $4, $5)",
      [postingA, starts.toISOString(), ends.toISOString(), "가상 본사 3층", 1],
    );
    expect(again).toMatchObject({ id: slot1, created: false });
    expect(
      await rejects(
        call(t, pb1, "partner_add_interview_slot($1, $2, $3, $4, $5)", [
          postingB,
          starts.toISOString(),
          ends.toISOString(),
          "x",
          1,
        ]),
      ),
    ).toMatch(/invalid_state/);
    expect(
      await rejects(
        call(t, pa1, "partner_add_interview_slot($1, $2, $3, $4, $5)", [
          postingA,
          "2020-01-01T00:00:00Z",
          "2020-01-01T01:00:00Z",
          "x",
          1,
        ]),
      ),
    ).toMatch(/invalid_input/);
  });

  it("통과자에게만 선택 요청을 보내고 다시 눌러도 두 번 가지 않는다", async () => {
    const r = await call(t, pa1, "partner_request_interview_choice($1)", [
      postingA,
    ]);
    expect(r.requested).toBe(1);
    const again = await call(t, pa1, "partner_request_interview_choice($1)", [
      postingA,
    ]);
    expect(again.requested).toBe(0);
    expect(
      await notificationsOf(t, g1, "partner_interview_choose"),
    ).toHaveLength(1);
    expect(
      await notificationsOf(t, g4, "partner_interview_choose"),
    ).toHaveLength(0);
  });

  it("졸업생이 시간을 고르면 확정 메일이 졸업생과 기업 담당자에게 간다", async () => {
    const mine = await call(t, g1, "my_partner_application($1)", [programA]);
    expect(mine.interview.requested).toBe(true);
    expect(mine.interview.options.map((o: Json) => o.id)).toEqual([slot1]);
    expect(
      await rejects(
        call(t, g4, "choose_partner_interview_slot($1, $2)", [app4, slot1]),
      ),
    ).toMatch(/invalid_state/);
    expect(
      await rejects(
        call(t, g4, "choose_partner_interview_slot($1, $2)", [app1, slot1]),
      ),
    ).toMatch(/not_found/);
    const r = await call(t, g1, "choose_partner_interview_slot($1, $2)", [
      app1,
      slot1,
    ]);
    expect(r.changed).toBe(true);
    expect(
      (
        await call(t, g1, "choose_partner_interview_slot($1, $2)", [
          app1,
          slot1,
        ])
      ).changed,
    ).toBe(false);
    expect(
      await notificationsOf(t, g1, "partner_interview_confirmed"),
    ).toHaveLength(1);
    const booked = await notificationsOf(t, pa1, "partner_interview_booked");
    expect(booked).toHaveLength(1);
    expect(booked[0].payload.place).toBe("가상 본사 3층");
    expect(
      await rejects(call(t, pa1, "partner_delete_interview_slot($1)", [slot1])),
    ).toMatch(/slot_booked/);
  });

  it("면접이 확정되면 연락처를 볼 수 있고 볼 때마다 감사 로그가 남는다", async () => {
    const c = await call(t, pa1, "partner_reveal_contact($1)", [app1]);
    expect(c).toMatchObject({
      email: "pg1@example.test",
      phone: "010-0000-0000",
    });
    const logs = await t.sql(
      `select 1 from public.audit_logs where action = 'partner_contact_view' and actor_id = $1 and target_id = $2`,
      [pa1, app1],
    );
    expect(logs).toHaveLength(1);
  });
});

// ───────────────────────────── 5. 결과 회신 ─────────────────────────────

describe("5단계 결과 회신", () => {
  it("불합격 사유는 정해진 항목 중에서만, 결과는 신청 상태와 졸업생 알림에 반영된다", async () => {
    expect(
      await rejects(
        call(t, pa1, "partner_set_final_result($1, $2, $3)", [
          app4,
          "fail",
          "자유 문장",
        ]),
      ),
    ).toMatch(/invalid_input/);
    expect(
      await rejects(
        call(t, pa1, "partner_set_final_result($1, $2, $3)", [
          app4,
          "pass",
          null,
        ]),
      ),
    ).toMatch(/invalid_state/);
    const f = await call(t, pa1, "partner_set_final_result($1, $2, $3)", [
      app4,
      "fail",
      "experience",
    ]);
    expect(f.reject_reason).toBe("experience");
    const p = await call(t, pa1, "partner_set_final_result($1, $2, $3)", [
      app1,
      "pass",
      "job_fit",
    ]);
    expect(p.reject_reason).toBeNull();
    const rows = await t.sql<{ id: string; status: string }>(
      `select id, status from public.applications where id = any($1::uuid[]) order by id`,
      [[app1, app4]],
    );
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({
      [app1]: "confirmed",
      [app4]: "rejected",
    });
    const n = await notificationsOf(t, g4, "partner_result");
    expect(n[0].payload).toMatchObject({
      result: "fail",
      reject_reason: "experience",
    });
    expect(
      (
        await call(t, pa1, "partner_set_final_result($1, $2, $3)", [
          app1,
          "pass",
          null,
        ])
      ).changed,
    ).toBe(false);
    expect(
      await rejects(
        call(t, pa1, "partner_set_final_result($1, $2, $3)", [
          app1,
          "fail",
          null,
        ]),
      ),
    ).toMatch(/invalid_state/);
    const mine = await call(t, g1, "my_partner_application($1)", [programA]);
    expect(mine.result.final_result).toBe("pass");
  });

  it("14일 안에 결과가 다 들어오지 않으면 관리자에게 한 번 알린다 (서버·관리자만)", async () => {
    // 기업 B 공고: 동의한 지원자 1명, 결과 없음, 마감 15일 전
    await t.sql(
      `update public.programs set wish_opens_at = null, apply_opens_at = now() - interval '30 days',
              apply_closes_at = now() - interval '15 days' where id = $1`,
      [programB],
    );
    await call(t, g3, "set_partner_consent($1, $2)", [programB, true]);
    await apply(programB, g3);
    expect(
      await rejects(call(t, pa1, "partner_result_overdue_check(now())")),
    ).toMatch(/forbidden/);
    const [{ r }] = await t.asService<{ r: Json }>(
      `select public.partner_result_overdue_check(now()) as r`,
    );
    expect(r.processed).toBe(1);
    const notes = await notificationsOf(t, w.admin, "partner_result_overdue");
    expect(notes).toHaveLength(1);
    expect(notes[0].payload).toMatchObject({
      partner_name: "가상 기관 나",
      missing: 1,
    });
    const [{ r: again }] = await t.asService<{ r: Json }>(
      `select public.partner_result_overdue_check(now()) as r`,
    );
    expect(again.processed).toBe(0);
  });

  it("서류만 뽑는 공고는 최종 합격 뒤에 연락처를 볼 수 있다", async () => {
    const [{ id: appB3 }] = await t.sql<{ id: string }>(
      `select id from public.applications where program_id = $1 and graduate_id = $2`,
      [programB, g3],
    );
    await call(t, pb1, "partner_set_doc_result($1, $2)", [appB3, "pass"]);
    expect(
      await rejects(call(t, pb1, "partner_reveal_contact($1)", [appB3])),
    ).toMatch(/contact_hidden/);
    await call(t, pb1, "partner_set_final_result($1, $2, $3)", [
      appB3,
      "pass",
      null,
    ]);
    expect(
      (await call(t, pb1, "partner_reveal_contact($1)", [appB3])).email,
    ).toBe("pg3@example.test");
  });
});

// ───────────────────────────── 6. 종료 보고 ─────────────────────────────

describe("6단계 종료 보고", () => {
  it("합격자만 보고하고, 수료면 신청이 수료(completed)가 되며 성과에 잡힌다", async () => {
    expect(
      await rejects(
        call(t, pa1, "partner_report_outcome($1, $2, $3)", [
          app4,
          "completed",
          false,
        ]),
      ),
    ).toMatch(/invalid_state/);
    const r = await call(t, pa1, "partner_report_outcome($1, $2, $3)", [
      app1,
      "completed",
      null,
    ]);
    expect(r.completion).toBe("completed");
    // 정규 전환은 나중에 고칠 수 있다
    const r2 = await call(t, pa1, "partner_report_outcome($1, $2, $3)", [
      app1,
      "completed",
      true,
    ]);
    expect(r2.converted).toBe(true);
    expect(
      await rejects(
        call(t, pa1, "partner_report_outcome($1, $2, $3)", [
          app1,
          "not_completed",
          true,
        ]),
      ),
    ).toMatch(/invalid_state/);
    const [{ status }] = await t.sql<{ status: string }>(
      `select status from public.applications where id = $1`,
      [app1],
    );
    expect(status).toBe("completed");
    const list = (await call(t, w.admin, "admin_partner_postings($1)", [
      "approved",
    ])) as unknown as Json[];
    const a = list.find((p) => p.id === postingA)!;
    expect(a.partner_name).toBe("가상 주식회사 가");
    expect(a.stats).toMatchObject({
      final_pass: 1,
      final_fail: 1,
      completed: 1,
      converted: 1,
    });
  });

  it("같은 기업이 같은 직무로 다시 올린 공고는 지난 경쟁률에 이어진다", async () => {
    const p2 = await call(t, pa1, "partner_save_posting($1)", [
      postingData({ job_title: "가상 마케팅 인턴 " }),
    ]);
    const r = await call(t, w.admin, "review_partner_posting($1, $2, $3, $4)", [
      p2.id,
      "approved",
      null,
      {
        apply_opens_at: new Date(Date.now() + 9 * 86400_000).toISOString(),
      },
    ]);
    const [stats] = await t.asUser<Json>(
      pa1,
      `select prev_program_id, prev_ratio from public.program_stats where program_id = $1`,
      [r.program.id],
    );
    expect(stats.prev_program_id).toBe(programA);
    expect(Number(stats.prev_ratio)).toBeCloseTo(1.33, 2);
  });
});

// ───────────────────────────── 90일 미로그인 잠금 ─────────────────────────────

describe("90일 미로그인 잠금", () => {
  it("90일 넘게 로그인하지 않은 담당자를 잠그고 관리자에게 알린다. 관리자가 풀 수 있다", async () => {
    const pz = await newPartnerUser("pz@example.test", partnerB);
    await t.sql(
      `update public.partner_users set last_login_at = now() - interval '91 days' where user_id = $1`,
      [pz],
    );
    const [{ r }] = await t.asService<{ r: Json }>(
      `select public.partner_lock_inactive(now()) as r`,
    );
    expect(r.processed).toBe(1);
    const [{ is_active }] = await t.sql<{ is_active: boolean }>(
      `select is_active from public.users where id = $1`,
      [pz],
    );
    expect(is_active).toBe(false);
    expect(await rejects(call(t, pz, "partner_overview()"))).toMatch(
      /forbidden/,
    );
    const notes = await notificationsOf(t, w.admin, "partner_account_locked");
    expect(notes).toHaveLength(1);
    expect(notes[0].payload.email).toBe("p***@example.test");
    const [{ r: again }] = await t.asService<{ r: Json }>(
      `select public.partner_lock_inactive(now()) as r`,
    );
    expect(again.processed).toBe(0);
    const u = await call(t, w.admin, "unlock_partner_user($1)", [pz]);
    expect(u.changed).toBe(true);
    expect((await call(t, pz, "partner_overview()")).partner.id).toBe(partnerB);
  });

  it("방금 로그인한 담당자는 잠그지 않는다", async () => {
    await call(t, pa1, "partner_touch_login()");
    await t.asService(`select public.partner_lock_inactive(now())`);
    expect((await call(t, pa1, "partner_overview()")).partner.id).toBe(
      partnerA,
    );
  });
});

// ───────────────────────────── 권한 매트릭스 "기업 담당자" 열 ─────────────────────────────

describe("권한 매트릭스: 기업 담당자 열", () => {
  it("프로필·연락처: 졸업생 행은 직접 읽을 수 없고 users는 본인 행만", async () => {
    expect(await visibleRows(pa1, "graduates")).toBeLessThanOrEqual(0);
    const users = await t.asUser<{ id: string }>(
      pa1,
      `select id from public.users`,
    );
    expect(users.map((u) => u.id)).toEqual([pa1]);
    expect(await visibleRows(pa1, "graduate_roster")).toBeLessThanOrEqual(0);
  });

  it("프로필·연락처: 자기 공고 지원자의 이름·학과(동의 시)만, 남의 공고는 읽을 수 없다", async () => {
    expect(
      await rejects(call(t, pa1, "partner_posting_applicants($1)", [postingB])),
    ).toMatch(/not_found/);
    expect(
      await rejects(call(t, pb1, "partner_reveal_contact($1)", [app1])),
    ).toMatch(/not_found/);
  });

  it("체크인 답·마음 상태·자유 메모: 불가", async () => {
    expect(await visibleRows(pa1, "checkins")).toBeLessThanOrEqual(0);
    expect(await visibleRows(pa1, "checkin_drafts")).toBeLessThanOrEqual(0);
  });

  it("위험도와 이유: 불가", async () => {
    expect(await visibleRows(pa1, "risk_scores")).toBeLessThanOrEqual(0);
  });

  it("상담 기록·AI 요약: 불가", async () => {
    expect(await visibleRows(pa1, "counseling_sessions")).toBeLessThanOrEqual(
      0,
    );
  });

  it("연락 시도 로그: 불가", async () => {
    expect(await visibleRows(pa1, "contacts")).toBeLessThanOrEqual(0);
  });

  it("신청 내역: 신청 행은 직접 읽지 못하고 자기 공고 지원 내역만 RPC로 읽고 결과를 넣는다", async () => {
    expect(await visibleRows(pa1, "applications")).toBeLessThanOrEqual(0);
    expect(await visibleRows(pa1, "application_events")).toBeLessThanOrEqual(0);
    const visible = await t.asUser<{ application_id: string }>(
      pa1,
      `select application_id from public.partner_reviews`,
    );
    expect(visible.map((r) => r.application_id).sort()).toEqual(
      [app1, app4].sort(),
    );
    expect(
      await t.asUser(
        pb1,
        `select 1 from public.partner_reviews where posting_id = $1`,
        [postingA],
      ),
    ).toHaveLength(0);
  });

  it("선발 점수: 불가 (지원자 정보에 점수가 없다)", async () => {
    const r = await call(t, pa1, "partner_posting_applicants($1)", [postingA]);
    expect(JSON.stringify(r)).not.toContain("score");
    expect(await visibleRows(pa1, "selection_drafts")).toBeLessThanOrEqual(0);
  });

  it("경쟁률·신청 수: 자기 공고만 읽는다", async () => {
    const rows = await t.asUser<{ program_id: string }>(
      pa1,
      `select program_id from public.program_stats`,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.map((r) => r.program_id)).toContain(programA);
    expect(rows.map((r) => r.program_id)).not.toContain(programB);
    expect(rows.map((r) => r.program_id)).not.toContain(w.p1);
    // 졸업생은 그대로 모든 프로그램을 본다
    const grad = await t.asUser<{ program_id: string }>(
      g1,
      `select program_id from public.program_stats`,
    );
    expect(grad.map((r) => r.program_id)).toEqual(
      expect.arrayContaining([programA, programB, w.p1, w.p2]),
    );
  });

  it("취업 정보: 불가", async () => {
    expect(await visibleRows(pa1, "employments")).toBeLessThanOrEqual(0);
  });

  it("프로그램·공고: 자기 공고만 읽고 등록 요청·수정은 RPC로만", async () => {
    const progs = await t.asUser<{ id: string }>(
      pa1,
      `select id from public.programs`,
    );
    expect(progs.map((p) => p.id)).toContain(programA);
    expect(progs.map((p) => p.id)).not.toContain(programB);
    expect(progs.map((p) => p.id)).not.toContain(w.p1);
    expect(await visibleRows(pa1, "job_postings")).toBeLessThanOrEqual(0);
    const postings = await t.asUser<{ partner_id: string }>(
      pa1,
      `select partner_id from public.partner_postings`,
    );
    expect(new Set(postings.map((p) => p.partner_id))).toEqual(
      new Set([partnerA]),
    );
    // 게시된 프로그램을 직접 고칠 수 없다 (programs 수정 정책은 관리자·운영 상담사)
    const updated = await t.asUser(
      pa1,
      `update public.programs set title = 'x' where id = $1 returning id`,
      [programA],
    );
    expect(updated).toHaveLength(0);
    expect(
      await rejects(
        t.asUser(
          pa1,
          `insert into public.partner_postings (partner_id, job_title, headcount, employment_type, location, deadline, selection_method)
                       values ($1, 'x', 1, 'intern', 'x', now() + interval '1 day', 'documents')`,
          [partnerA],
        ),
      ),
    ).toMatch(/permission denied/);
  });

  it("규칙 설정값: 불가", async () => {
    expect(await visibleRows(pa1, "settings")).toBeLessThanOrEqual(0);
  });

  it("감사 로그: 불가", async () => {
    expect(await visibleRows(pa1, "audit_logs")).toBeLessThanOrEqual(0);
  });

  it("미취업 기간(졸업일·상태 이력): 불가", async () => {
    expect(await visibleRows(pa1, "status_history")).toBeLessThanOrEqual(0);
    const r = await call(t, pa1, "partner_posting_applicants($1)", [postingA]);
    const text = JSON.stringify(r.applicants);
    expect(text).not.toContain("grad_date");
    expect(text).not.toContain("lifecycle");
  });

  it("모든 public 테이블·뷰를 훑어도 기업 담당자에게 보이는 것은 정해진 것뿐이다", async () => {
    const tables = await t.sql<{ name: string }>(
      `select c.relname as name from pg_catalog.pg_class c
         join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p')
        order by 1`,
    );
    const allowed: Record<string, true> = {
      users: true, // 본인 행
      partners: true, // 자기 기업
      partner_users: true, // 본인
      partner_postings: true, // 자기 공고
      partner_interview_slots: true, // 자기 공고
      partner_reviews: true, // 자기 공고·동의
      programs: true, // 자기 공고
      program_stats: true, // 자기 공고
      notifications: true, // 본인 알림
      notification_prefs: true, // 본인
    };
    const leaks: Record<string, number> = {};
    for (const { name } of tables) {
      const n = await visibleRows(pa1, name);
      if (n > 0 && !allowed[name]) leaks[name] = n;
    }
    expect(leaks).toEqual({});
  });

  it("anon은 새 함수를 부를 수 없다", async () => {
    expect(await rejects(t.asAnon(`select public.partner_overview()`))).toMatch(
      /permission denied/,
    );
    expect(
      await rejects(
        t.asAnon(`select public.set_partner_consent($1, true)`, [programA]),
      ),
    ).toMatch(/permission denied/);
  });
});
