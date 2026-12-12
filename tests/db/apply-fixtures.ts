import type { TestDb } from "./harness";
import { createStaff } from "./fixtures";

/**
 * 신청 엔진 테스트용 가상 데이터 만들기. 이름·학번·이메일은 모두 가짜다.
 * 프로그램은 운영 정책(오픈 7일 전 등록) 검사를 피하려고 소유자 권한 SQL로 바로 넣는다.
 */

let seq = 0;
const next = () => (seq += 1);

export type ApplyResult = {
  application_id: string;
  program_id: string;
  status: string;
  waitlist_no: number | null;
  applied_at: string;
  decided_at: string | null;
  confirm_due_at: string | null;
  confirmed_at: string | null;
  late_cancel: boolean;
  penalized?: boolean;
  reapply_allowed?: boolean;
};

export async function newGraduate(
  t: TestDb,
  opts: {
    dept?: string;
    degree?: "bachelor" | "master" | "doctor";
    gradDate?: string;
    approval?: "approved" | "pending" | "rejected";
  } = {},
): Promise<string> {
  const n = next();
  const id = await t.createAuthUser(`apply-g${n}@example.test`, {
    name: `가상 졸업생${n}`,
  });
  await t.sql(
    `insert into public.graduates (user_id, student_no, dept, degree, grad_date, status, approval_status)
     values ($1, $2, $3, $4, $5, 'active', $6)`,
    [
      id,
      `A${String(n).padStart(7, "0")}`,
      opts.dept ?? "가상학과",
      opts.degree ?? "bachelor",
      opts.gradDate ?? "2025-02-20",
      opts.approval ?? "approved",
    ],
  );
  return id;
}

export async function newGraduates(
  t: TestDb,
  count: number,
): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) ids.push(await newGraduate(t));
  return ids;
}

export async function newAdmin(t: TestDb): Promise<string> {
  const n = next();
  return createStaff(
    t,
    `apply-admin${n}@example.test`,
    "admin",
    `가상 관리자${n}`,
  );
}

export async function newCounselor(t: TestDb): Promise<string> {
  const n = next();
  return createStaff(
    t,
    `apply-c${n}@example.test`,
    "counselor",
    `가상 상담사${n}`,
  );
}

export type ProgramOpts = {
  type?: string;
  title?: string;
  selection: "first_come" | "selective" | "referral";
  capacity?: number;
  waitlistLimit?: number | null;
  /** now() 기준 간격 (예: "-1 hour", "+7 days") */
  opens?: string;
  closes?: string;
  starts?: string | null;
  ends?: string | null;
  wishOpens?: string | null;
  cancelDeadline?: string | null;
  confirmHours?: number;
  eligibility?: Record<string, unknown>;
  seriesId?: string | null;
};

export async function newProgram(t: TestDb, o: ProgramOpts): Promise<string> {
  const n = next();
  const iv = (v: string | null | undefined) => (v == null ? null : v);
  const [row] = await t.sql<{ id: string }>(
    `insert into public.programs
       (type, title, selection_type, capacity, waitlist_limit, apply_opens_at, apply_closes_at,
        starts_at, ends_at, wish_opens_at, cancel_deadline, confirm_hours, eligibility, series_id)
     values ($1, $2, $3, $4, $5, now() + $6::interval, now() + $7::interval,
             now() + $8::interval, now() + $9::interval, now() + $10::interval, now() + $11::interval,
             $12, $13, $14)
     returning id`,
    [
      o.type ?? (o.selection === "first_come" ? "camp" : "internship"),
      o.title ?? `가상 프로그램${n}`,
      o.selection,
      o.capacity ?? 30,
      o.waitlistLimit ?? null,
      o.opens ?? "-1 hour",
      o.closes ?? "+1 day",
      o.starts === undefined ? `+${10 + n * 10} days` : iv(o.starts),
      o.ends === undefined ? `+${11 + n * 10} days` : iv(o.ends),
      iv(o.wishOpens),
      iv(o.cancelDeadline),
      o.confirmHours ?? 48,
      JSON.stringify(o.eligibility ?? {}),
      o.seriesId ?? null,
    ],
  );
  return row.id;
}

export async function apply(
  t: TestDb,
  uid: string,
  programId: string,
): Promise<ApplyResult> {
  const [row] = await t.asUser<{ r: ApplyResult }>(
    uid,
    `select public.apply_to_program($1) as r`,
    [programId],
  );
  return row.r;
}

export async function cancel(
  t: TestDb,
  uid: string,
  applicationId: string,
): Promise<ApplyResult> {
  const [row] = await t.asUser<{ r: ApplyResult }>(
    uid,
    `select public.cancel_application($1) as r`,
    [applicationId],
  );
  return row.r;
}

export async function appStatus(t: TestDb, applicationId: string) {
  const [row] = await t.sql<{
    status: string;
    waitlist_no: number | null;
    late_cancel: boolean;
  }>(
    `select status, waitlist_no, late_cancel from public.applications where id = $1`,
    [applicationId],
  );
  return row;
}

export async function notificationsOf(t: TestDb, uid: string, type?: string) {
  return t.sql<{
    type: string;
    target_id: string;
    status: string;
    payload: Record<string, unknown>;
    scheduled_at: Date;
  }>(
    `select type, target_id, status, payload, scheduled_at from public.notifications
     where user_id = $1 and ($2::text is null or type = $2) order by created_at, scheduled_at`,
    [uid, type ?? null],
  );
}
