import type { TestDb } from "./harness";

/**
 * 권한 매트릭스 테스트용 가상 데이터. 이름·학번·이메일은 모두 가짜다.
 *
 * - gradA: 담당 상담사 c1, 프로그램 P1(운영 상담사 c2)에 신청
 * - gradB: 담당 상담사 c3, 프로그램 P2(운영 상담사 없음)에 신청
 * - c3는 gradA 기준으로 "다른 상담사"다.
 */
export type World = {
  admin: string;
  c1: string;
  c2: string;
  c3: string;
  gradA: string;
  gradB: string;
  p1: string;
  p2: string;
  appA: string;
  appB: string;
  sessionA: string;
  employmentA: string;
};

export async function setRole(
  t: TestDb,
  uid: string,
  role: "graduate" | "counselor" | "admin",
) {
  await t.sql(`update public.users set role = $2 where id = $1`, [uid, role]);
}

export async function createStaff(
  t: TestDb,
  email: string,
  role: "counselor" | "admin",
  name: string,
) {
  const id = await t.createAuthUser(email, { name });
  await setRole(t, id, role);
  return id;
}

export async function createGraduate(
  t: TestDb,
  opts: {
    email: string;
    name: string;
    studentNo: string;
    dept: string;
    counselorId: string | null;
  },
) {
  const id = await t.createAuthUser(opts.email, { name: opts.name });
  await t.sql(
    `insert into public.graduates (user_id, student_no, dept, degree, grad_date, phone, counselor_id, status, consent_optional)
     values ($1, $2, $3, 'bachelor', '2025-02-20', '010-0000-0000', $4, 'active', '{"mood_share": true}')`,
    [id, opts.studentNo, opts.dept, opts.counselorId],
  );
  return id;
}

export async function seedWorld(t: TestDb): Promise<World> {
  const admin = await createStaff(
    t,
    "admin@example.test",
    "admin",
    "관리자 가나",
  );
  const c1 = await createStaff(
    t,
    "c1@example.test",
    "counselor",
    "상담사 하나",
  );
  const c2 = await createStaff(
    t,
    "c2@example.test",
    "counselor",
    "상담사 두리",
  );
  const c3 = await createStaff(
    t,
    "c3@example.test",
    "counselor",
    "상담사 세찌",
  );

  const gradA = await createGraduate(t, {
    email: "grad-a@example.test",
    name: "테스트 졸업생A",
    studentNo: "T0000001",
    dept: "가상학과",
    counselorId: c1,
  });
  const gradB = await createGraduate(t, {
    email: "grad-b@example.test",
    name: "테스트 졸업생B",
    studentNo: "T0000002",
    dept: "다른가상학과",
    counselorId: c3,
  });

  await t.sql(
    `insert into public.checkins (graduate_id, status, desired_jobs, desired_region, stage, needs, mood, memo)
     values ($1, 'job_seeking', '{marketing}', 'any', 'documents', '{document_review}', 2, '메모A'),
            ($2, 'resting', '{design}', 'capital', 'exploring', '{counseling}', 4, '메모B')`,
    [gradA, gradB],
  );
  await t.sql(
    `insert into public.risk_scores (graduate_id, score, level, reasons)
     values ($1, 6, 'urgent', '["mood_low","no_counseling","unemployed_6m"]'),
            ($2, 3, 'caution', '["resting","no_counseling"]')`,
    [gradA, gradB],
  );

  const [{ id: p1 }] = await t.sql<{ id: string }>(
    `insert into public.programs (type, title, org_name, job_tags, selection_type, capacity, apply_opens_at, apply_closes_at)
     values ('internship', '가상 인턴십', '가상회사', '{marketing}', 'selective', 2, now() - interval '1 day', now() + interval '1 day')
     returning id`,
  );
  const [{ id: p2 }] = await t.sql<{ id: string }>(
    `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
     values ('camp', '가상 캠프', 'first_come', 30, now() - interval '1 day', now() + interval '1 day')
     returning id`,
  );
  await t.sql(
    `insert into public.program_operators (program_id, counselor_id) values ($1, $2)`,
    [p1, c2],
  );

  await t.sql(
    `insert into public.wishlists (graduate_id, program_id) values ($1, $3), ($2, $3)`,
    [gradA, gradB, p1],
  );
  const [{ id: appA }] = await t.sql<{ id: string }>(
    `insert into public.applications (program_id, graduate_id, status, score, score_detail)
     values ($1, $2, 'submitted', 70, '{"job_match": 40, "eligibility": 20, "unemployed_period": 10}')
     returning id`,
    [p1, gradA],
  );
  const [{ id: appB }] = await t.sql<{ id: string }>(
    `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'confirmed') returning id`,
    [p2, gradB],
  );
  await t.sql(
    `insert into public.application_events (application_id, from_status, to_status, actor_id)
     values ($1, null, 'submitted', $3), ($2, null, 'confirmed', $4)`,
    [appA, appB, gradA, gradB],
  );

  const [{ id: sessionA }] = await t.sql<{ id: string }>(
    `insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, channel, kind, status, question, note, ai_summary, next_action)
     values ($1, $2, now() - interval '2 day', 'phone', 'career', 'completed', '서류 준비', '상담 메모A', '{"summary":["요약"]}', '다음 행동')
     returning id`,
    [gradA, c1],
  );
  await t.sql(
    `insert into public.contacts (graduate_id, counselor_id, channel, result)
     values ($1, $2, 'phone', 'reached'), ($3, $4, 'email', 'no_answer')`,
    [gradA, c1, gradB, c3],
  );
  const [{ id: employmentA }] = await t.sql<{ id: string }>(
    `insert into public.employments (graduate_id, company, job_title, start_date)
     values ($1, '가상회사', '마케터', '2027-03-02') returning id`,
    [gradA],
  );
  await t.sql(
    `insert into public.job_postings (company, title, tags) values ('가상기업', '가상 공고', '{marketing}')`,
  );

  return {
    admin,
    c1,
    c2,
    c3,
    gradA,
    gradB,
    p1,
    p2,
    appA,
    appB,
    sessionA,
    employmentA,
  };
}
