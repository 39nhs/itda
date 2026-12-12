import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { createGraduate, createStaff } from "./fixtures";
import { call, notificationsOf } from "./staff-fixtures";

/** E16 취업 등록·확인: report_employment → verify_employment / reject_employment, report_resignation */

let t: TestDb;
let admin: string;
let c1: string;
let c2: string;
let seq = 0;

async function grad(status = "active", counselorId: string | null = c1) {
  seq += 1;
  const id = await createGraduate(t, {
    email: `emp-${seq}@example.test`,
    name: `가상 취업${seq}`,
    studentNo: `EM${String(seq).padStart(6, "0")}`,
    dept: "가상학과",
    counselorId,
  });
  await t.sql(`update public.graduates set status = $2 where user_id = $1`, [
    id,
    status,
  ]);
  return id;
}

async function statusOf(id: string) {
  const [r] = await t.sql<{ status: string }>(
    `select status from public.graduates where user_id = $1`,
    [id],
  );
  return r.status;
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "emp-admin@example.test", "admin", "관리자");
  c1 = await createStaff(t, "emp-c1@example.test", "counselor", "상담사 하나");
  c2 = await createStaff(t, "emp-c2@example.test", "counselor", "상담사 두리");
});
afterAll(() => t.close());

describe("취업 등록 → 확인 → 상태", () => {
  it("등록하면 취업 확인 대기, 담당 상담사 할 일·알림. 확인하면 취업과 employment_confirmed 이벤트", async () => {
    const g = await grad("active");
    const r = await call(t, g, "report_employment($1, $2, $3, $4)", [
      "가상회사",
      "마케터",
      "2025-09-01",
      `${g}/proof.pdf`,
    ]);
    expect(r).toMatchObject({
      status: "pending_employment",
      counselor_notified: true,
    });
    expect(await statusOf(g)).toBe("pending_employment");

    const again = await call(t, g, "report_employment($1, $2, $3)", [
      "가상회사",
      "마케터",
      "2025-09-01",
    ]);
    expect(again.employment_id).toBe(r.employment_id);

    const tasks = await t.sql(
      `select 1 from public.counselor_tasks where counselor_id = $1 and kind = 'employment_verify' and target_id = $2 and done_at is null`,
      [c1, r.employment_id],
    );
    expect(tasks.length).toBe(1);
    const [n] = await notificationsOf(t, c1, "employment_reported");
    expect(n.target_id).toBe(r.employment_id);

    for (const who of [c2, admin, g]) {
      await expect(
        call(t, who, "verify_employment($1)", [r.employment_id]),
      ).rejects.toThrow(/forbidden/);
    }

    const v = await call(t, c1, "verify_employment($1)", [r.employment_id]);
    expect(v).toMatchObject({
      status: "employed",
      unemployed_months: 6,
      has_proof: true,
    });
    expect(await statusOf(g)).toBe("employed");
    expect(
      (await call(t, c1, "verify_employment($1)", [r.employment_id]))
        .verified_at,
    ).toBe(v.verified_at);

    const [ev] = await t.sql<{ props: { unemployed_months: number } }>(
      `select props from public.events where name = 'employment_confirmed'`,
    );
    expect(ev.props.unemployed_months).toBe(6);
    const open = await t.sql(
      `select 1 from public.counselor_tasks where target_id = $1 and done_at is null`,
      [r.employment_id],
    );
    expect(open).toEqual([]);
    const [hist] = await t.sql<{ to_status: string; actor_type: string }>(
      `select to_status, actor_type from public.status_history where graduate_id = $1 order by created_at desc, id limit 1`,
      [g],
    );
    expect(hist.actor_type).toBe("counselor");
  });

  it("입력 검사: 회사 없음·남의 폴더 파일·상위 경로는 invalid_input, 상담사는 등록 불가", async () => {
    const g = await grad("active");
    const other = await grad("active");
    await expect(
      call(t, g, "report_employment($1, $2, $3)", ["  ", "x", "2026-01-01"]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, g, "report_employment($1, $2, $3, $4)", [
        "회사",
        "x",
        "2026-01-01",
        `${other}/proof.pdf`,
      ]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, g, "report_employment($1, $2, $3, $4)", [
        "회사",
        "x",
        "2026-01-01",
        `${g}/../${other}/a.pdf`,
      ]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, c1, "report_employment($1, $2, $3)", ["회사", "x", "2026-01-01"]),
    ).rejects.toThrow(/forbidden/);
  });

  it("담당 상담사가 없으면 할 일·알림 없이 등록만 된다", async () => {
    const g = await grad("active", null);
    const r = await call(t, g, "report_employment($1, $2, $3)", [
      "회사",
      null,
      "2026-03-02",
    ]);
    expect(r.counselor_notified).toBe(false);
    expect(await statusOf(g)).toBe("pending_employment");
  });
});

describe("반려", () => {
  it("반려하면 이전 상태로 돌아가고 졸업생에게 알림, 반려된 건은 확인할 수 없다", async () => {
    const g = await grad("resting");
    const { employment_id } = await call(
      t,
      g,
      "report_employment($1, $2, $3)",
      ["회사", "개발", "2026-05-01"],
    );
    await expect(
      call(t, c1, "reject_employment($1, $2)", [employment_id, " "]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, c2, "reject_employment($1, $2)", [employment_id, "확인 불가"]),
    ).rejects.toThrow(/forbidden/);
    const r = await call(t, c1, "reject_employment($1, $2)", [
      employment_id,
      "재직 확인이 안 돼요",
    ]);
    expect(r.status).toBe("resting");
    expect(await statusOf(g)).toBe("resting");
    const [n] = await notificationsOf(t, g, "employment_rejected");
    expect(n.payload.reason).toBe("재직 확인이 안 돼요");
    expect(
      (await call(t, c1, "reject_employment($1, $2)", [employment_id, "다시"]))
        .rejected_at,
    ).toBe(r.rejected_at);
    await expect(
      call(t, c1, "verify_employment($1)", [employment_id]),
    ).rejects.toThrow(/invalid_state/);
  });
});

describe("퇴사 입력 → 활동 중 복귀", () => {
  it("확인된 취업에 퇴사를 넣으면 활동 중, 담당 상담사에게 알림", async () => {
    const g = await grad("active");
    const { employment_id } = await call(
      t,
      g,
      "report_employment($1, $2, $3)",
      ["회사", "영업", "2026-01-05"],
    );

    // 확인 전에는 퇴사 입력 불가
    await expect(
      call(t, g, "report_resignation($1, $2)", [employment_id, "2026-06-30"]),
    ).rejects.toThrow(/invalid_state/);
    await call(t, c1, "verify_employment($1)", [employment_id]);

    const other = await grad("active");
    await expect(
      call(t, other, "report_resignation($1, $2)", [
        employment_id,
        "2026-06-30",
      ]),
    ).rejects.toThrow(/not_found/);
    await expect(
      call(t, g, "report_resignation($1, $2)", [employment_id, "2025-12-31"]),
    ).rejects.toThrow(/invalid_input/);

    const r = await call(t, g, "report_resignation($1, $2, $3)", [
      employment_id,
      "2026-06-30",
      "건강",
    ]);
    expect(r).toMatchObject({ status: "active", end_date: "2026-06-30" });
    expect(await statusOf(g)).toBe("active");
    const [n] = await notificationsOf(t, c1, "resignation_reported");
    expect(n.target_id).toBe(employment_id);

    // 다시 보내도 같은 결과, 알림은 하나
    expect(
      await call(t, g, "report_resignation($1, $2)", [
        employment_id,
        "2026-07-01",
      ]),
    ).toMatchObject({
      end_date: "2026-06-30",
    });
    expect((await notificationsOf(t, c1, "resignation_reported")).length).toBe(
      1,
    );

    // 취업 기록은 남는다
    const [e] = await t.sql<{ verified: boolean }>(
      `select verified_at is not null as verified from public.employments where id = $1`,
      [employment_id],
    );
    expect(e.verified).toBe(true);
  });
});
