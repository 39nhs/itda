import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { deleteAccountWith } from "@/lib/security/delete-account";
import { createGraduate, createStaff } from "./fixtures";
import { errorOf } from "./graduate-helpers";
import { createTestDb, type TestDb } from "./harness";
import { userRpc } from "./rpc-adapter";

/**
 * 탈퇴 (설계서 "예외 상황 > 탈퇴 요청"): 개인 식별 정보 즉시 삭제, 통계용 집계는 익명으로 유지,
 * 진행 중 신청은 취소 처리. purge_expired_data와 같은 파기(anonymize_graduates)를 쓴다.
 */
describe("delete_my_account", () => {
  let t: TestDb;
  let counselor: string;
  let me: string;
  let waiting: string;
  let keep: string;
  let seatProgram: string;
  let submitProgram: string;
  let pastProgram: string;
  let session: string;
  let slot: string;
  let result: Record<string, unknown>;

  beforeAll(async () => {
    t = await createTestDb();
    counselor = await createStaff(
      t,
      "del-c@example.test",
      "counselor",
      "상담사 탈퇴",
    );
    me = await createGraduate(t, {
      email: "del-me@example.test",
      name: "테스트 탈퇴",
      studentNo: "D0000001",
      dept: "가상학과",
      counselorId: counselor,
    });
    waiting = await createGraduate(t, {
      email: "del-w@example.test",
      name: "테스트 대기",
      studentNo: "D0000002",
      dept: "가상학과",
      counselorId: counselor,
    });
    keep = await createGraduate(t, {
      email: "del-k@example.test",
      name: "테스트 남음",
      studentNo: "D0000003",
      dept: "가상학과",
      counselorId: counselor,
    });

    await t.sql(
      `insert into public.graduate_roster (student_no, name, birth, dept, grad_date, registered_at)
       values ('D0000001', '테스트 탈퇴', '2000-01-01', '가상학과', '2025-02-20', now())`,
    );
    const mk = async (title: string, capacity: number, starts: string) =>
      (
        await t.sql<{ id: string }>(
          `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at, starts_at)
           values ('camp', $1, 'first_come', $2, now() - interval '2 day', now() + interval '1 day', $3::timestamptz) returning id`,
          [title, capacity, starts],
        )
      )[0].id;
    seatProgram = await mk(
      "가상 정원1",
      1,
      new Date(Date.now() + 30 * 86_400_000).toISOString(),
    );
    submitProgram = await mk(
      "가상 접수",
      10,
      new Date(Date.now() + 30 * 86_400_000).toISOString(),
    );
    pastProgram = await mk(
      "가상 지난",
      10,
      new Date(Date.now() - 30 * 86_400_000).toISOString(),
    );

    await t.sql(
      `insert into public.applications (program_id, graduate_id, status, confirmed_at) values ($1, $2, 'confirmed', now())`,
      [seatProgram, me],
    );
    await t.sql(
      `insert into public.applications (program_id, graduate_id, status, waitlist_no) values ($1, $2, 'waitlisted', 1)`,
      [seatProgram, waiting],
    );
    await t.sql(
      `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'submitted')`,
      [submitProgram, me],
    );
    await t.sql(
      `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'completed')`,
      [pastProgram, me],
    );
    await t.sql(
      `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'submitted')`,
      [submitProgram, keep],
    );
    await t.sql(
      `insert into public.wishlists (graduate_id, program_id) values ($1, $2)`,
      [me, submitProgram],
    );

    await t.sql(
      `insert into public.checkins (graduate_id, status, desired_jobs, mood, memo) values ($1, 'job_seeking', '{marketing}', 3, '자유 메모')`,
      [me],
    );
    [{ id: session }] = await t.sql<{ id: string }>(
      `insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, channel, status, question)
       values ($1, $2, now() + interval '3 day', 'phone', 'booked', '질문') returning id`,
      [me, counselor],
    );
    [{ id: slot }] = await t.sql<{ id: string }>(
      `insert into public.counselor_slots (counselor_id, starts_at, ends_at, channel, booked_session_id)
       values ($1, now() + interval '3 day', now() + interval '3 day 30 minutes', 'phone', $2) returning id`,
      [counselor, session],
    );
    await t.sql(
      `insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, status, note)
       values ($1, $2, now() - interval '10 day', 'completed', '상담 메모')`,
      [me, counselor],
    );
    await t.sql(
      `insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at) values ($1, $2, 'next_contact', now() + interval '1 day')`,
      [counselor, me],
    );
    await t.sql(
      `insert into public.employments (graduate_id, company, job_title, start_date, proof_file_url)
       values ($1, '가상회사', '기획', '2027-01-02', $2)`,
      [me, `${me}/employment/0f0e0d0c-0b0a-4909-8807-060504030201.pdf`],
    );

    [{ r: result }] = await t.asUser<{ r: Record<string, unknown> }>(
      me,
      `select public.delete_my_account() as r`,
    );
  });
  afterAll(() => t.close());

  it("결과: 진행 중 신청 2건, 앞으로의 상담 1건을 취소했다", () => {
    expect(result).toEqual({
      deleted: true,
      already_deleted: false,
      cancelled_applications: 2,
      cancelled_sessions: 1,
    });
  });

  it("진행 중 신청은 취소(사유 account_deleted)하고, 끝난 신청은 그대로 둔다", async () => {
    const apps = await t.sql<{ program_id: string; status: string }>(
      `select program_id, status from public.applications where graduate_id = $1`,
      [me],
    );
    const byProgram = Object.fromEntries(
      apps.map((a) => [a.program_id, a.status]),
    );
    expect(byProgram).toEqual({
      [seatProgram]: "cancelled",
      [submitProgram]: "cancelled",
      [pastProgram]: "completed",
    });
    const ev = await t.sql<{ reason: string }>(
      `select e.reason from public.application_events e join public.applications a on a.id = e.application_id
        where a.graduate_id = $1 and e.to_status = 'cancelled'`,
      [me],
    );
    expect(ev.map((e) => e.reason)).toEqual([
      "account_deleted",
      "account_deleted",
    ]);
  });

  it("비게 된 자리에 대기자를 올린다", async () => {
    const [w] = await t.sql<{ status: string }>(
      `select status from public.applications where graduate_id = $1`,
      [waiting],
    );
    expect(w.status).not.toBe("waitlisted");
  });

  it("앞으로의 상담 예약을 취소하고 슬롯을 비우고, 담당 상담사에게 알린다", async () => {
    const [s] = await t.sql<{ status: string; cancelled_by: string | null }>(
      `select status, cancelled_by from public.counseling_sessions where id = $1`,
      [session],
    );
    expect(s.status).toBe("cancelled");
    const [sl] = await t.sql<{ booked_session_id: string | null }>(
      `select booked_session_id from public.counselor_slots where id = $1`,
      [slot],
    );
    expect(sl.booked_session_id).toBeNull();
    const n = await t.sql(
      `select 1 from public.notifications where user_id = $1 and type = 'counseling_cancelled_staff'`,
      [counselor],
    );
    expect(n).toHaveLength(1);
  });

  it("개인 식별 정보를 지운다 (이름·이메일·학번·연락처·명단 행·자유 입력·증빙 경로·로그인 이메일)", async () => {
    const [g] = await t.sql<Record<string, unknown>>(
      `select g.student_no, g.phone, g.status, u.email, u.name, u.is_active
         from public.graduates g join public.users u on u.id = g.user_id where g.user_id = $1`,
      [me],
    );
    expect(g).toMatchObject({
      phone: null,
      email: null,
      name: null,
      is_active: false,
      status: "closed",
    });
    expect(g.student_no).toMatch(/^purged:/);
    expect(
      await t.sql(
        `select 1 from public.graduate_roster where student_no = 'D0000001'`,
      ),
    ).toEqual([]);
    const [c] = await t.sql<{ memo: string | null }>(
      `select memo from public.checkins where graduate_id = $1`,
      [me],
    );
    expect(c.memo).toBeNull();
    const notes = await t.sql<{ note: string | null; question: string | null }>(
      `select note, question from public.counseling_sessions where graduate_id = $1`,
      [me],
    );
    expect(notes.every((n) => n.note === null && n.question === null)).toBe(
      true,
    );
    const [e] = await t.sql<{ proof_file_url: string | null }>(
      `select proof_file_url from public.employments where graduate_id = $1`,
      [me],
    );
    expect(e.proof_file_url).toBeNull();
    const [au] = await t.sql<{
      email: string | null;
      raw_user_meta_data: object;
    }>(`select email, raw_user_meta_data from auth.users where id = $1`, [me]);
    expect(au).toEqual({ email: null, raw_user_meta_data: {} });
    expect(
      await t.sql(`select 1 from public.notifications where user_id = $1`, [
        me,
      ]),
    ).toEqual([]);
    expect(
      await t.sql(`select 1 from public.wishlists where graduate_id = $1`, [
        me,
      ]),
    ).toEqual([]);
    expect(
      await t.sql(
        `select 1 from public.counselor_tasks where graduate_id = $1 and done_at is null`,
        [me],
      ),
    ).toEqual([]);
  });

  it("통계용 값(학과, 체크인 선택 답, 신청·취업 기록)은 익명으로 남는다", async () => {
    const [g] = await t.sql<{ dept: string }>(
      `select dept from public.graduates where user_id = $1`,
      [me],
    );
    expect(g.dept).toBe("가상학과");
    const [c] = await t.sql<{
      status: string;
      mood: number;
      desired_jobs: string[];
    }>(
      `select status, mood, desired_jobs from public.checkins where graduate_id = $1`,
      [me],
    );
    expect(c).toEqual({
      status: "job_seeking",
      mood: 3,
      desired_jobs: ["marketing"],
    });
    expect(
      await t.sql(`select 1 from public.applications where graduate_id = $1`, [
        me,
      ]),
    ).toHaveLength(3);
    const [e] = await t.sql<{ company: string }>(
      `select company from public.employments where graduate_id = $1`,
      [me],
    );
    expect(e.company).toBe("가상회사");
  });

  it("감사 로그(account_deleted)를 남긴다", async () => {
    const logs = await t.sql<{
      actor_id: string;
      target_id: string;
      detail: Record<string, unknown>;
    }>(
      `select actor_id, target_id, detail from public.audit_logs where action = 'account_deleted'`,
    );
    expect(logs).toEqual([
      {
        actor_id: me,
        target_id: me,
        detail: {
          cancelled_applications: 2,
          cancelled_sessions: 1,
          auth_error: null,
        },
      },
    ]);
  });

  it("다른 졸업생은 그대로다", async () => {
    const [k] = await t.sql<{ student_no: string; phone: string }>(
      `select student_no, phone from public.graduates where user_id = $1`,
      [keep],
    );
    expect(k).toEqual({ student_no: "D0000003", phone: "010-0000-0000" });
    const [a] = await t.sql<{ status: string }>(
      `select status from public.applications where graduate_id = $1`,
      [keep],
    );
    expect(a.status).toBe("submitted");
  });

  it("다시 불러도 같은 결과다 (멱등)", async () => {
    const [{ r }] = await t.asUser<{ r: Record<string, unknown> }>(
      me,
      `select public.delete_my_account() as r`,
    );
    expect(r).toEqual({
      deleted: true,
      already_deleted: true,
      cancelled_applications: 0,
      cancelled_sessions: 0,
    });
    expect(
      await t.sql(
        `select 1 from public.audit_logs where action = 'account_deleted'`,
      ),
    ).toHaveLength(1);
  });

  it("졸업생 정보를 만들기 전(가입 2단계 전)의 계정도 탈퇴된다", async () => {
    const u = await t.createAuthUser("del-new@example.test", {
      name: "가입 중",
    });
    const [{ r }] = await t.asUser<{ r: Record<string, unknown> }>(
      u,
      `select public.delete_my_account() as r`,
    );
    expect(r).toMatchObject({ deleted: true, already_deleted: false });
    const [row] = await t.sql<Record<string, unknown>>(
      `select email, name, is_active from public.users where id = $1`,
      [u],
    );
    expect(row).toEqual({ email: null, name: null, is_active: false });
    const [{ r: again }] = await t.asUser<{ r: Record<string, unknown> }>(
      u,
      `select public.delete_my_account() as r`,
    );
    expect(again).toMatchObject({ already_deleted: true });
  });

  it("상담사·관리자는 forbidden(관리자가 deactivate_user로 끈다), 로그인 전에는 부를 수 없다", async () => {
    expect(
      (await errorOf(t.asUser(counselor, `select public.delete_my_account()`)))
        .message,
    ).toBe("forbidden");
    await expect(t.asAnon(`select public.delete_my_account()`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it("purge_expired_data는 같은 파기를 쓰고, 이미 탈퇴로 파기한 졸업생은 다시 세지 않는다", async () => {
    const [{ n }] = await t.asService<{ n: number }>(
      `select public.purge_expired_data() as n`,
    );
    expect(n).toBe(0);
  });
});

describe("lib/security/delete-account (서버 액션 순서)", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(() => t.close());

  it("RPC → 증빙 파일 삭제 → auth 사용자 soft delete → 세션 쿠키 삭제 순서로 한다", async () => {
    const me = await createGraduate(t, {
      email: "del2@example.test",
      name: "테스트 탈퇴2",
      studentNo: "D0000010",
      dept: "가상학과",
      counselorId: null,
    });
    const calls: string[] = [];
    const r = await deleteAccountWith({
      userId: me,
      user: userRpc(t, me),
      listFolder: async (prefix) => {
        calls.push(`list:${prefix.split("/").slice(1).join("/") || "."}`);
        const tree: Record<
          string,
          Array<{ name: string; isFolder: boolean }>
        > = {
          [me]: [
            { name: "employment", isFolder: true },
            { name: "appeals", isFolder: true },
            { name: "loose.pdf", isFolder: false },
          ],
          [`${me}/employment`]: [{ name: "a.pdf", isFolder: false }],
          [`${me}/appeals`]: [{ name: "b.jpg", isFolder: false }],
        };
        return tree[prefix] ?? [];
      },
      removeFiles: async (paths) => {
        calls.push(`remove:${paths.length}`);
        expect(paths).toEqual([
          `${me}/employment/a.pdf`,
          `${me}/appeals/b.jpg`,
          `${me}/loose.pdf`,
        ]);
        return { error: null };
      },
      deleteAuthUser: async (id) => {
        calls.push(`auth:${id === me}`);
        return { error: null };
      },
      signOutLocal: async () => {
        calls.push("signout");
      },
    });
    expect(r).toEqual({
      ok: true,
      alreadyDeleted: false,
      cancelledApplications: 0,
      cancelledSessions: 0,
      removedFiles: 3,
    });
    expect(calls).toEqual([
      "list:.",
      "list:employment",
      "list:appeals",
      "remove:3",
      "auth:true",
      "signout",
    ]);
    const [u] = await t.sql<{ is_active: boolean }>(
      `select is_active from public.users where id = $1`,
      [me],
    );
    expect(u.is_active).toBe(false);
  });

  it("auth 사용자 삭제가 실패하면 단계와 함께 실패를 돌려주고, 다시 부르면 남은 단계를 한다", async () => {
    const me = await createGraduate(t, {
      email: "del3@example.test",
      name: "테스트 탈퇴3",
      studentNo: "D0000011",
      dept: "가상학과",
      counselorId: null,
    });
    const base = {
      userId: me,
      user: userRpc(t, me),
      listFolder: async () => [],
      removeFiles: async () => ({ error: null }),
      signOutLocal: async () => {},
    };
    const fail = await deleteAccountWith({
      ...base,
      deleteAuthUser: async () => ({ error: "network" }),
    });
    expect(fail).toEqual({
      ok: false,
      code: "auth_error",
      detail: "network",
      step: "auth_user",
    });
    const retry = await deleteAccountWith({
      ...base,
      deleteAuthUser: async () => ({ error: null }),
    });
    expect(retry).toMatchObject({ ok: true, alreadyDeleted: true });
  });

  it("상담사가 부르면 RPC 단계에서 forbidden", async () => {
    const c = await createStaff(
      t,
      "del-c2@example.test",
      "counselor",
      "상담사 둘",
    );
    const r = await deleteAccountWith({
      userId: c,
      user: userRpc(t, c),
      listFolder: async () => [],
      removeFiles: async () => ({ error: null }),
      deleteAuthUser: async () => ({ error: null }),
      signOutLocal: async () => {},
    });
    expect(r).toEqual({
      ok: false,
      code: "forbidden",
      detail: null,
      step: "rpc",
    });
  });
});
