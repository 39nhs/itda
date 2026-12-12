import type { TestDb } from "./harness";

/**
 * 선발 테스트(E12)용 가상 데이터 도우미. 이름·학번·이메일은 모두 가짜다.
 * 테스트 행은 소유자 권한(t.sql)으로 직접 넣는다.
 */

let seq = 0;
const next = () => ++seq;

export async function makeStaff(t: TestDb, role: "counselor" | "admin") {
  const n = next();
  const id = await t.createAuthUser(`sel-staff-${n}@example.test`, {
    name: `상담사 ${n}`,
  });
  await t.sql(`update public.users set role = $2 where id = $1`, [id, role]);
  return id;
}

export async function makeGrad(
  t: TestDb,
  opts: {
    grad?: string;
    degree?: string;
    dept?: string;
    status?: string;
    counselorId?: string | null;
  } = {},
) {
  const n = next();
  const id = await t.createAuthUser(`sel-grad-${n}@example.test`, {
    name: `테스트 졸업생 ${n}`,
  });
  await t.sql(
    `insert into public.graduates (user_id, student_no, dept, degree, grad_date, status, counselor_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      `S${String(n).padStart(7, "0")}`,
      opts.dept ?? "경영학과",
      opts.degree ?? "bachelor",
      opts.grad ?? "2025-02-20",
      opts.status ?? "active",
      opts.counselorId ?? null,
    ],
  );
  return id;
}

export async function makeProgram(
  t: TestDb,
  opts: {
    selectionType?: "selective" | "referral" | "first_come";
    capacity?: number;
    waitlistLimit?: number | null;
    jobTags?: string[];
    eligibility?: Record<string, unknown>;
    opens: Date | string;
    closes: Date | string;
    starts?: Date | string | null;
    ends?: Date | string | null;
    confirmHours?: number;
    operator?: string;
  },
) {
  const n = next();
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.programs (type, title, job_tags, selection_type, capacity, waitlist_limit,
       apply_opens_at, apply_closes_at, starts_at, ends_at, confirm_hours, eligibility)
     values ('internship', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     returning id`,
    [
      `가상 프로그램 ${n}`,
      opts.jobTags ?? [],
      opts.selectionType ?? "selective",
      opts.capacity ?? 10,
      opts.waitlistLimit ?? null,
      opts.opens,
      opts.closes,
      opts.starts ?? null,
      opts.ends ?? null,
      opts.confirmHours ?? 48,
      JSON.stringify(opts.eligibility ?? {}),
    ],
  );
  if (opts.operator) {
    await t.sql(
      `insert into public.program_operators (program_id, counselor_id) values ($1, $2)`,
      [id, opts.operator],
    );
  }
  return id;
}

export async function makeApplication(
  t: TestDb,
  programId: string,
  graduateId: string,
  opts: { status?: string; appliedAt?: Date | string } = {},
) {
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.applications (program_id, graduate_id, status, applied_at)
     values ($1, $2, $3, coalesce($4::timestamptz, now())) returning id`,
    [programId, graduateId, opts.status ?? "submitted", opts.appliedAt ?? null],
  );
  return id;
}

/** RPC 하나를 부르고 jsonb 결과를 돌려준다 */
export async function rpc<T = Record<string, unknown>>(
  t: TestDb,
  uid: string,
  call: string,
  params: unknown[] = [],
): Promise<T> {
  const [row] = await t.asUser<{ r: T }>(uid, `select ${call} as r`, params);
  return row.r;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
export const daysFromNow = (d: number) => new Date(Date.now() + d * DAY_MS);
