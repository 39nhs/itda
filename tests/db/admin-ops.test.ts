import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { createGraduate, createStaff } from "./fixtures";
import { call, makeSlot, notificationsOf, type Json } from "./staff-fixtures";

/** E26 관리자: 가입 승인, 상담사·학과, 비활성화·재배정, 설정 변경, 채용공고, 초대 대상·기록 */

let t: TestDb;
let admin: string;
let c1: string;
let grad1: string;
let seq = 0;

async function grad(counselorId: string | null, dept = "가상학과") {
  seq += 1;
  return createGraduate(t, {
    email: `adm-${seq}@example.test`,
    name: `가상 관리${seq}`,
    studentNo: `AD${String(seq).padStart(6, "0")}`,
    dept,
    counselorId,
  });
}

async function rows<T = Json>(
  uid: string,
  expr: string,
  params: unknown[] = [],
) {
  return t.asUser<T>(uid, `select * from public.${expr}`, params);
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "adm-admin@example.test", "admin", "관리자");
  c1 = await createStaff(t, "adm-c1@example.test", "counselor", "상담사 하나");
  grad1 = await grad(c1);
  await t.sql(
    `insert into public.departments (dept, default_counselor_id) values ('가상학과', $1)`,
    [c1],
  );
});
afterAll(() => t.close());

describe("approve_registration (가입 승인 큐)", () => {
  async function pending() {
    seq += 1;
    const id = await t.createAuthUser(`pending-${seq}@example.test`, {
      name: "가상 대기",
    });
    await t.sql(
      `insert into public.graduates (user_id, student_no, approval_status) values ($1, $2, 'pending')`,
      [id, `PD${seq}`],
    );
    return id;
  }

  it("승인하면 학과·학위·졸업일을 채우고 학과 기본 상담사를 배정, 알림과 감사 로그", async () => {
    const g = await pending();
    await expect(
      call(t, c1, "approve_registration($1, 'approved')", [g]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, g, "approve_registration($1, 'approved')", [g]),
    ).rejects.toThrow(/forbidden/);

    const profile = {
      dept: "가상학과",
      degree: "master",
      grad_date: "2026-02-20",
    };
    const r = await call(t, admin, "approve_registration($1, 'approved', $2)", [
      g,
      JSON.stringify(profile),
    ]);
    expect(r).toMatchObject({ approval_status: "approved", counselor_id: c1 });
    const [row] = await t.sql(
      `select dept, degree, grad_date::text as grad_date from public.graduates where user_id = $1`,
      [g],
    );
    expect(row).toEqual({
      dept: "가상학과",
      degree: "master",
      grad_date: "2026-02-20",
    });
    expect((await notificationsOf(t, g, "registration_approved")).length).toBe(
      1,
    );
    const logs = await t.sql(
      `select actor_id from public.audit_logs where action = 'registration_approved' and target_id = $1`,
      [g],
    );
    expect(logs).toEqual([{ actor_id: admin }]);

    expect(
      await call(t, admin, "approve_registration($1, 'approved')", [g]),
    ).toMatchObject({ approval_status: "approved" });
    await expect(
      call(t, admin, "approve_registration($1, 'rejected')", [g]),
    ).rejects.toThrow(/invalid_state/);
  });

  it("거절하면 rejected와 알림, 잘못된 결정은 invalid_input", async () => {
    const g = await pending();
    await expect(
      call(t, admin, "approve_registration($1, 'maybe')", [g]),
    ).rejects.toThrow(/invalid_input/);
    expect(
      await call(t, admin, "approve_registration($1, 'rejected')", [g]),
    ).toMatchObject({
      approval_status: "rejected",
      counselor_id: null,
    });
    expect((await notificationsOf(t, g, "registration_rejected")).length).toBe(
      1,
    );
  });
});

describe("상담사 계정·담당 학과", () => {
  it("upsert_counselor: 상담사로 바꾸고 학과를 맞추며, 담당 없는 졸업생을 배정한다", async () => {
    const u = await t.createAuthUser("new-counselor@example.test", {
      name: "새 상담사",
    });
    const orphan = await grad(null, "새학과");
    await expect(
      call(t, c1, "upsert_counselor($1, $2)", [u, ["새학과"]]),
    ).rejects.toThrow(/forbidden/);

    const r = await call(t, admin, "upsert_counselor($1, $2)", [
      u,
      ["새학과", " 새학과 ", "둘째학과"],
    ]);
    expect(r).toMatchObject({
      role: "counselor",
      depts: ["둘째학과", "새학과"],
      assigned_graduates: 1,
    });
    expect(await t.asUser(u, `select public.is_counselor() as ok`)).toEqual([
      { ok: true },
    ]);
    const [{ counselor_id }] = await t.sql<{ counselor_id: string }>(
      `select counselor_id from public.graduates where user_id = $1`,
      [orphan],
    );
    expect(counselor_id).toBe(u);
    // 역할 변경은 감사 로그(트리거)
    const logs = await t.sql(
      `select 1 from public.audit_logs where action = 'users_update' and target_id = $1`,
      [u],
    );
    expect(logs.length).toBe(1);

    // 목록을 줄이면 빠진 학과의 기본 상담사가 해제된다
    await call(t, admin, "upsert_counselor($1, $2)", [u, ["새학과"]]);
    const deps = await rows<{
      dept: string;
      default_counselor_id: string | null;
    }>(admin, "list_departments()");
    expect(
      deps.find((d) => d.dept === "둘째학과")?.default_counselor_id,
    ).toBeNull();
    expect(deps.find((d) => d.dept === "새학과")?.default_counselor_id).toBe(u);

    // 졸업생 계정·관리자 계정은 상담사로 바꿀 수 없다
    await expect(
      call(t, admin, "upsert_counselor($1, $2)", [grad1, ["x"]]),
    ).rejects.toThrow(/invalid_state/);
    await expect(
      call(t, admin, "upsert_counselor($1, $2)", [admin, ["x"]]),
    ).rejects.toThrow(/invalid_state/);
  });

  it("upsert_department·list_departments: 관리자만 바꾸고 상담사는 목록만 본다", async () => {
    const orphan = await grad(null, "셋째학과");
    await expect(
      call(t, c1, "upsert_department($1, $2)", ["셋째학과", c1]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, admin, "upsert_department($1, $2)", ["셋째학과", grad1]),
    ).rejects.toThrow(/invalid_input/);
    const r = await call(t, admin, "upsert_department($1, $2)", [
      "셋째학과",
      c1,
    ]);
    expect(r).toMatchObject({
      dept: "셋째학과",
      default_counselor_id: c1,
      assigned_graduates: 1,
    });
    const [{ counselor_id }] = await t.sql<{ counselor_id: string }>(
      `select counselor_id from public.graduates where user_id = $1`,
      [orphan],
    );
    expect(counselor_id).toBe(c1);
    expect((await rows(c1, "list_departments()")).length).toBeGreaterThan(0);
    await expect(rows(grad1, "list_departments()")).rejects.toThrow(
      /forbidden/,
    );
  });
});

describe("비활성화 → 재배정 대기 → 재배정", () => {
  it("상담사를 비활성화하면 권한이 꺼지고 예약·슬롯이 정리되며, 재배정하면 졸업생에게 알림", async () => {
    const cx = await createStaff(
      t,
      "adm-cx@example.test",
      "counselor",
      "떠나는 상담사",
    );
    const g1 = await grad(cx);
    const g2 = await grad(cx);
    await t.sql(
      `update public.departments set default_counselor_id = $1 where dept = '가상학과'`,
      [cx],
    );
    const slot = await makeSlot(t, cx, 48);
    const free = await makeSlot(t, cx, 72);
    const booked = await call(t, g1, "book_counseling($1, $2)", [
      slot,
      "phone",
    ]);
    const [{ id: task }] = await t.sql<{ id: string }>(
      `insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at) values ($1, $2, 'next_contact', now()) returning id`,
      [cx, g2],
    );

    await expect(call(t, c1, "deactivate_user($1)", [cx])).rejects.toThrow(
      /forbidden/,
    );
    await expect(
      call(t, admin, "deactivate_user($1)", [admin]),
    ).rejects.toThrow(/invalid_input/);

    const r = await call(t, admin, "deactivate_user($1)", [cx]);
    expect(r).toMatchObject({
      is_active: false,
      pending_reassignment: 2,
      cancelled_sessions: 1,
    });
    expect(await t.asUser(cx, `select public.is_counselor() as ok`)).toEqual([
      { ok: false },
    ]);
    expect(
      (await notificationsOf(t, g1, "counseling_cancelled_by_counselor"))[0]
        .target_id,
    ).toBe(booked.session_id);
    const [sl] = await t.sql<{ closed: boolean }>(
      `select closed_at is not null as closed from public.counselor_slots where id = $1`,
      [free],
    );
    expect(sl.closed).toBe(true);
    const [dep] = await t.sql(
      `select default_counselor_id from public.departments where dept = '가상학과'`,
    );
    expect(dep.default_counselor_id).toBeNull();
    expect(await call(t, admin, "deactivate_user($1)", [cx])).toMatchObject({
      is_active: false,
      pending_reassignment: 2,
    });

    const queue = await rows<{ graduate_id: string; reason: string }>(
      admin,
      "reassignment_queue()",
    );
    expect(
      queue
        .filter((q) => [g1, g2].includes(q.graduate_id))
        .map((q) => q.reason),
    ).toEqual(["counselor_inactive", "counselor_inactive"]);
    await expect(rows(c1, "reassignment_queue()")).rejects.toThrow(/forbidden/);

    // 재배정
    await expect(
      call(t, c1, "reassign_graduates($1, $2)", [cx, c1]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, admin, "reassign_graduates($1, $2)", [c1, cx]),
    ).rejects.toThrow(/invalid_input/);
    const moved = await call(t, admin, "reassign_graduates($1, $2)", [cx, c1]);
    expect(moved.moved).toBe(2);
    expect(new Set(moved.graduate_ids)).toEqual(new Set([g1, g2]));
    for (const g of [g1, g2]) {
      const [n] = await notificationsOf(t, g, "counselor_changed");
      expect(n.payload.counselor_id).toBe(c1);
    }
    const [tk] = await t.sql<{ counselor_id: string }>(
      `select counselor_id from public.counselor_tasks where id = $1`,
      [task],
    );
    expect(tk.counselor_id).toBe(c1);
    // 새 담당자는 이전 상담 기록을 본다
    expect(
      await t.asUser(
        c1,
        `select id from public.counseling_sessions where id = $1`,
        [booked.session_id],
      ),
    ).toEqual([{ id: booked.session_id }]);
    // 다시 보내도 옮길 사람이 없다
    expect(
      (await call(t, admin, "reassign_graduates($1, $2)", [cx, c1])).moved,
    ).toBe(0);
    expect((await notificationsOf(t, g1, "counselor_changed")).length).toBe(1);
    const audit = await t.sql(
      `select 1 from public.audit_logs where action = 'graduates_reassigned'`,
    );
    expect(audit.length).toBe(1);
  });

  it("담당 없는 졸업생 일부만 골라 배정할 수 있다 (from = null)", async () => {
    const a = await grad(null, "넷째학과");
    const b = await grad(null, "넷째학과");
    const r = await call(t, admin, "reassign_graduates(null, $1, $2)", [
      c1,
      [a],
    ]);
    expect(r.graduate_ids).toEqual([a]);
    const [{ counselor_id }] = await t.sql<{ counselor_id: string | null }>(
      `select counselor_id from public.graduates where user_id = $1`,
      [b],
    );
    expect(counselor_id).toBeNull();
  });
});

describe("update_setting (감사 로그)", () => {
  it("관리자가 값을 바꾸면 변경 전후가 감사 로그에 남고, 같은 값은 기록하지 않는다", async () => {
    const r = await call(t, admin, "update_setting($1, $2)", [
      "counseling.book_until_hours",
      "3",
    ]);
    expect(r).toMatchObject({
      key: "counseling.book_until_hours",
      value: 3,
      changed: true,
    });
    const logs = await t.sql<{ actor_id: string; detail: Json }>(
      `select actor_id, detail from public.audit_logs where action = 'settings_update' and target_id = 'counseling.book_until_hours'`,
    );
    expect(logs).toEqual([{ actor_id: admin, detail: { old: 2, new: 3 } }]);

    expect(
      (
        await call(t, admin, "update_setting($1, $2)", [
          "counseling.book_until_hours",
          "3",
        ])
      ).changed,
    ).toBe(false);
    const after = await t.sql(
      `select 1 from public.audit_logs where action = 'settings_update' and target_id = 'counseling.book_until_hours'`,
    );
    expect(after.length).toBe(1);
    await call(t, admin, "update_setting($1, $2)", [
      "counseling.book_until_hours",
      "2",
    ]);
  });

  it("없는 키·다른 종류·객체 키 불일치·음수는 invalid_input, 관리자가 아니면 forbidden", async () => {
    for (const [k, v] of [
      ["no.such.key", "1"],
      ["counseling.book_until_hours", '"2"'],
      ["counseling.book_until_hours", "-1"],
      ["risk.thresholds", '{"caution": 3}'],
      ["counseling.no_show_rule", '"sometimes"'],
    ]) {
      await expect(
        call(t, admin, "update_setting($1, $2)", [k, v]),
      ).rejects.toThrow(/invalid_input/);
    }
    expect(
      (
        await call(t, admin, "update_setting($1, $2)", [
          "risk.thresholds",
          '{"urgent": 7, "caution": 3}',
        ])
      ).changed,
    ).toBe(true);
    for (const who of [c1, grad1]) {
      await expect(
        call(t, who, "update_setting($1, $2)", [
          "risk.thresholds",
          '{"urgent": 6, "caution": 3}',
        ]),
      ).rejects.toThrow(/forbidden/);
    }
  });
});

describe("upsert_job_posting", () => {
  it("등록하고, 같은 source_url이나 id로 다시 보내면 고친다", async () => {
    const data = {
      company: "가상기업",
      title: "가상 공고",
      tags: ["marketing", "marketing", "design"],
      region: "capital",
      source_url: "https://example.test/job/1",
    };
    const r = await call(t, admin, "upsert_job_posting($1)", [
      JSON.stringify(data),
    ]);
    expect(r.created).toBe(true);
    const again = await call(t, admin, "upsert_job_posting($1)", [
      JSON.stringify({ ...data, title: "가상 공고(수정)" }),
    ]);
    expect(again).toEqual({ id: r.id, created: false });
    const byId = await call(t, admin, "upsert_job_posting($1)", [
      JSON.stringify({
        ...data,
        id: r.id,
        deadline: "2027-01-31T09:00:00+09:00",
      }),
    ]);
    expect(byId.id).toBe(r.id);
    const [row] = await t.sql<{ title: string; tags: string[]; n: number }>(
      `select title, tags, (select count(*)::int from public.job_postings where source_url = $2) as n from public.job_postings where id = $1`,
      [r.id, data.source_url],
    );
    expect(row).toEqual({
      title: "가상 공고",
      tags: ["design", "marketing"],
      n: 1,
    });
  });

  it("잘못된 값은 invalid_input, 관리자가 아니면 forbidden", async () => {
    for (const bad of [
      { company: "", title: "x" },
      { company: "x", title: "x", region: "moon" },
      { company: "x", title: "x", source_url: "javascript:alert(1)" },
      { company: "x", title: "x", deadline: "언젠가" },
    ]) {
      await expect(
        call(t, admin, "upsert_job_posting($1)", [JSON.stringify(bad)]),
      ).rejects.toThrow(/invalid_input/);
    }
    await expect(
      call(t, c1, "upsert_job_posting($1)", [
        JSON.stringify({ company: "x", title: "x" }),
      ]),
    ).rejects.toThrow(/forbidden/);
  });
});

describe("초대 대상·기록 (7·21일 재초대, 3회 무응답)", () => {
  beforeAll(async () => {
    const ins = (
      no: string,
      count: number,
      lastDaysAgo: number | null,
      extra = "",
    ) =>
      t.sql(
        `insert into public.graduate_roster (student_no, name, birth, dept, grad_date, email, invite_count, last_invited_at, invite_expires_at${extra ? ", registered_at" : ""})
         values ($1, '가상 명단', '2000-01-01', '가상학과', '2026-02-20', $1 || '@example.test', $2,
                 case when $3::int is null then null else now() - make_interval(days => $3::int) end,
                 case when $3::int is null then null else now() - make_interval(days => $3::int) + interval '14 days' end
                 ${extra ? ", now()" : ""})`,
        [no, count, lastDaysAgo],
      );
    await ins("INV-NEW", 0, null); // 첫 발송
    await ins("INV-D8", 1, 8); // 첫 발송 8일 뒤 → 2회차(7일)
    await ins("INV-D3", 1, 3); // 아직 아님
    await ins("INV-2ND", 2, 15); // 2회차 15일 뒤 → 3회차(21일 = 7 + 14)
    await ins("INV-2ND-EARLY", 2, 10); // 아직 아님
    await ins("INV-DONE", 3, 20); // 3회 모두 무응답, 링크 만료
    await ins("INV-REG", 0, null, "registered"); // 가입함
    await t.sql(
      `insert into public.graduate_roster (student_no, name, birth, dept, grad_date) values ('INV-NOMAIL', '가상', '2000-01-01', '가상학과', '2026-02-20')`,
    );
  });

  it("오늘 보낼 차례인 사람과 회차를 돌려주고, 조회는 감사 로그에 남는다", async () => {
    const r = await rows<{ student_no: string; round: number }>(
      admin,
      "invite_targets()",
    );
    const mine = r.filter((x) => x.student_no.startsWith("INV-"));
    expect(mine.map((x) => [x.student_no, x.round])).toEqual([
      ["INV-2ND", 3],
      ["INV-D8", 2],
      ["INV-NEW", 1],
    ]);
    const logs = await t.sql(
      `select 1 from public.audit_logs where action = 'invite_targets_viewed' and actor_id = $1`,
      [admin],
    );
    expect(logs.length).toBeGreaterThanOrEqual(1);

    // 관리자가 고른 학번은 일정과 상관없이 (가입자·이메일 없는 사람 제외)
    const picked = await rows<{ student_no: string }>(
      admin,
      "invite_targets($1)",
      [["INV-D3", "INV-REG", "INV-NOMAIL"]],
    );
    expect(picked.map((x) => x.student_no)).toEqual(["INV-D3"]);

    // service_role(예약 작업)도 부를 수 있고, 상담사·졸업생은 불가
    expect(
      (await t.asService(`select * from public.invite_targets()`)).length,
    ).toBeGreaterThanOrEqual(3);
    await expect(rows(c1, "invite_targets()")).rejects.toThrow(/forbidden/);
    await expect(rows(grad1, "invite_targets()")).rejects.toThrow(/forbidden/);
  });

  it("발송 기록: 회차 +1, invite_sent 이벤트, 같은 날 다시 기록하면 건너뛴다", async () => {
    const r = await call(t, admin, "record_invites_sent($1)", [
      ["INV-NEW", "INV-D8", "INV-REG"],
    ]);
    expect(r).toMatchObject({
      recorded: 2,
      rounds: { "INV-NEW": 1, "INV-D8": 2 },
      skipped: ["INV-REG"],
    });
    const again = await call(t, admin, "record_invites_sent($1)", [
      ["INV-NEW", "INV-D8"],
    ]);
    expect(again).toMatchObject({
      recorded: 0,
      skipped: ["INV-D8", "INV-NEW"],
    });

    const [row] = await t.sql<{ invite_count: number; expires_in: number }>(
      `select invite_count, extract(day from invite_expires_at - last_invited_at)::int as expires_in from public.graduate_roster where student_no = 'INV-NEW'`,
    );
    expect(row).toEqual({ invite_count: 1, expires_in: 14 });
    const ev = await t.sql<{
      props: { round: number };
      graduate_hash: string | null;
    }>(
      `select props, graduate_hash from public.events where name = 'invite_sent' order by id`,
    );
    expect(ev.map((e) => e.props.round).sort()).toEqual([1, 2]);
    expect(ev.every((e) => e.graduate_hash === null)).toBe(true);
    // 기록한 사람은 오늘 대상에서 빠진다
    const targets = (
      await rows<{ student_no: string }>(admin, "invite_targets()")
    ).map((x) => x.student_no);
    expect(targets).not.toContain("INV-NEW");
    await expect(
      call(t, c1, "record_invites_sent($1)", [["INV-D3"]]),
    ).rejects.toThrow(/forbidden/);
  });

  it("3회 무응답 목록: 관리자는 전체, 학과 기본 상담사는 자기 학과만, 이메일은 가린다", async () => {
    await t.sql(
      `update public.departments set default_counselor_id = $1 where dept = '가상학과'`,
      [c1],
    );
    const all = await rows<{ student_no: string; email_masked: string }>(
      admin,
      "invite_no_response()",
    );
    expect(all.map((x) => x.student_no)).toEqual(["INV-DONE"]);
    expect(all[0].email_masked).toBe("I***@example.test");
    expect((await rows(c1, "invite_no_response()")).length).toBe(1);
    const other = await createStaff(
      t,
      "adm-other@example.test",
      "counselor",
      "다른 상담사",
    );
    expect(await rows(other, "invite_no_response()")).toEqual([]);
    await expect(rows(grad1, "invite_no_response()")).rejects.toThrow(
      /forbidden/,
    );
  });
});

describe("함수 권한", () => {
  it("anon은 새 함수를 하나도 실행할 수 없다", async () => {
    await expect(
      t.asAnon(`select public.counseling_booking_options()`),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asAnon(`select * from public.invite_targets()`),
    ).rejects.toThrow(/permission denied/);
  });

  it("내부 도우미는 로그인 사용자도 직접 부를 수 없다", async () => {
    for (const expr of [
      `public.try_recompute_risk('${grad1}')`,
      `public.generate_counselor_slots('${c1}', '{}')`,
      `public.counseling_alternative_slots('${c1}', null, 3)`,
      `public.extend_counselor_slots()`,
    ]) {
      await expect(t.asUser(admin, `select ${expr}`)).rejects.toThrow(
        /permission denied/,
      );
    }
  });
});
