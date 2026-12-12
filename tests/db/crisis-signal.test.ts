import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  PROFILE,
  answers,
  makeGraduate,
  makeStaff,
  submit,
} from "./graduate-helpers";

/**
 * 계획서 E24 (DB 부분): 설계서 "위기 대응 프로토콜".
 * 마음 상태 1 또는 자유 입력 위기 표현 → 도움 연락처 카드 플래그, 담당 상담사 즉시 알림, 대시보드 긴급,
 * 상담사 할 일(위기 연락), 표현이 든 문장만 상담사에게. 판단은 키워드로만.
 */

let t: TestDb;
let counselor: string;
let other: string;
let admin: string;

beforeAll(async () => {
  t = await createTestDb();
  counselor = await makeStaff(t, "counselor");
  other = await makeStaff(t, "counselor");
  admin = await makeStaff(t, "admin");
  // 테스트용 가상 키워드 (실제 목록은 학생상담센터와 정한다)
  await t.sql(
    `update public.settings set value = '["사라지고 싶", "Give Up"]' where key = 'crisis.keywords'`,
  );
});
afterAll(() => t.close());

const newGrad = (over: Parameters<typeof makeGraduate>[1] = {}) =>
  makeGraduate(t, {
    status: "invited",
    counselorId: counselor,
    gradDate: "2026-10-01",
    ...over,
  });

type Signal = {
  id: string;
  sources: string[];
  matched_keywords: string[];
  excerpt: string | null;
  counselor_id: string | null;
  task_id: string;
};
const signalsOf = (g: string) =>
  t.sql<Signal>(
    `select id, sources, matched_keywords, excerpt, counselor_id, task_id from public.crisis_signals where graduate_id = $1`,
    [g],
  );

describe("마음 상태 1", () => {
  let g: string;
  let r: Awaited<ReturnType<typeof submit>>;
  beforeAll(async () => {
    g = await newGrad();
    r = await submit(t, g, answers({ profile: PROFILE, mood: 1 }));
  });

  it("완료 화면에 도움 연락처 카드 (109, 1577-0199, 교내 학생상담센터)", () => {
    expect(r.show_help_card).toBe(true);
    expect(r.help_contacts!.map((c) => c.phone)).toEqual([
      "109",
      "1577-0199",
      null,
    ]);
    expect(typeof r.after_hours).toBe("boolean");
  });

  it("담당 상담사에게 즉시 메일 알림 (메모 문장은 메일에 넣지 않음)", async () => {
    const [s] = await signalsOf(g);
    expect(s.sources).toEqual(["mood"]);
    const notes = await t.sql<{
      user_id: string;
      channel: string;
      status: string;
      payload: Record<string, unknown>;
    }>(
      `select user_id, channel, status, payload from public.notifications where type = 'crisis_signal' and target_id = $1`,
      [s.id],
    );
    expect(notes).toEqual([
      expect.objectContaining({
        user_id: counselor,
        channel: "email",
        status: "pending",
      }),
    ]);
    expect(notes[0].payload).toMatchObject({
      graduate_id: g,
      signal_id: s.id,
      sources: ["mood"],
    });
    expect(JSON.stringify(notes[0].payload)).not.toMatch(/memo|excerpt/);
  });

  it("상담사 할 일(위기 연락)과 대시보드 긴급 (위기 신호 태그)", async () => {
    const [s] = await signalsOf(g);
    const [task] = await t.sql<{
      counselor_id: string;
      kind: string;
      due_at: string;
      done_at: string | null;
    }>(
      `select counselor_id, kind, due_at, done_at from public.counselor_tasks where id = $1`,
      [s.task_id],
    );
    expect(task).toMatchObject({
      counselor_id: counselor,
      kind: "crisis_contact",
      done_at: null,
    });
    // 같은 영업일 안(영업시간 밖이면 다음 영업일 오전)
    expect(Date.parse(task.due_at) - Date.now()).toBeLessThan(4 * 86_400_000);
    const [risk] = await t.sql<{ level: string; reasons: { code: string }[] }>(
      `select level, reasons from public.risk_scores where graduate_id = $1`,
      [g],
    );
    expect(risk.level).toBe("urgent");
    expect(risk.reasons.map((x) => x.code)).toContain("crisis_signal");
  });

  it("상담사가 위기 연락 할 일을 끝내면 위기 신호가 닫혀 등급이 다시 계산된다", async () => {
    const [s] = await signalsOf(g);
    await t.sql(
      `update public.counselor_tasks set done_at = now() where id = $1`,
      [s.task_id],
    );
    const [risk] = await t.sql<{ level: string; reasons: { code: string }[] }>(
      `select level, reasons from public.risk_scores where graduate_id = $1`,
      [g],
    );
    expect(risk.reasons.map((x) => x.code)).not.toContain("crisis_signal");
    expect(risk.level).not.toBe("urgent");
  });
});

describe("자유 입력 위기 표현 (키워드)", () => {
  it("대소문자·공백을 무시하고 찾고, 표현이 든 문장만 상담사에게 남긴다", async () => {
    const g = await newGrad();
    const memo =
      "요즘 면접 준비 중이에요. 가끔은 사라 지고 싶어요! 그래도 해 볼게요.";
    const r = await submit(t, g, answers({ profile: PROFILE, mood: 3, memo }));
    expect(r.show_help_card).toBe(true);
    const [s] = await signalsOf(g);
    expect(s.sources).toEqual(["keyword"]);
    expect(s.matched_keywords).toEqual(["사라지고 싶"]);
    expect(s.excerpt).toBe("가끔은 사라 지고 싶어요!");
    expect(
      await t.sql(
        `select 1 from public.notifications where type = 'crisis_signal' and target_id = $1`,
        [s.id],
      ),
    ).toHaveLength(1);
  });

  it("영문 키워드 대소문자 무시, 마음 1과 함께면 두 신호 모두", async () => {
    const g = await newGrad();
    await submit(
      t,
      g,
      answers({ profile: PROFILE, mood: 1, memo: "i want to GIVEUP" }),
    );
    const [s] = await signalsOf(g);
    expect(s.sources).toEqual(["mood", "keyword"]);
    expect(s.matched_keywords).toEqual(["Give Up"]);
  });

  it("키워드가 없고 마음 2 이상이면 신호 없음 (마음 2는 상담 버튼만)", async () => {
    const g = await newGrad();
    const r = await submit(
      t,
      g,
      answers({ profile: PROFILE, mood: 2, memo: "조금 지쳤지만 괜찮아요" }),
    );
    expect(r.show_help_card).toBe(false);
    expect(r.show_counseling_prompt).toBe(true);
    expect(await signalsOf(g)).toHaveLength(0);
  });

  it("같은 날 두 번 위기 신호가 와도 열린 할 일은 하나 (신호·알림은 각각)", async () => {
    const g = await newGrad();
    await submit(t, g, answers({ profile: PROFILE, mood: 1 }));
    await submit(t, g, answers({ mood: 1, memo: "사라지고 싶다" }));
    const sigs = await signalsOf(g);
    expect(sigs).toHaveLength(2);
    expect(new Set(sigs.map((s) => s.task_id)).size).toBe(1);
    expect(
      await t.sql(
        `select 1 from public.notifications where type = 'crisis_signal' and payload->>'graduate_id' = $1`,
        [g],
      ),
    ).toHaveLength(2);
  });
});

describe("담당 상담사 미배정", () => {
  it("학과 기본 상담사에게 자동 배정되고 그 상담사가 알림을 받는다", async () => {
    const deflt = await makeStaff(t, "counselor");
    await t.sql(
      `insert into public.departments (dept, default_counselor_id) values ('기본배정학과', $1)`,
      [deflt],
    );
    const g = await newGrad({ counselorId: null, dept: "기본배정학과" });
    await submit(
      t,
      g,
      answers({ profile: { ...PROFILE, dept: undefined }, mood: 1 }),
    );
    const [row] = await t.sql<{ counselor_id: string }>(
      `select counselor_id from public.graduates where user_id = $1`,
      [g],
    );
    expect(row.counselor_id).toBe(deflt);
    const [s] = await signalsOf(g);
    expect(s.counselor_id).toBe(deflt);
  });

  it("기본 상담사도 없으면 관리자 큐: 할 일은 담당 없이, 알림은 활성 관리자 전원", async () => {
    const g = await newGrad({ counselorId: null, dept: "기본없는학과" });
    await submit(
      t,
      g,
      answers({ profile: { ...PROFILE, dept: undefined }, mood: 1 }),
    );
    const [s] = await signalsOf(g);
    expect(s.counselor_id).toBeNull();
    const [task] = await t.sql<{ counselor_id: string | null }>(
      `select counselor_id from public.counselor_tasks where id = $1`,
      [s.task_id],
    );
    expect(task.counselor_id).toBeNull();
    const notes = await t.sql<{
      user_id: string;
      payload: { admin_queue: boolean };
    }>(
      `select user_id, payload from public.notifications where type = 'crisis_signal' and target_id = $1`,
      [s.id],
    );
    expect(notes.map((n) => n.user_id)).toEqual([admin]);
    expect(notes[0].payload.admin_queue).toBe(true);
    // 관리자는 큐의 할 일을 보지만, 위기 문장(마음 상태·메모 칸)은 못 본다
    expect(
      await t.asUser(
        admin,
        `select 1 from public.counselor_tasks where id = $1`,
        [s.task_id],
      ),
    ).toHaveLength(1);
    expect(
      await t.asUser(
        admin,
        `select 1 from public.crisis_signals where id = $1`,
        [s.id],
      ),
    ).toHaveLength(0);
  });
});

describe("권한", () => {
  it("위기 문장은 담당 상담사만 읽는다 (본인·다른 상담사·관리자 불가)", async () => {
    const g = await newGrad();
    await submit(
      t,
      g,
      answers({ profile: PROFILE, mood: 3, memo: "사라지고 싶어요." }),
    );
    const q = `select excerpt from public.crisis_signals where graduate_id = $1`;
    expect(await t.asUser(counselor, q, [g])).toEqual([
      { excerpt: "사라지고 싶어요." },
    ]);
    expect(await t.asUser(g, q, [g])).toHaveLength(0);
    expect(await t.asUser(other, q, [g])).toHaveLength(0);
    expect(await t.asUser(admin, q, [g])).toHaveLength(0);
    await expect(t.asAnon(q, [g])).rejects.toThrow(/permission denied/);
    await expect(
      t.asUser(
        counselor,
        `update public.crisis_signals set excerpt = null where graduate_id = $1`,
        [g],
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("다른 상담사는 남의 위기 연락 할 일을 못 본다", async () => {
    const g = await newGrad();
    await submit(t, g, answers({ profile: PROFILE, mood: 1 }));
    const [s] = await signalsOf(g);
    expect(
      await t.asUser(
        other,
        `select 1 from public.counselor_tasks where id = $1`,
        [s.task_id],
      ),
    ).toHaveLength(0);
    expect(
      await t.asUser(
        counselor,
        `select 1 from public.counselor_tasks where id = $1`,
        [s.task_id],
      ),
    ).toHaveLength(1);
  });
});

describe("영업시간 기한 (crisis_due)", () => {
  type Due = { after_hours: boolean; due_at: string };
  const due = async (now: string) =>
    (
      await t.sql<{ d: Due }>(
        `select public.crisis_due($1::timestamptz) as d`,
        [now],
      )
    )[0].d;

  it("평일 영업시간 안이면 그날 18:00 KST", async () => {
    // 2026-12-14(월) 10:00 KST
    const d = await due("2026-12-14T01:00:00Z");
    expect(d.after_hours).toBe(false);
    expect(new Date(d.due_at).toISOString()).toBe("2026-12-14T09:00:00.000Z");
  });

  it("금요일 밤이면 다음 영업일(월) 12:00 KST, 평일 새벽이면 그날 12:00", async () => {
    const fri = await due("2026-12-18T13:00:00Z"); // 금 22:00 KST
    expect(fri.after_hours).toBe(true);
    expect(new Date(fri.due_at).toISOString()).toBe("2026-12-21T03:00:00.000Z");
    const dawn = await due("2026-12-15T22:00:00Z"); // 수 07:00 KST
    expect(new Date(dawn.due_at).toISOString()).toBe(
      "2026-12-16T03:00:00.000Z",
    );
  });
});
