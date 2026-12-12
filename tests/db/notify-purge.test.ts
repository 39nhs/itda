import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGraduate } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/**
 * purge_expired_data (설계서 "개인정보와 보안 > 파기"): 탈퇴하면 즉시, 취업 확인 또는 마지막 접속 후 3년이 지나면
 * 개인 식별 정보를 지우고 통계용 집계만 남긴다.
 */
describe("purge_expired_data", () => {
  let t: TestDb;
  let oldGrad: string; // 마지막 활동 3년 넘음
  let recentLogin: string; // 체크인은 오래됐지만 최근 접속
  let employedRecent: string; // 취업 확인이 3년 안
  let withdrawn: string; // 탈퇴(비활성)
  let active: string;
  const NOW = "2030-03-01 00:00:00+00";
  let purged = 0;

  beforeAll(async () => {
    t = await createTestDb();
    const mk = (n: number) =>
      createGraduate(t, {
        email: `purge-${n}@example.test`,
        name: `테스트 파기${n}`,
        studentNo: `P000000${n}`,
        dept: "가상학과",
        counselorId: null,
      });
    oldGrad = await mk(1);
    recentLogin = await mk(2);
    employedRecent = await mk(3);
    withdrawn = await mk(4);
    active = await mk(5);

    // 모든 계정을 2026년에 가입한 것으로
    await t.sql(`update public.users set created_at = '2026-01-01'`);
    await t.sql(`update auth.users set last_sign_in_at = '2026-06-01'`);

    for (const uid of [
      oldGrad,
      recentLogin,
      employedRecent,
      withdrawn,
      active,
    ]) {
      await t.sql(
        `insert into public.checkins (graduate_id, status, mood, memo, created_at)
         values ($1, 'job_seeking', 3, '자유 메모', '2026-06-01')`,
        [uid],
      );
    }
    await t.sql(
      `update auth.users set last_sign_in_at = '2029-12-01' where id = $1`,
      [recentLogin],
    );
    await t.sql(
      `insert into public.employments (graduate_id, company, job_title, verified_at, proof_file_url)
       values ($1, '가상회사', '기획', '2027-06-01', 'proof/a.pdf'), ($2, '가상회사', '기획', '2026-06-01', 'proof/b.pdf')`,
      [employedRecent, oldGrad],
    );
    await t.sql(
      `insert into public.checkins (graduate_id, status, created_at) values ($1, 'job_seeking', '2029-11-01')`,
      [active],
    );
    await t.sql(`update public.users set is_active = false where id = $1`, [
      withdrawn,
    ]);

    await t.sql(
      `insert into public.counseling_sessions (graduate_id, status, note, question, next_action)
       values ($1, 'completed', '상담 메모', '질문', '다음 행동')`,
      [oldGrad],
    );
    await t.sql(
      `insert into public.checkin_drafts (graduate_id, answers) values ($1, '{"memo": "임시"}')`,
      [oldGrad],
    );
    await t.sql(
      `select public.enqueue_notification($1, 'application_result', 'x', '{"name": "테스트 파기1"}')`,
      [oldGrad],
    );
    await t.sql(
      `insert into public.notification_prefs (user_id, type, enabled) values ($1, 'all', false)`,
      [oldGrad],
    );
    await t.sql(
      `insert into public.graduate_roster (student_no, name, birth, dept, grad_date, email, registered_at, imported_at)
       values ('P0000001', '테스트 파기1', '2000-01-01', '가상학과', '2025-02-20', 'purge-1@example.test', '2026-01-01', '2026-01-01'),
              ('P0000099', '미가입 오래됨', '2000-01-01', '가상학과', '2025-02-20', null, null, '2026-01-01'),
              ('P0000098', '미가입 최근', '2000-01-01', '가상학과', '2025-02-20', null, null, '2029-01-01')`,
    );
    await t.sql(
      `insert into public.ai_calls (user_id, purpose) values ($1, 'recommendation_reason')`,
      [oldGrad],
    );

    purged = (
      await t.asService<{ n: number }>(
        `select public.purge_expired_data($1) as n`,
        [NOW],
      )
    )[0].n;
  });
  afterAll(() => t.close());

  const grad = async (uid: string) =>
    (
      await t.sql<{
        student_no: string;
        phone: string | null;
        status: string;
        dept: string;
        email: string | null;
        name: string | null;
      }>(
        `select g.student_no, g.phone, g.status, g.dept, u.email, u.name
           from public.graduates g join public.users u on u.id = g.user_id where g.user_id = $1`,
        [uid],
      )
    )[0];

  it("마지막 활동 3년이 지난 졸업생과 탈퇴한 졸업생만 파기한다", async () => {
    expect(purged).toBe(2);
    expect((await grad(oldGrad)).student_no).toMatch(/^purged:/);
    expect((await grad(withdrawn)).student_no).toMatch(/^purged:/);
    // 최근 접속, 3년 안의 취업 확인, 최근 체크인은 남긴다
    expect((await grad(recentLogin)).student_no).toBe("P0000002");
    expect((await grad(employedRecent)).student_no).toBe("P0000003");
    expect((await grad(active)).student_no).toBe("P0000005");
  });

  it("이름·이메일·학번·연락처와 자유 입력을 지운다", async () => {
    const g = await grad(oldGrad);
    expect(g).toMatchObject({
      phone: null,
      email: null,
      name: null,
      status: "closed",
    });
    const [au] = await t.sql<{
      email: string | null;
      raw_user_meta_data: object;
    }>(`select email, raw_user_meta_data from auth.users where id = $1`, [
      oldGrad,
    ]);
    expect(au).toEqual({ email: null, raw_user_meta_data: {} });
    const [c] = await t.sql<{ memo: string | null }>(
      `select memo from public.checkins where graduate_id = $1`,
      [oldGrad],
    );
    expect(c.memo).toBeNull();
    const [s] = await t.sql<{ note: string | null; question: string | null }>(
      `select note, question from public.counseling_sessions where graduate_id = $1`,
      [oldGrad],
    );
    expect(s).toEqual({ note: null, question: null });
    const [e] = await t.sql<{ proof_file_url: string | null }>(
      `select proof_file_url from public.employments where graduate_id = $1`,
      [oldGrad],
    );
    expect(e.proof_file_url).toBeNull();
    expect(
      await t.sql(
        `select 1 from public.checkin_drafts where graduate_id = $1`,
        [oldGrad],
      ),
    ).toHaveLength(0);
    expect(
      await t.sql(`select 1 from public.notifications where user_id = $1`, [
        oldGrad,
      ]),
    ).toHaveLength(0);
    expect(
      await t.sql(
        `select 1 from public.notification_prefs where user_id = $1`,
        [oldGrad],
      ),
    ).toHaveLength(0);
    expect(
      await t.sql(`select 1 from public.ai_calls where user_id = $1`, [
        oldGrad,
      ]),
    ).toHaveLength(0);
  });

  it("통계용 값(학과, 체크인 선택 답, 취업 회사)은 남긴다", async () => {
    expect((await grad(oldGrad)).dept).toBe("가상학과");
    const [c] = await t.sql<{ status: string; mood: number }>(
      `select status, mood from public.checkins where graduate_id = $1`,
      [oldGrad],
    );
    expect(c).toEqual({ status: "job_seeking", mood: 3 });
    const [e] = await t.sql<{ company: string }>(
      `select company from public.employments where graduate_id = $1`,
      [oldGrad],
    );
    expect(e.company).toBe("가상회사");
    expect(await t.sql(`select 1 from public.ai_calls`)).toHaveLength(1);
  });

  it("명단: 파기한 졸업생의 행과 3년 넘게 가입하지 않은 행을 지운다", async () => {
    const rows = await t.sql<{ student_no: string }>(
      `select student_no from public.graduate_roster order by student_no`,
    );
    expect(rows.map((r) => r.student_no)).toEqual(["P0000098"]);
  });

  it("두 번 돌려도 이미 파기한 사람은 다시 세지 않고, 감사 로그에 결과를 남긴다", async () => {
    const [{ n }] = await t.asService<{ n: number }>(
      `select public.purge_expired_data($1) as n`,
      [NOW],
    );
    expect(n).toBe(0);
    const logs = await t.sql<{ detail: { graduates: number } }>(
      `select detail from public.audit_logs where action = 'purge_expired_data' order by id`,
    );
    expect(logs.map((l) => l.detail.graduates)).toEqual([2, 0]);
  });

  it("보존 기간은 settings(retention.years)에서 읽는다", async () => {
    await t.sql(
      `update public.settings set value = '1' where key = 'retention.years'`,
    );
    // 2029-11-01 체크인한 active는 1년이 지나지 않았고, 2027-06-01 취업 확인한 employedRecent는 지났다
    const [{ n }] = await t.asService<{ n: number }>(
      `select public.purge_expired_data($1) as n`,
      [NOW],
    );
    expect(n).toBe(1);
    expect((await grad(employedRecent)).student_no).toMatch(/^purged:/);
    expect((await grad(active)).student_no).toBe("P0000005");
  });
});
