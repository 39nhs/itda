import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGraduate, createStaff } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/**
 * 탈퇴(delete_my_account)가 확장 기능의 개인 정보까지 지우는지 (20261219003000).
 * 본인이 쓴 글에는 모두 SECRET을 넣고, 탈퇴한 뒤 DB 어디에도 남지 않았는지 전부 찾는다.
 */

const SECRET = "비밀표시문구";

/** 졸업생과 연결된 표를 어떻게 하는지. 새 표를 만들면 여기에 더하고 anonymize_graduate_extensions도 함께 본다. */
const TABLES: Record<string, "지움" | "글만 지움" | "선택지·숫자만 있음"> = {
  appeals: "글만 지움",
  application_resumes: "지움",
  applications: "선택지·숫자만 있음",
  checkin_drafts: "지움",
  checkins: "글만 지움",
  cheer_messages: "지움",
  contacts: "선택지·숫자만 있음",
  counseling_sessions: "글만 지움",
  counselor_tasks: "선택지·숫자만 있음",
  crisis_signals: "글만 지움",
  // 회사·직무는 취업 통계(설계서 "통계용 집계는 익명으로 유지")에 쓰여 남긴다
  employments: "글만 지움",
  essays: "지움",
  followups: "선택지·숫자만 있음",
  mentor_requests: "글만 지움",
  mentors: "글만 지움",
  mock_interviews: "지움",
  next_round_alerts: "지움",
  partner_consents: "선택지·숫자만 있음",
  penalties: "글만 지움",
  pre_graduate_checks: "선택지·숫자만 있음",
  program_surveys: "글만 지움",
  recommendation_reason_cache: "지움",
  recommendations: "글만 지움",
  result_corrections: "글만 지움",
  resumes: "지움",
  review_requests: "글만 지움",
  risk_scores: "선택지·숫자만 있음",
  status_history: "선택지·숫자만 있음",
  study_attendance: "지움",
  study_groups: "글만 지움",
  study_members: "지움",
  weekly_goals: "지움",
  wishlists: "지움",
};

let t: TestDb;
let me: string;
let friend: string;
let mentor: string;
let counselor: string;
let groupShared: string;
let groupAlone: string;
let asMentee: string;
let asMentor: string;

const one = async (sql: string, params: unknown[] = []) =>
  (await t.sql<{ id: string }>(sql, params))[0].id;

async function person(n: number) {
  return createGraduate(t, {
    email: `cover-${n}@example.test`,
    name: n === 1 ? SECRET : `가상 파기${n}`,
    studentNo: `CV00000${n}`,
    dept: "가상학과",
    counselorId: counselor,
  });
}

/** SECRET이 남아 있는 표 이름 (public의 모든 표) */
async function tablesWithSecret(): Promise<string[]> {
  const tables = await t.sql<{ name: string }>(
    `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' order by 1`,
  );
  const found: string[] = [];
  for (const { name } of tables) {
    const rows = await t.sql(
      `select 1 from public."${name}" x where x::text like '%' || $1 || '%' limit 1`,
      [SECRET],
    );
    if (rows.length) found.push(name);
  }
  return found;
}

beforeAll(async () => {
  t = await createTestDb();
  counselor = await createStaff(
    t,
    "cover-c@example.test",
    "counselor",
    "상담사 파기",
  );
  me = await person(1);
  friend = await person(2);
  mentor = await person(3);

  const program = await one(
    `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at, starts_at)
     values ('camp', '가상 지난 캠프', 'first_come', 5, now() - interval '9 day', now() - interval '8 day', now() - interval '7 day') returning id`,
  );
  const application = await one(
    `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'completed') returning id`,
    [program, me],
  );
  const resume = await one(
    `insert into public.resumes (graduate_id, title, content) values ($1, $2, jsonb_build_object('summary', $2::text)) returning id`,
    [me, SECRET],
  );
  await t.sql(
    `insert into public.essays (graduate_id, company, question, answer) values ($1, $2, '지원 동기', $2)`,
    [me, SECRET],
  );
  for (const status of ["pending", "replied"])
    await t.sql(
      `insert into public.review_requests (graduate_id, doc_type, resume_id, snapshot, status, due_date, note, reply)
       values ($1, 'resume', $2, jsonb_build_object('title', $3::text), $4, current_date + 3, $3, jsonb_build_object('summary', $3::text))`,
      [me, resume, SECRET, status],
    );
  await t.sql(
    `insert into public.application_resumes (graduate_id, program_id, resume_id, snapshot)
     values ($1, $2, $3, jsonb_build_object('title', $4::text))`,
    [me, program, resume, SECRET],
  );
  await t.sql(
    `insert into public.mock_interviews (graduate_id, questions, answers) values ($1, '[]', jsonb_build_array($2::text))`,
    [me, SECRET],
  );

  const group = (name: string) =>
    one(
      `insert into public.study_groups (name, kind, visibility, capacity, description, messenger_url, owner_id)
       values ($1, 'job_study', 'public', 5, '함께해요', 'https://example.test/room', $2) returning id`,
      [name, me],
    );
  groupShared = await group("가상 함께 스터디");
  groupAlone = await group(`${SECRET} 모임`);
  for (const g of [groupShared, groupAlone]) {
    await t.sql(
      `insert into public.study_members (group_id, graduate_id, role, status, nickname, joined_at)
       values ($1, $2, 'owner', 'active', $3, now() - interval '2 day')`,
      [g, me, SECRET],
    );
    await t.sql(
      `insert into public.study_attendance (group_id, graduate_id, week_start, progress) values ($1, $2, current_date, $3)`,
      [g, me, SECRET],
    );
  }
  await t.sql(
    `insert into public.study_members (group_id, graduate_id, status, joined_at) values ($1, $2, 'active', now())`,
    [groupShared, friend],
  );
  await t.sql(
    `insert into public.weekly_goals (graduate_id, week_start, code, custom_text) values ($1, current_date, 'custom', $2)`,
    [me, SECRET],
  );
  await t.sql(
    `insert into public.cheer_messages (graduate_id, counselor_id, occasion, target_key, body) values ($1, $2, 'interview', 'k', $3)`,
    [me, counselor, SECRET],
  );

  for (const m of [me, mentor])
    await t.sql(
      `insert into public.mentors (user_id, status, source, company_name, intro, review_note) values ($1, 'approved', 'invited', $2, $2, $2)`,
      [m, m === me ? SECRET : "가상회사"],
    );
  const request = async (mentorId: string, mentee: string, q: string) => {
    const id = await one(
      `insert into public.mentor_requests (mentor_id, mentee_id, topic, questions, status, expires_at)
       values ($1, $2, 'interview', array[$3, $3, $3], 'accepted', now() + interval '7 day') returning id`,
      [mentorId, mentee, q],
    );
    await t.sql(
      `insert into public.mentor_sessions (request_id, video_url, mentee_comment, mentor_comment)
       values ($1, 'https://example.test/v', $2, $3)`,
      [
        id,
        mentee === me ? SECRET : "상대 후기",
        mentorId === me ? SECRET : "상대 후기",
      ],
    );
    return id;
  };
  asMentee = await request(mentor, me, SECRET);
  asMentor = await request(me, friend, "상대 질문이에요");
  await t.sql(
    `insert into public.mentor_reports (request_id, reporter_id, source, reason, detail) values ($1, $2, 'conversation', 'other', $3)`,
    [asMentee, me, SECRET],
  );

  await t.sql(
    `insert into public.program_surveys (application_id, graduate_id, program_id, score, comment, public_consent)
     values ($1, $2, $3, 5, $4, true)`,
    [application, me, program, SECRET],
  );
  const checkin = await one(
    `insert into public.checkins (graduate_id, status, desired_jobs, mood, memo) values ($1, 'job_seeking', '{marketing}', 3, $2) returning id`,
    [me, SECRET],
  );
  await t.sql(
    `insert into public.crisis_signals (graduate_id, checkin_id, sources, matched_keywords, excerpt, after_hours)
     values ($1, $2, '{keyword}', array[$3], $3, false)`,
    [me, checkin, SECRET],
  );
  await t.sql(
    `insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, status, note, interview_eval)
     values ($1, $2, now() - interval '1 day', 'completed', $3, jsonb_build_object('comment', $3::text))`,
    [me, counselor, SECRET],
  );
  await t.sql(
    `insert into public.result_corrections (application_id, program_id, graduate_id, from_status, to_status, reason)
     values ($1, $2, $3, 'rejected', 'completed', $4)`,
    [application, program, me, SECRET],
  );
  await t.sql(
    `insert into public.penalties (graduate_id, reason, until, lifted_at, lift_reason) values ($1, 'no_show', now(), now(), $2)`,
    [me, SECRET],
  );
  await t.sql(
    `insert into public.employments (graduate_id, company, job_title, start_date, reject_reason) values ($1, '가상회사', '기획', current_date, $2)`,
    [me, SECRET],
  );
});
afterAll(() => t.close());

describe("탈퇴가 지우는 범위", () => {
  it("졸업생과 연결된 표는 모두 분류되어 있다", async () => {
    const rows = await t.sql<{ name: string }>(
      `select distinct r.relname as name
         from pg_constraint c join pg_class r on r.oid = c.conrelid
        where c.contype = 'f' and c.confrelid = 'public.graduates'::regclass order by 1`,
    );
    expect(rows.map((r) => r.name)).toEqual(Object.keys(TABLES).sort());
  });

  it("탈퇴하면 본인이 쓴 글이 DB 어디에도 남지 않는다", async () => {
    // 준비가 제대로 됐는지: 탈퇴 전에는 여러 표에 있다
    expect((await tablesWithSecret()).length).toBeGreaterThan(15);
    await t.asUser(me, `select public.delete_my_account()`);
    expect(await tablesWithSecret()).toEqual([]);
  });

  it("함께하던 스터디는 남은 사람이 이어받고, 혼자면 해산한다", async () => {
    const rows = await t.sql<{
      id: string;
      owner_id: string | null;
      status: string;
      name: string;
    }>(`select id, owner_id, status, name from public.study_groups`);
    expect(rows.find((g) => g.id === groupShared)).toMatchObject({
      owner_id: friend,
      status: "active",
      name: "가상 함께 스터디",
    });
    expect(rows.find((g) => g.id === groupAlone)).toMatchObject({
      owner_id: null,
      status: "disbanded",
    });
    const [m] = await t.sql<{ role: string }>(
      `select role from public.study_members where group_id = $1 and graduate_id = $2`,
      [groupShared, friend],
    );
    expect(m.role).toBe("owner");
  });

  it("열린 멘토링은 취소하고 상대에게 알린다. 상대가 쓴 글은 그대로 둔다", async () => {
    for (const [id, other] of [
      [asMentee, mentor],
      [asMentor, friend],
    ]) {
      const [q] = await t.sql<{ status: string }>(
        `select status from public.mentor_requests where id = $1`,
        [id],
      );
      expect(q.status).toBe("cancelled");
      const n = await t.sql(
        `select 1 from public.notifications where user_id = $1 and type = 'mentor_request_cancelled' and target_id = $2`,
        [other, `mentor_request:${id}`],
      );
      expect(n).toHaveLength(1);
    }
    const [s] = await t.sql<{ q: string[]; mentee_comment: string }>(
      `select q.questions as q, s.mentee_comment from public.mentor_requests q
         join public.mentor_sessions s on s.request_id = q.id where q.id = $1`,
      [asMentor],
    );
    expect(s.q[0]).toBe("상대 질문이에요");
    expect(s.mentee_comment).toBe("상대 후기");
  });

  it("통계에 쓰는 줄과 숫자는 남는다", async () => {
    const [r] = await t.sql<{ reviews: string[]; score: number }>(
      `select (select array_agg(status order by status) from public.review_requests where graduate_id = $1) as reviews,
              (select score from public.program_surveys where graduate_id = $1) as score`,
      [me],
    );
    expect(r).toEqual({ reviews: ["cancelled", "replied"], score: 5 });
  });
});
