import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  PROFILE,
  answers,
  errorOf,
  insertCheckin,
  makeGraduate,
  makeStaff,
  submit,
} from "./graduate-helpers";
import {
  CHECKIN_NEED,
  CHECKIN_STAGE,
  CHECKIN_STATUS,
  CONTACT_CHANNEL_PREF,
  CONTACT_TIME,
  DEGREE,
  DESIRED_EMPLOYMENT_TYPE,
  DESIRED_REGION,
  JOB_CATEGORY,
} from "@/lib/codes";

/** 계획서 E4: save_checkin_draft, submit_checkin (설계서 "3분 체크인 문항") */

let t: TestDb;
let counselor: string;

beforeAll(async () => {
  t = await createTestDb();
  counselor = await makeStaff(t, "counselor");
});
afterAll(() => t.close());

const invited = () =>
  makeGraduate(t, { status: "invited", counselorId: counselor });

describe("SQL 코드 라벨이 lib/codes.ts와 같다", () => {
  it.each([
    ["checkin_status", CHECKIN_STATUS],
    ["job", JOB_CATEGORY],
    ["desired_region", DESIRED_REGION],
    ["desired_employment_type", DESIRED_EMPLOYMENT_TYPE],
    ["checkin_stage", CHECKIN_STAGE],
    ["checkin_need", CHECKIN_NEED],
    ["contact_channel_pref", CONTACT_CHANNEL_PREF],
    ["contact_time", CONTACT_TIME],
    ["degree", DEGREE],
  ] as const)("%s", async (kind, table) => {
    const rows = await t.sql<{ code: string; label: string | null }>(
      `select c as code, public.code_label($1, c) as label from unnest($2::text[]) c`,
      [kind, table.codes],
    );
    expect(Object.fromEntries(rows.map((r) => [r.code, r.label]))).toEqual(
      table.labels,
    );
    const [none] = await t.sql<{ l: string | null }>(
      `select public.code_label($1, 'nope') as l`,
      [kind],
    );
    expect(none.l).toBeNull();
  });
});

describe("문항 검증 (invalid_answer)", () => {
  let g: string;
  beforeAll(async () => {
    g = await invited();
  });

  it.each([
    ["상태 코드가 10개 밖", { status: "unemployed" }, "status"],
    [
      "직무 4개",
      { desired_jobs: ["marketing", "sales", "it", "design"] },
      "desired_jobs",
    ],
    ["직무 중복", { desired_jobs: ["marketing", "marketing"] }, "desired_jobs"],
    ["직무 대분류 밖", { desired_jobs: ["astronaut"] }, "desired_jobs"],
    ["지역 코드 밖", { desired_region: "seoul" }, "desired_region"],
    [
      "고용형태 코드 밖",
      { desired_employment_type: "part_time" },
      "desired_employment_type",
    ],
    ["단계 코드 밖", { stage: "hired" }, "stage"],
    ["도움 코드 밖", { needs: ["money"] }, "needs"],
    ["마음 0", { mood: 0 }, "mood"],
    ["마음 6", { mood: 6 }, "mood"],
    ["마음 소수", { mood: 2.5 }, "mood"],
    ["마음 문자열", { mood: "3" }, "mood"],
    ["메모 201자", { memo: "가".repeat(201) }, "memo"],
    ["모르는 키", { hacked: true }, "hacked"],
    [
      "프로필 학위 코드 밖",
      { profile: { ...PROFILE, degree: "phd" } },
      "profile.degree",
    ],
    [
      "프로필 졸업일 형식",
      { profile: { ...PROFILE, grad_date: "2025/02/20" } },
      "profile.grad_date",
    ],
    [
      "프로필 전화번호",
      { profile: { ...PROFILE, phone: "abc" } },
      "profile.phone",
    ],
    ["프로필 모르는 키", { profile: { ...PROFILE, rrn: "x" } }, "profile.rrn"],
  ])("%s", async (_name, over, detail) => {
    const e = await errorOf(
      submit(t, g, answers({ profile: PROFILE, ...over })),
    );
    expect(e.message).toBe("invalid_answer");
    expect(e.detail).toBe(detail);
  });

  it("필수: 상태·마음, 첫 회 프로필", async () => {
    const noStatus: Record<string, unknown> = answers({ profile: PROFILE });
    delete noStatus.status;
    expect((await errorOf(submit(t, g, noStatus))).detail).toBe("status");
    expect(
      (await errorOf(submit(t, g, answers({ profile: PROFILE, mood: null }))))
        .detail,
    ).toBe("mood");
    expect((await errorOf(submit(t, g, answers()))).detail).toBe("profile");
  });

  it("명단에 없어 학과·졸업일이 빈 졸업생은 프로필로 채워야 한다", async () => {
    const pending = await makeGraduate(t, {
      status: "invited",
      dept: null,
      gradDate: null,
    });
    const e = await errorOf(
      submit(t, pending, answers({ profile: { phone: "010-1111-2222" } })),
    );
    expect(e.detail).toBe("profile.dept");
    const r = await submit(t, pending, answers({ profile: PROFILE }));
    expect(r.first_checkin).toBe(true);
    const [row] = await t.sql<{
      dept: string;
      grad_date: string;
      contact_prefs: Record<string, string>;
    }>(
      `select dept, grad_date::text, contact_prefs from public.graduates where user_id = $1`,
      [pending],
    );
    expect(row).toMatchObject({ dept: "가상학과", grad_date: "2025-02-20" });
    expect(row.contact_prefs).toMatchObject({
      channel: "email",
      available_time: "afternoon",
    });
  });

  it("검증에 실패하면 아무것도 저장되지 않는다", async () => {
    const rows = await t.sql(
      `select 1 from public.checkins where graduate_id = $1`,
      [g],
    );
    expect(rows).toHaveLength(0);
  });
});

describe("임시 저장과 이어 하기", () => {
  it("답한 데까지 저장, 다시 저장하면 덮어쓰고, 제출하면 지운다", async () => {
    const g = await invited();
    const [r1] = await t.asUser<{ r: { answers: unknown } }>(
      g,
      `select public.save_checkin_draft($1::jsonb) as r`,
      [JSON.stringify({ step: 1, status: "job_seeking" })],
    );
    expect(r1.r.answers).toEqual({ step: 1, status: "job_seeking" });
    await t.asUser(g, `select public.save_checkin_draft($1::jsonb)`, [
      JSON.stringify({ step: 2, status: "job_seeking", desired_jobs: ["it"] }),
    ]);
    // 다음 접속: 본인 임시 저장을 읽어 이어 한다
    const drafts = await t.asUser<{
      answers: { step: number; desired_jobs: string[] };
    }>(g, `select answers from public.checkin_drafts`);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].answers).toMatchObject({ step: 2, desired_jobs: ["it"] });

    // 임시 저장도 값 검증은 한다 (필수 문항은 보지 않음)
    expect(
      (
        await errorOf(
          t.asUser(g, `select public.save_checkin_draft('{"mood": 9}')`),
        )
      ).message,
    ).toBe("invalid_answer");

    await submit(t, g, answers({ desired_jobs: ["it"], profile: PROFILE }));
    expect(
      await t.sql(
        `select 1 from public.checkin_drafts where graduate_id = $1`,
        [g],
      ),
    ).toHaveLength(0);
  });

  it("다른 졸업생의 임시 저장은 보이지 않는다", async () => {
    const a = await invited();
    const b = await invited();
    await t.asUser(a, `select public.save_checkin_draft('{"step": 1}')`);
    expect(
      await t.asUser(b, `select 1 from public.checkin_drafts`),
    ).toHaveLength(0);
  });
});

describe("제출 결과와 상태", () => {
  it("첫 체크인: 초대됨 → 활동 중, 30일 뒤 다음 체크인, 추천 생성", async () => {
    const g = await invited();
    await t.sql(
      `insert into public.programs (type, title, job_tags, selection_type, capacity, apply_opens_at, apply_closes_at)
       values ('training', '가상 교육', '{marketing}', 'first_come', 20, now() - interval '1 day', now() + interval '20 day')`,
    );
    const r = await submit(
      t,
      g,
      answers({ profile: PROFILE, elapsed_seconds: 95 }),
    );
    expect(r).toMatchObject({
      first_checkin: true,
      duplicate: false,
      graduate_status: "active",
      status_changes: [{ from: "invited", to: "active" }],
      next_step: null,
      show_help_card: false,
      show_counseling_prompt: false,
      help_contacts: null,
      profile_mismatch: [],
    });
    expect(r.recommendation_count).toBeGreaterThan(0);
    const days =
      (Date.parse(r.next_checkin_at!) - Date.parse(r.created_at)) / 86_400_000;
    expect(days).toBeCloseTo(30, 5);
    const hist = await t.sql<{ to_status: string; actor_type: string }>(
      `select to_status, actor_type from public.status_history where graduate_id = $1 order by created_at`,
      [g],
    );
    expect(hist.at(-1)).toEqual({ to_status: "active", actor_type: "self" });
    const [ev] = await t.sql<{
      props: {
        first_checkin: boolean;
        elapsed_seconds: number;
        risk_level: string;
      };
    }>(
      `select props from public.events where name = 'checkin_completed' order by id desc limit 1`,
    );
    expect(ev.props).toMatchObject({
      first_checkin: true,
      elapsed_seconds: 95,
    });
    expect(["watch", "caution", "urgent"]).toContain(ev.props.risk_level);
  });

  it("명단에서 온 학과는 바꾸지 않고 profile_mismatch로 알린다", async () => {
    const g = await invited();
    const r = await submit(
      t,
      g,
      answers({ profile: { ...PROFILE, dept: "다른학과" } }),
    );
    expect(r.profile_mismatch).toEqual(["dept"]);
    const [row] = await t.sql<{ dept: string; phone: string }>(
      `select dept, phone from public.graduates where user_id = $1`,
      [g],
    );
    expect(row).toEqual({ dept: "가상학과", phone: "010-1234-5678" });
  });

  it("매월 체크인은 바뀐 항목만 보내도 된다 (나머지는 직전 답), 하루 여러 번이면 마지막이 현재", async () => {
    const g = await invited();
    await submit(t, g, answers({ profile: PROFILE, mood: 4, memo: "첫 메모" }));
    const r2 = await submit(t, g, { mood: 3 });
    expect(r2.first_checkin).toBe(false);
    const r3 = await submit(t, g, { mood: 5, desired_jobs: ["sales"] });
    const rows = await t.sql<{
      id: string;
      mood: number;
      desired_jobs: string[];
      stage: string;
      memo: string | null;
    }>(
      `select id, mood, desired_jobs, stage, memo from public.checkins where graduate_id = $1 order by created_at`,
      [g],
    );
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({
      mood: 3,
      desired_jobs: ["marketing"],
      stage: "documents",
      memo: null,
    });
    expect(rows[2]).toMatchObject({
      id: r3.checkin_id,
      mood: 5,
      desired_jobs: ["sales"],
    });
  });

  it("같은 답을 연달아 보내면 한 번만 저장한다 (연타)", async () => {
    const g = await invited();
    await submit(t, g, answers({ profile: PROFILE }));
    const a = await submit(t, g, answers({ mood: 2 }));
    const b = await submit(t, g, answers({ mood: 2 }));
    expect(b.duplicate).toBe(true);
    expect(b.checkin_id).toBe(a.checkin_id);
    expect(
      await t.sql(`select 1 from public.checkins where graduate_id = $1`, [g]),
    ).toHaveLength(2);
  });

  it('"취업했어요" → 취업 확인 대기, 다음 화면은 취업 등록, 리마인드 멈춤', async () => {
    const g = await invited();
    const r = await submit(
      t,
      g,
      answers({ profile: PROFILE, status: "employed" }),
    );
    expect(r.graduate_status).toBe("pending_employment");
    expect(r.status_changes).toEqual([
      { from: "invited", to: "active" },
      { from: "active", to: "pending_employment" },
    ]);
    expect(r.next_step).toBe("report_employment");
    expect(r.next_checkin_at).toBeNull();
  });

  it('"잠시 쉬는 중" → 휴식, 60일 주기 / 다시 구직 → 활동 중', async () => {
    const g = await invited();
    const r = await submit(
      t,
      g,
      answers({ profile: PROFILE, status: "resting" }),
    );
    expect(r.graduate_status).toBe("resting");
    expect(
      (Date.parse(r.next_checkin_at!) - Date.parse(r.created_at)) / 86_400_000,
    ).toBeCloseTo(60, 5);
    const r2 = await submit(t, g, answers({ status: "job_seeking", mood: 3 }));
    expect(r2.status_changes).toEqual([{ from: "resting", to: "active" }]);
  });

  it("휴식에서 바로 면접 진행 중이면 활동 중을 거쳐 면접 중 (전이표를 따라)", async () => {
    const g = await invited();
    await submit(t, g, answers({ profile: PROFILE, status: "resting" }));
    const r = await submit(t, g, answers({ stage: "interviewing" }));
    expect(r.status_changes).toEqual([
      { from: "resting", to: "active" },
      { from: "active", to: "interviewing" },
    ]);
  });

  it("군 복무·해외 체류는 리마인드 90일", async () => {
    const g = await invited();
    const r = await submit(
      t,
      g,
      answers({ profile: PROFILE, status: "military" }),
    );
    expect(r.graduate_status).toBe("active");
    expect(
      (Date.parse(r.next_checkin_at!) - Date.parse(r.created_at)) / 86_400_000,
    ).toBeCloseTo(90, 5);
    const r2 = await submit(t, g, answers({ status: "abroad", mood: 3 }));
    expect(
      (Date.parse(r2.next_checkin_at!) - Date.parse(r2.created_at)) /
        86_400_000,
    ).toBeCloseTo(90, 5);
  });

  it("연락 끊김·종결 졸업생이 체크인하면 활동 중으로 돌아온다", async () => {
    const lost = await makeGraduate(t, { status: "lost_contact" });
    await insertCheckin(t, lost, { created_at: "2026-01-01T00:00:00Z" });
    expect((await submit(t, lost, answers())).status_changes).toEqual([
      { from: "lost_contact", to: "active" },
    ]);
    const closed = await makeGraduate(t, { status: "closed" });
    await insertCheckin(t, closed, { created_at: "2026-01-01T00:00:00Z" });
    expect((await submit(t, closed, answers())).graduate_status).toBe("active");
  });

  it("마음 2 또는 생활·심리 지원 → 상담 버튼과 연락처", async () => {
    const g = await invited();
    const r = await submit(t, g, answers({ profile: PROFILE, mood: 2 }));
    expect(r.show_counseling_prompt).toBe(true);
    expect(r.show_help_card).toBe(false);
    const r2 = await submit(t, g, answers({ mood: 4, needs: ["wellbeing"] }));
    expect(r2.show_counseling_prompt).toBe(true);
    expect(r2.help_contacts!.map((c) => c.phone)).toContain("109");
  });
});

describe("권한", () => {
  it("로그인 전·상담사·졸업생 아닌 계정은 제출할 수 없다", async () => {
    await expect(
      t.asAnon(`select public.submit_checkin('{}')`),
    ).rejects.toThrow(/permission denied/);
    expect((await errorOf(submit(t, counselor, answers()))).message).toBe(
      "forbidden",
    );
    const noRow = await t.createAuthUser("no-graduate-row@example.test");
    expect((await errorOf(submit(t, noRow, answers()))).message).toBe(
      "not_registered",
    );
  });

  it("체크인은 RPC로만 쓴다 (직접 insert 불가), 다른 사람 체크인은 안 보인다", async () => {
    const a = await invited();
    const b = await invited();
    await submit(t, a, answers({ profile: PROFILE, memo: "비밀 메모" }));
    await expect(
      t.asUser(
        a,
        `insert into public.checkins (graduate_id, status) values ($1, 'job_seeking')`,
        [a],
      ),
    ).rejects.toThrow(/permission denied/);
    expect(
      await t.asUser(
        b,
        `select memo from public.checkins where graduate_id = $1`,
        [a],
      ),
    ).toHaveLength(0);
    // 마음 상태·메모: 담당 상담사는 읽고, 다른 상담사·관리자는 못 읽는다 (기존 RLS 유지)
    expect(
      await t.asUser(
        counselor,
        `select memo from public.checkins where graduate_id = $1`,
        [a],
      ),
    ).toEqual([{ memo: "비밀 메모" }]);
    const other = await makeStaff(t, "counselor");
    const admin = await makeStaff(t, "admin");
    expect(
      await t.asUser(
        other,
        `select 1 from public.checkins where graduate_id = $1`,
        [a],
      ),
    ).toHaveLength(0);
    expect(
      await t.asUser(
        admin,
        `select 1 from public.checkins where graduate_id = $1`,
        [a],
      ),
    ).toHaveLength(0);
  });
});
