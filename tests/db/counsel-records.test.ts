import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { seedWorld, type World } from "./fixtures";
import { call } from "./staff-fixtures";

/** E10·E13 연락 기록·상담 기록: log_contact, save_counseling_note, save_counseling_summary, complete_task */

let t: TestDb;
let w: World;

beforeAll(async () => {
  t = await createTestDb();
  w = await seedWorld(t);
});
afterAll(() => t.close());

async function pastSession(graduateId: string, counselorId: string) {
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, channel, status)
     values ($1, $2, now() - interval '1 hour', 'phone', 'booked') returning id`,
    [graduateId, counselorId],
  );
  return id;
}

describe("log_contact", () => {
  it("담당 상담사가 연락을 기록하면 contacts와 counselor_contacted 이벤트가 남는다", async () => {
    const r = await call(t, w.c1, "log_contact($1, $2, $3)", [
      w.gradA,
      "phone",
      "referred",
    ]);
    expect(r).toMatchObject({ duplicate: false, risk_recomputed: false });
    const [row] = await t.sql<{ result: string; counselor_id: string }>(
      `select result, counselor_id from public.contacts where id = $1`,
      [r.contact_id],
    );
    expect(row).toEqual({ result: "referred", counselor_id: w.c1 });
    const [ev] = await t.sql<{ props: { result: string } }>(
      `select props from public.events where name = 'counselor_contacted' order by id desc limit 1`,
    );
    expect(ev.props.result).toBe("referred");

    // 같은 요청을 바로 다시 보내면 같은 기록
    const again = await call(t, w.c1, "log_contact($1, $2, $3)", [
      w.gradA,
      "phone",
      "referred",
    ]);
    expect(again).toMatchObject({ contact_id: r.contact_id, duplicate: true });
  });

  it("다른 상담사·운영 상담사·관리자·졸업생은 forbidden, 잘못된 값은 invalid_input", async () => {
    for (const who of [w.c2, w.c3, w.admin, w.gradA]) {
      await expect(
        call(t, who, "log_contact($1, $2, $3)", [w.gradA, "phone", "reached"]),
      ).rejects.toThrow(/forbidden/);
    }
    await expect(
      call(t, w.c1, "log_contact($1, $2, $3)", [w.gradA, "phone", "maybe"]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, w.c1, "log_contact($1, $2, $3)", [w.gradA, "pager", "reached"]),
    ).rejects.toThrow(/invalid_input/);
  });

  it("recompute_risk가 있으면 부른다", async () => {
    await t.sql(`
      create function public.recompute_risk(p_graduate_id uuid) returns void
      language sql security definer set search_path = '' as $$
        update public.risk_scores set computed_at = now(), reasons = '["recomputed"]' where graduate_id = p_graduate_id
      $$`);
    try {
      const r = await call(t, w.c1, "log_contact($1, $2, $3)", [
        w.gradA,
        "email",
        "no_answer",
      ]);
      expect(r.risk_recomputed).toBe(true);
      const [row] = await t.sql<{ reasons: string[] }>(
        `select reasons from public.risk_scores where graduate_id = $1`,
        [w.gradA],
      );
      expect(row.reasons).toEqual(["recomputed"]);
    } finally {
      await t.sql(`drop function public.recompute_risk(uuid)`);
    }
  });
});

describe("save_counseling_note (다음 연락일 → 상담사 할 일)", () => {
  it("메모를 저장하면 지난 예약은 완료, 다음 연락일은 할 일 하나로 (날짜를 바꾸면 고침)", async () => {
    const s = await pastSession(w.gradA, w.c1);
    const r = await call(
      t,
      w.c1,
      "save_counseling_note($1, $2, (now() at time zone 'Asia/Seoul')::date + 7)",
      [s, "서류 방향을 같이 정함"],
    );
    expect(r.status).toBe("completed");
    expect(r.task_id).toBeTruthy();

    const r2 = await call(
      t,
      w.c1,
      "save_counseling_note($1, $2, (now() at time zone 'Asia/Seoul')::date + 10)",
      [s, "서류 방향을 같이 정함 (수정)"],
    );
    expect(r2.task_id).toBe(r.task_id);
    const tasks = await t.sql<{
      due: string;
      kind: string;
      counselor_id: string;
    }>(
      `select ((due_at at time zone 'Asia/Seoul')::date - (now() at time zone 'Asia/Seoul')::date)::text as due, kind, counselor_id
       from public.counselor_tasks where target_id = $1`,
      [s],
    );
    expect(tasks).toEqual([
      { due: "10", kind: "next_contact", counselor_id: w.c1 },
    ]);
  });

  it("HTML·빈 메모·지난 날짜는 invalid_input, 담당이 아니면 forbidden (관리자 포함)", async () => {
    const s = await pastSession(w.gradA, w.c1);
    await expect(
      call(t, w.c1, "save_counseling_note($1, $2)", [s, "<script>x</script>"]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, w.c1, "save_counseling_note($1, $2)", [s, "   "]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, w.c1, "save_counseling_note($1, $2, '2000-01-01')", [s, "메모"]),
    ).rejects.toThrow(/invalid_input/);
    for (const who of [w.c2, w.c3, w.admin, w.gradA]) {
      await expect(
        call(t, who, "save_counseling_note($1, $2)", [s, "메모"]),
      ).rejects.toThrow(/forbidden/);
    }
  });
});

describe("save_counseling_summary (AI 요약 저장)", () => {
  it("상담사가 확인한 요약과 다음 행동을 저장한다", async () => {
    const s = await pastSession(w.gradA, w.c1);
    const summary = {
      summary: ["요약 1", "요약 2"],
      next_actions: ["이력서 보내기", "공고 찾기"],
      follow_up_days: 14,
    };
    const r = await call(t, w.c1, "save_counseling_summary($1, $2)", [
      s,
      JSON.stringify(summary),
    ]);
    expect(r.ai_summary).toMatchObject({ ...summary, confirmed_by: w.c1 });
    expect(r.next_action).toBe("이력서 보내기\n공고 찾기");

    const r2 = await call(
      t,
      w.c1,
      "save_counseling_summary($1, $2, $3, (now() at time zone 'Asia/Seoul')::date + 14)",
      [s, JSON.stringify(summary), "이력서 받기"],
    );
    expect(r2.next_action).toBe("이력서 받기");
    expect(r2.task_id).toBeTruthy();
  });

  it("모양이 틀리면 invalid_input, 담당이 아니면 forbidden", async () => {
    const s = await pastSession(w.gradA, w.c1);
    for (const bad of [
      { summary: [] },
      { summary: ["a", "b", "c", "d"] },
      { summary: [1] },
      { summary: ["a"], next_actions: ["1", "2", "3", "4"] },
      { summary: ["<b>a</b>"] },
      ["a"],
    ]) {
      await expect(
        call(t, w.c1, "save_counseling_summary($1, $2)", [
          s,
          JSON.stringify(bad),
        ]),
      ).rejects.toThrow(/invalid_input/);
    }
    for (const who of [w.c2, w.c3, w.admin]) {
      await expect(
        call(t, who, "save_counseling_summary($1, $2)", [
          s,
          JSON.stringify({ summary: ["a"] }),
        ]),
      ).rejects.toThrow(/forbidden/);
    }
  });
});

describe("complete_task", () => {
  it("본인 할 일만 완료, 두 번 불러도 같은 완료 시각", async () => {
    const [{ id }] = await t.sql<{ id: string }>(
      `insert into public.counselor_tasks (counselor_id, graduate_id, kind, due_at) values ($1, $2, 'next_contact', now()) returning id`,
      [w.c1, w.gradA],
    );
    await expect(call(t, w.c3, "complete_task($1)", [id])).rejects.toThrow(
      /forbidden/,
    );
    await expect(call(t, w.admin, "complete_task($1)", [id])).rejects.toThrow(
      /forbidden/,
    );
    const r = await call(t, w.c1, "complete_task($1)", [id]);
    expect(r.done_at).toBeTruthy();
    expect((await call(t, w.c1, "complete_task($1)", [id])).done_at).toBe(
      r.done_at,
    );
    await expect(
      call(t, w.c1, "complete_task($1)", [
        "00000000-0000-0000-0000-000000000000",
      ]),
    ).rejects.toThrow(/not_found/);
  });
});
