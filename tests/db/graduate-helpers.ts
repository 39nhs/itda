import type { TestDb } from "./harness";

/**
 * 졸업생 백엔드 테스트(checkin·risk·recommend·lifecycle·crisis)가 함께 쓰는 가상 데이터 도우미.
 * 이름·학번·이메일은 모두 가짜다.
 */

let seq = 0;
const next = () => (seq += 1);

export async function makeStaff(
  t: TestDb,
  role: "counselor" | "admin",
  name = `${role}-${next()}`,
): Promise<string> {
  const id = await t.createAuthUser(`${name}-${next()}@example.test`, { name });
  await t.sql(`update public.users set role = $2 where id = $1`, [id, role]);
  return id;
}

export interface GraduateOpts {
  dept?: string | null;
  gradDate?: string | null;
  status?: string;
  counselorId?: string | null;
  consentAt?: string | null;
  degree?: string | null;
}

/** 졸업생 계정 + graduates 행. 기본은 활동 중, 담당 없음, 2025-02-20 졸업 */
export async function makeGraduate(
  t: TestDb,
  opts: GraduateOpts = {},
): Promise<string> {
  const n = next();
  const id = await t.createAuthUser(`grad-${n}@example.test`, {
    name: `테스트 졸업생${n}`,
  });
  await t.sql(
    `insert into public.graduates (user_id, student_no, dept, degree, grad_date, phone, counselor_id, status, consent_at, consent_optional)
     values ($1, $2, $3, $4, $5, '010-0000-0000', $6, $7, $8, '{"mood_share": true}')`,
    [
      id,
      `T9${String(n).padStart(6, "0")}`,
      opts.dept === undefined ? "가상학과" : opts.dept,
      opts.degree === undefined ? "bachelor" : opts.degree,
      opts.gradDate === undefined ? "2025-02-20" : opts.gradDate,
      opts.counselorId ?? null,
      opts.status ?? "active",
      opts.consentAt ?? null,
    ],
  );
  return id;
}

export interface CheckinOpts {
  status?: string;
  desired_jobs?: string[];
  desired_region?: string | null;
  desired_employment_type?: string | null;
  stage?: string | null;
  needs?: string[];
  mood?: number | null;
  memo?: string | null;
  created_at?: string;
}

/** checkins에 직접 한 줄 (시각을 정해 넣을 때) */
export async function insertCheckin(
  t: TestDb,
  graduateId: string,
  o: CheckinOpts = {},
) {
  await t.sql(
    `insert into public.checkins (graduate_id, status, desired_jobs, desired_region, desired_employment_type, stage, needs, mood, memo, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10::timestamptz, now()))`,
    [
      graduateId,
      o.status ?? "job_seeking",
      o.desired_jobs ?? [],
      o.desired_region ?? null,
      o.desired_employment_type ?? null,
      o.stage ?? null,
      o.needs ?? [],
      o.mood === undefined ? 4 : o.mood,
      o.memo ?? null,
      o.created_at ?? null,
    ],
  );
}

/** 첫 체크인에 필요한 프로필 확인 */
export const PROFILE = {
  dept: "가상학과",
  degree: "bachelor",
  grad_date: "2025-02-20",
  phone: "010-1234-5678",
  contact_channel: "email",
  contact_time: "afternoon",
};

/** 체크인 답 기본값 (구직 중, 마음 4) */
export function answers(over: Record<string, unknown> = {}) {
  return {
    status: "job_seeking",
    desired_jobs: ["marketing"],
    desired_region: "daegu_gyeongbuk",
    desired_employment_type: "intern",
    stage: "documents",
    needs: ["document_review"],
    mood: 4,
    memo: null,
    ...over,
  };
}

export type CheckinResult = {
  checkin_id: string;
  created_at: string;
  first_checkin: boolean;
  duplicate: boolean;
  graduate_status: string;
  status_changes: { from: string; to: string }[];
  next_step: string | null;
  next_checkin_at: string | null;
  recommendation_count: number;
  show_help_card: boolean;
  show_counseling_prompt: boolean;
  help_contacts: { name: string; phone: string | null }[] | null;
  after_hours: boolean;
  profile_mismatch: string[];
};

export async function submit(
  t: TestDb,
  uid: string,
  a: Record<string, unknown>,
): Promise<CheckinResult> {
  const [row] = await t.asUser<{ r: CheckinResult }>(
    uid,
    `select public.submit_checkin($1::jsonb) as r`,
    [JSON.stringify(a)],
  );
  return row.r;
}

/** 오류 메시지와 detail을 함께 확인하기 위한 도우미 */
export async function errorOf(
  p: Promise<unknown>,
): Promise<{ message: string; detail?: string }> {
  try {
    await p;
  } catch (e) {
    const err = e as { message: string; detail?: string };
    return { message: err.message, detail: err.detail };
  }
  throw new Error("오류가 나지 않았다");
}
