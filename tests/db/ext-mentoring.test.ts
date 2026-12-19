import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { createGraduate, createStaff } from "./fixtures";
import { call, notificationsOf, type Json } from "./staff-fixtures";
import { recommendMentors, type MentorCandidate } from "@/lib/mentoring/match";
import { fillVideoLinkTemplate } from "@/lib/mentoring/video-link";

/**
 * X12 동문 멘토링 매칭: 권한, 기능 스위치, 멘토 자격·재직 확인, 신청 멱등·한도, 7일 만료, 일정·화상 링크,
 * 후기 비공개, 신고 → 즉시 중단 → 관리자 검토, 연락처 비공개, 추천 순수 함수와 SQL 결과 일치, 활동 확인서.
 * 데이터는 모두 가상이다.
 */

let t: TestDb;
let admin: string;
let c1: string;
let c2: string;
let seq = 0;

const PROFILE = {
  job: "marketing",
  industry: "media",
  years: 2,
  region: "capital",
  topics: ["job_intro", "documents"],
  monthly_limit: 2,
  company_name: "가상미디어",
  company_public: false,
  intro: "마케팅 2년 차예요",
  agree_rules: true,
};

const Q3 = [
  "어떤 일을 하나요?",
  "서류는 어떻게 준비했나요?",
  "첫해는 어땠나요?",
];

async function grad(opts: { dept?: string; counselor?: string | null } = {}) {
  seq += 1;
  return createGraduate(t, {
    email: `mt-${seq}@example.test`,
    name: `가상멘토링${seq}`,
    studentNo: `MT${String(seq).padStart(6, "0")}`,
    dept: opts.dept ?? "가상학과",
    counselorId: opts.counselor === undefined ? c1 : opts.counselor,
  });
}

async function employ(g: string) {
  await t.sql(
    `insert into public.employments (graduate_id, company, job_title, start_date, verified_at, verified_by)
     values ($1, '가상회사', '가상 직무', current_date - 100, now() - interval '90 days', $2)`,
    [g, c1],
  );
  await t.sql(
    `update public.graduates set status = 'pending_employment' where user_id = $1`,
    [g],
  );
  await t.sql(
    `update public.graduates set status = 'employed' where user_id = $1`,
    [g],
  );
}

async function checkin(g: string, jobs: string[], region: string) {
  await t.sql(
    `insert into public.checkins (graduate_id, status, desired_jobs, desired_region, stage, needs, mood)
     values ($1, 'job_seeking', $2, $3, 'documents', '{}', 3)`,
    [g, jobs, region],
  );
}

/** 취업 확인된 동문을 멘토로 등록하고 담당 상담사(c1)가 승인한다 */
async function mentor(
  profile: Partial<typeof PROFILE> = {},
  opts: { dept?: string } = {},
) {
  const g = await grad({ dept: opts.dept });
  await employ(g);
  await call(t, g, "register_mentor($1::jsonb)", [
    JSON.stringify({ ...PROFILE, ...profile }),
  ]);
  await call(t, c1, "review_mentor($1, true)", [g]);
  return g;
}

async function mentee(dept = "가상학과") {
  const g = await grad({ dept });
  await checkin(g, ["marketing"], "capital");
  return g;
}

async function request(
  menteeId: string,
  mentorId: string,
  topic = "job_intro",
) {
  return call(t, menteeId, "request_mentor($1, $2, $3::text[])", [
    mentorId,
    topic,
    Q3,
  ]);
}

async function setFlag(enabled: boolean) {
  await t.sql(
    `update public.feature_flags set enabled = $1 where name = 'mentoring'`,
    [enabled],
  );
}

async function setSetting(key: string, value: unknown) {
  await t.sql(`update public.settings set value = $2::jsonb where key = $1`, [
    key,
    JSON.stringify(value),
  ]);
}

/** 수락 → 시간 제시 → 선택까지. scheduledAt을 과거로 옮기면 대화가 끝난 것으로 본다 */
async function scheduled(menteeId: string, mentorId: string) {
  const r = await request(menteeId, mentorId);
  await call(t, mentorId, "respond_mentor_request($1, true)", [r.request_id]);
  const slots = [2, 3, 4].map((d) =>
    new Date(Date.now() + d * 86400_000).toISOString(),
  );
  await call(t, mentorId, "propose_mentor_slots($1, $2::timestamptz[])", [
    r.request_id,
    slots,
  ]);
  await call(t, menteeId, "choose_mentor_slot($1, $2)", [
    r.request_id,
    slots[0],
  ]);
  return r.request_id as string;
}

async function finish(requestId: string, daysAgo = 1) {
  await t.sql(
    `update public.mentor_sessions set scheduled_at = now() - make_interval(days => $2) where request_id = $1`,
    [requestId, daysAgo],
  );
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await createStaff(t, "mt-admin@example.test", "admin", "관리자");
  c1 = await createStaff(t, "mt-c1@example.test", "counselor", "상담사 하나");
  c2 = await createStaff(t, "mt-c2@example.test", "counselor", "상담사 두리");
  await setFlag(true);
});
afterAll(() => t.close());

describe("권한과 기능 스위치", () => {
  it("anon은 멘토링 함수를 실행할 수 없다", async () => {
    await expect(t.asAnon(`select public.mentoring_status()`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      t.asAnon(`select public.mentoring_expire(now())`),
    ).rejects.toThrow(/permission denied/);
  });

  it("졸업생은 예약 작업 함수를 부를 수 없다", async () => {
    const g = await grad();
    await expect(call(t, g, "mentoring_expire(now())")).rejects.toThrow(
      /permission denied/,
    );
  });

  it("기능 스위치가 꺼져 있으면 상태는 enabled=false, 다른 RPC는 부를 수 없다 (20261219006000)", async () => {
    const g = await grad();
    await setFlag(false);
    try {
      expect(await call(t, g, "mentoring_status()")).toEqual({
        enabled: false,
      });
      await expect(call(t, g, "mentor_recommendations()")).rejects.toThrow(
        /feature_disabled|permission denied/,
      );
      await expect(
        call(t, c1, "invite_mentor($1)", ["MT000001"]),
      ).rejects.toThrow(/feature_disabled|permission denied/);
    } finally {
      await setFlag(true);
    }
  });

  it("상담사·관리자는 졸업생 RPC를, 졸업생은 상담사 RPC를 쓸 수 없다", async () => {
    const m = await mentor();
    const g = await grad();
    await expect(
      call(t, c1, "request_mentor($1, 'job_intro', $2::text[])", [m, Q3]),
    ).rejects.toThrow(/forbidden/);
    await expect(call(t, g, "staff_mentoring_overview()")).rejects.toThrow(
      /forbidden/,
    );
    await expect(call(t, g, "review_mentor($1, true)", [m])).rejects.toThrow(
      /forbidden/,
    );
  });

  it("테이블 직접 읽기: 남의 멘토 행·신청은 보이지 않고, 후기가 든 mentor_sessions와 신고는 관리자만", async () => {
    const m = await mentor();
    const me = await mentee();
    const other = await grad();
    const rid = await scheduled(me, m);
    expect(
      await t.asUser(other, `select * from public.mentors where user_id = $1`, [
        m,
      ]),
    ).toEqual([]);
    expect(
      await t.asUser(
        other,
        `select * from public.mentor_requests where id = $1`,
        [rid],
      ),
    ).toEqual([]);
    expect(
      await t.asUser(me, `select * from public.mentor_requests where id = $1`, [
        rid,
      ]),
    ).toHaveLength(1);
    expect(await t.asUser(me, `select * from public.mentor_sessions`)).toEqual(
      [],
    );
    expect(await t.asUser(m, `select * from public.mentor_sessions`)).toEqual(
      [],
    );
    expect(await t.asUser(c1, `select * from public.mentor_sessions`)).toEqual(
      [],
    );
    expect(
      (
        await t.asUser(
          admin,
          `select * from public.mentor_sessions where request_id = $1`,
          [rid],
        )
      ).length,
    ).toBe(1);
    await expect(
      t.asUser(
        me,
        `update public.mentor_requests set status = 'completed' where id = '${rid}'`,
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("멘토 등록과 재직 확인", () => {
  it("취업 확인 기록도 초대도 없으면 not_eligible", async () => {
    const g = await grad();
    await expect(
      call(t, g, "register_mentor($1::jsonb)", [JSON.stringify(PROFILE)]),
    ).rejects.toThrow(/not_eligible/);
  });

  it("금지 사항에 동의해야 하고, 칸 검사 오류는 detail에 칸 이름", async () => {
    const g = await grad();
    await employ(g);
    for (const [patch, field] of [
      [{ agree_rules: false }, "agree_rules"],
      [{ job: "nope" }, "job"],
      [{ topics: [] }, "topics"],
      [{ monthly_limit: 0 }, "monthly_limit"],
      [{ monthly_limit: 99 }, "monthly_limit"],
      [{ company_name: " " }, "company_name"],
    ] as const) {
      const [row] = await t
        .asUser<{ r: Json }>(
          g,
          `select public.register_mentor($1::jsonb) as r`,
          [JSON.stringify({ ...PROFILE, ...patch })],
        )
        .catch((e: { message: string; detail?: string }) => {
          expect(e.message).toBe("invalid_input");
          expect(e.detail).toBe(field);
          return [{ r: null }];
        });
      expect(row.r).toBeNull();
    }
  });

  it("취업 확인된 동문 → 재직 확인 대기, 담당 상담사에게 알림. 같은 값 다시 보내면 바뀌지 않는다", async () => {
    const g = await grad();
    await employ(g);
    const r1 = await call(t, g, "register_mentor($1::jsonb)", [
      JSON.stringify(PROFILE),
    ]);
    expect(r1).toEqual({ status: "pending", changed: true, submitted: true });
    const r2 = await call(t, g, "register_mentor($1::jsonb)", [
      JSON.stringify(PROFILE),
    ]);
    expect(r2).toEqual({ status: "pending", changed: false, submitted: false });
    expect(
      (await notificationsOf(t, c1, "mentor_registration_pending")).filter(
        (n) => n.payload.mentor_id === g,
      ),
    ).toHaveLength(1);
    const [m] = await t.sql<{
      dept: string;
      source: string;
      rules_agreed_at: Date | null;
    }>(
      `select dept, source, rules_agreed_at from public.mentors where user_id = $1`,
      [g],
    );
    expect(m.dept).toBe("가상학과");
    expect(m.source).toBe("employment");
    expect(m.rules_agreed_at).not.toBeNull();
    const st = await call(t, g, "mentoring_status()");
    expect(st.eligibility).toBe("employment");
    expect(st.mentor.status).toBe("pending");
  });

  it("담당이 아닌 상담사는 승인할 수 없고, 반려는 사유가 필요하다. 승인은 멱등", async () => {
    const g = await grad();
    await employ(g);
    await call(t, g, "register_mentor($1::jsonb)", [JSON.stringify(PROFILE)]);
    await expect(call(t, c2, "review_mentor($1, true)", [g])).rejects.toThrow(
      /forbidden/,
    );
    await expect(call(t, c1, "review_mentor($1, false)", [g])).rejects.toThrow(
      /reason_required/,
    );
    expect(await call(t, c1, "review_mentor($1, true)", [g])).toEqual({
      mentor_id: g,
      status: "approved",
    });
    expect(await call(t, c1, "review_mentor($1, true)", [g])).toEqual({
      mentor_id: g,
      status: "approved",
    });
    expect(await notificationsOf(t, g, "mentor_reviewed")).toHaveLength(1);
  });

  it("승인된 멘토가 회사명을 바꾸면 다시 확인을 받는다", async () => {
    const m = await mentor();
    const r = await call(t, m, "register_mentor($1::jsonb)", [
      JSON.stringify({ ...PROFILE, company_name: "다른가상회사" }),
    ]);
    expect(r.status).toBe("pending");
    const r2 = await call(t, m, "register_mentor($1::jsonb)", [
      JSON.stringify({
        ...PROFILE,
        company_name: "다른가상회사",
        intro: "바꾼 소개",
      }),
    ]);
    expect(r2).toMatchObject({
      status: "pending",
      changed: true,
      submitted: false,
    });
  });

  it("팀이 초대한 동문은 취업 기록 없이 등록할 수 있다. 초대는 멱등", async () => {
    const g = await grad({ counselor: null });
    const [{ student_no }] = await t.sql<{ student_no: string }>(
      `select student_no from public.graduates where user_id = $1`,
      [g],
    );
    const a = await call(t, c2, "invite_mentor($1)", [student_no]);
    expect(a).toEqual({ mentor_id: g, status: "invited", created: true });
    expect((await call(t, c2, "invite_mentor($1)", [student_no])).created).toBe(
      false,
    );
    expect(await notificationsOf(t, g, "mentor_invited")).toHaveLength(1);
    expect((await call(t, g, "mentoring_status()")).eligibility).toBe(
      "invited",
    );
    const r = await call(t, g, "register_mentor($1::jsonb)", [
      JSON.stringify(PROFILE),
    ]);
    expect(r.status).toBe("pending");
    // 담당 상담사가 없으면 관리자에게 알림, 관리자가 승인
    expect(
      (await notificationsOf(t, admin, "mentor_registration_pending")).some(
        (n) => n.payload.mentor_id === g,
      ),
    ).toBe(true);
    await expect(call(t, c2, "review_mentor($1, true)", [g])).rejects.toThrow(
      /forbidden/,
    );
    expect((await call(t, admin, "review_mentor($1, true)", [g])).status).toBe(
      "approved",
    );
    await expect(
      call(t, c1, "invite_mentor($1)", ["NOPE0000"]),
    ).rejects.toThrow(/not_found/);
  });
});

describe("신청", () => {
  it("질문은 3개, 주제는 멘토가 고른 것 중에서. 자기 자신에게는 신청할 수 없다", async () => {
    const m = await mentor();
    const me = await mentee();
    await expect(
      call(t, me, "request_mentor($1, 'job_intro', $2::text[])", [
        m,
        Q3.slice(0, 2),
      ]),
    ).rejects.toThrow(/invalid_input/);
    await expect(request(me, m, "interview")).rejects.toThrow(/invalid_input/);
    await expect(request(m, m)).rejects.toThrow(/invalid_input/);
  });

  it("같은 멘토에게 다시 보내면 같은 신청을 돌려준다(멱등). 멘토에게 알림 1건", async () => {
    const m = await mentor();
    const me = await mentee();
    const a = await request(me, m);
    const b = await request(me, m);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.request_id).toBe(a.request_id);
    expect(await notificationsOf(t, m, "mentor_request_received")).toHaveLength(
      1,
    );
    const exp = new Date(a.expires_at).getTime() - Date.now();
    expect(Math.round(exp / 86400_000)).toBe(7);
  });

  it("멘티는 동시에 2건까지 (request_limit). 하나가 끝나면 다시 신청할 수 있다", async () => {
    const [m1, m2, m3] = [await mentor(), await mentor(), await mentor()];
    const me = await mentee();
    const r1 = await request(me, m1);
    await request(me, m2);
    await expect(request(me, m3)).rejects.toThrow(/request_limit/);
    await call(t, m1, "respond_mentor_request($1, false)", [r1.request_id]);
    expect((await request(me, m3)).created).toBe(true);
  });

  it("멘토의 이번 달 남은 대화가 없으면 mentor_full, 추천에서도 빠진다", async () => {
    const m = await mentor({ monthly_limit: 1, job: "it" });
    const a = await mentee();
    const b = await mentee();
    await request(a, m);
    await expect(request(b, m)).rejects.toThrow(/mentor_full/);
    const recs = (await call(
      t,
      b,
      "mentor_recommendations(100)",
    )) as unknown as Json[];
    expect(recs.map((r) => r.mentor_id)).not.toContain(m);
    const p = await call(t, b, "mentor_profile($1)", [m]);
    expect(p.can_request).toBe(false);
    expect(p.blocked_reason).toBe("mentor_full");
  });

  it("7일이 지나면 예약 작업이 만료시키고 멘티에게 알린다. 만료 뒤 수락은 request_expired, 한도에서도 빠진다", async () => {
    const m = await mentor({ monthly_limit: 1 });
    const me = await mentee();
    const r = await request(me, m);
    await t.sql(
      `update public.mentor_requests set expires_at = now() - interval '1 minute' where id = $1`,
      [r.request_id],
    );
    // 예약 작업 전에도 화면·한도는 만료로 본다
    const view = await call(t, me, "my_mentor_requests()");
    expect(view.as_mentee.find((x: Json) => x.id === r.request_id).state).toBe(
      "expired",
    );
    const [{ n }] = await t.asService<{ n: number }>(
      `select public.mentoring_expire(now()) as n`,
    );
    expect(n).toBeGreaterThanOrEqual(1);
    const [{ n: again }] = await t.asService<{ n: number }>(
      `select public.mentoring_expire(now()) as n`,
    );
    expect(again).toBe(0);
    expect(await notificationsOf(t, me, "mentor_request_expired")).toHaveLength(
      1,
    );
    await expect(
      call(t, m, "respond_mentor_request($1, true)", [r.request_id]),
    ).rejects.toThrow(/request_expired/);
    // 만료된 건은 멘토 월 한도에서 빠진다
    expect((await request(await mentee(), m)).created).toBe(true);
  });

  it("수락·거절은 멘토만, 같은 답은 멱등. 수락하면 일정 행이 생긴다", async () => {
    const m = await mentor();
    const me = await mentee();
    const other = await grad();
    const r = await request(me, m);
    await expect(
      call(t, me, "respond_mentor_request($1, true)", [r.request_id]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, other, "respond_mentor_request($1, true)", [r.request_id]),
    ).rejects.toThrow(/not_found/);
    expect(
      (await call(t, m, "respond_mentor_request($1, true)", [r.request_id]))
        .status,
    ).toBe("accepted");
    expect(
      (await call(t, m, "respond_mentor_request($1, true)", [r.request_id]))
        .status,
    ).toBe("accepted");
    await expect(
      call(t, m, "respond_mentor_request($1, false)", [r.request_id]),
    ).rejects.toThrow(/invalid_state/);
    expect(
      await notificationsOf(t, me, "mentor_request_answered"),
    ).toHaveLength(1);
    const [s] = await t.sql(
      `select * from public.mentor_sessions where request_id = $1`,
      [r.request_id],
    );
    expect(s).toBeTruthy();
  });

  it("대화 전에는 당사자 누구나 취소, 상대에게 알림. 취소는 멱등", async () => {
    const m = await mentor();
    const me = await mentee();
    const r = await request(me, m);
    expect(
      (await call(t, me, "cancel_mentor_request($1)", [r.request_id])).status,
    ).toBe("cancelled");
    expect(
      (await call(t, me, "cancel_mentor_request($1)", [r.request_id])).status,
    ).toBe("cancelled");
    expect(
      await notificationsOf(t, m, "mentor_request_cancelled"),
    ).toHaveLength(1);
  });
});

describe("일정과 화상 링크", () => {
  it("멘토가 시간 3개를 제시(개수·범위 검사) → 멘티가 하나 고름. 형식이 없으면 링크 없음", async () => {
    await setSetting("mentoring.video_link_template", "");
    const m = await mentor();
    const me = await mentee();
    const r = await request(me, m);
    await call(t, m, "respond_mentor_request($1, true)", [r.request_id]);
    const day = 86400_000;
    const slots = [2, 3, 4].map((d) =>
      new Date(Date.now() + d * day).toISOString(),
    );
    await expect(
      call(t, m, "propose_mentor_slots($1, $2::timestamptz[])", [
        r.request_id,
        slots.slice(0, 2),
      ]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, m, "propose_mentor_slots($1, $2::timestamptz[])", [
        r.request_id,
        [slots[0], slots[0], slots[1]],
      ]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, m, "propose_mentor_slots($1, $2::timestamptz[])", [
        r.request_id,
        [new Date(Date.now() + 3600_000).toISOString(), slots[1], slots[2]],
      ]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, me, "propose_mentor_slots($1, $2::timestamptz[])", [
        r.request_id,
        slots,
      ]),
    ).rejects.toThrow(/forbidden/);
    expect(
      (
        await call(t, m, "propose_mentor_slots($1, $2::timestamptz[])", [
          r.request_id,
          slots,
        ])
      ).changed,
    ).toBe(true);
    expect(
      (
        await call(t, m, "propose_mentor_slots($1, $2::timestamptz[])", [
          r.request_id,
          slots,
        ])
      ).changed,
    ).toBe(false);
    expect(await notificationsOf(t, me, "mentor_slots_proposed")).toHaveLength(
      1,
    );

    const view = await call(t, me, "my_mentor_requests()");
    expect(view.as_mentee.find((x: Json) => x.id === r.request_id).state).toBe(
      "choosing",
    );

    await expect(
      call(t, me, "choose_mentor_slot($1, $2)", [
        r.request_id,
        new Date(Date.now() + 9 * day).toISOString(),
      ]),
    ).rejects.toThrow(/invalid_input/);
    const c = await call(t, me, "choose_mentor_slot($1, $2)", [
      r.request_id,
      slots[1],
    ]);
    expect(new Date(c.scheduled_at).toISOString()).toBe(slots[1]);
    expect(c.video_url).toBeNull();
    // 같은 시간 다시 → 그대로, 다른 시간 → invalid_state, 일정 뒤 재제시 불가
    expect(
      (
        await call(t, me, "choose_mentor_slot($1, $2)", [
          r.request_id,
          slots[1],
        ])
      ).scheduled_at,
    ).toBe(c.scheduled_at);
    await expect(
      call(t, me, "choose_mentor_slot($1, $2)", [r.request_id, slots[2]]),
    ).rejects.toThrow(/invalid_state/);
    await expect(
      call(t, m, "propose_mentor_slots($1, $2::timestamptz[])", [
        r.request_id,
        slots,
      ]),
    ).rejects.toThrow(/invalid_state/);
    expect(
      await notificationsOf(t, me, "mentor_session_scheduled"),
    ).toHaveLength(1);
    expect(
      await notificationsOf(t, m, "mentor_session_scheduled"),
    ).toHaveLength(1);
  });

  it("관리자가 정한 형식으로 대화마다 다른 링크를 만든다", async () => {
    await setSetting(
      "mentoring.video_link_template",
      "https://video.example.test/itda/{code}?s={session}",
    );
    try {
      const m = await mentor({ monthly_limit: 5 });
      const r1 = await scheduled(await mentee(), m);
      const r2 = await scheduled(await mentee(), m);
      const rows = await t.sql<{ id: string; video_url: string }>(
        `select id, video_url from public.mentor_sessions where request_id = any($1::uuid[]) order by created_at`,
        [[r1, r2]],
      );
      for (const row of rows) {
        expect(row.video_url).toMatch(
          new RegExp(
            `^https://video\\.example\\.test/itda/[0-9a-f]{32}\\?s=${row.id}$`,
          ),
        );
      }
      expect(rows[0].video_url).not.toBe(rows[1].video_url);
    } finally {
      await setSetting("mentoring.video_link_template", "");
    }
  });

  it("링크 형식 규칙은 lib/mentoring/video-link.ts와 같다", async () => {
    const cases = [
      "",
      "   ",
      "http://insecure.example.test/{code}",
      "https://no-code.example.test/room",
      "https://ok.example.test/{code}",
      "  https://ok.example.test/{code}/{session}/{code}  ",
      "https://has space.example.test/{code}",
    ];
    const sid = "00000000-0000-4000-8000-000000000001";
    for (const tpl of cases) {
      const [{ v }] = await t.sql<{ v: string | null }>(
        `select public.mentoring_fill_video_link($1, 'abc', $2) as v`,
        [tpl, sid],
      );
      expect(v, tpl).toBe(fillVideoLinkTemplate(tpl, "abc", sid));
    }
  });
});

describe("후기 (상대에게 비공개)", () => {
  it("대화가 끝나기 전에는 review_not_open, 끝나면 양쪽이 따로 남기고 다시 보내도 고쳐지지 않는다", async () => {
    const m = await mentor();
    const me = await mentee();
    const rid = await scheduled(me, m);
    await expect(
      call(t, me, "submit_mentor_review($1, $2::int[], $3)", [
        rid,
        [5, 4, 5],
        "좋았어요",
      ]),
    ).rejects.toThrow(/review_not_open/);
    await finish(rid);
    await expect(
      call(t, me, "submit_mentor_review($1, $2::int[], $3)", [
        rid,
        [5, 6, 5],
        null,
      ]),
    ).rejects.toThrow(/invalid_input/);
    expect(
      (
        await call(t, me, "submit_mentor_review($1, $2::int[], $3)", [
          rid,
          [5, 4, 5],
          "멘티비밀후기",
        ])
      ).created,
    ).toBe(true);
    expect(
      (
        await call(t, me, "submit_mentor_review($1, $2::int[], $3)", [
          rid,
          [1, 1, 1],
          "고침",
        ])
      ).created,
    ).toBe(false);
    expect(
      (
        await call(t, m, "submit_mentor_review($1, $2::int[], $3)", [
          rid,
          [4, 4, 4],
          "멘토비밀후기",
        ])
      ).created,
    ).toBe(true);

    // 상대 후기는 어떤 화면 RPC에도 나오지 않는다
    const mentorView = JSON.stringify(await call(t, m, "my_mentor_requests()"));
    const menteeView = JSON.stringify(
      await call(t, me, "my_mentor_requests()"),
    );
    expect(mentorView).not.toContain("멘티비밀후기");
    expect(menteeView).not.toContain("멘토비밀후기");
    const mine = (await call(t, me, "my_mentor_requests()")).as_mentee.find(
      (x: Json) => x.id === rid,
    );
    expect(mine).toMatchObject({
      state: "done",
      my_reviewed: true,
      can_review: false,
    });

    // 예약 작업이 마친 것으로 바꾸고 양쪽에 후기 안내
    await t.asService(`select public.mentoring_expire(now())`);
    const [{ status }] = await t.sql<{ status: string }>(
      `select status from public.mentor_requests where id = $1`,
      [rid],
    );
    expect(status).toBe("completed");
    expect(await notificationsOf(t, m, "mentor_review_due")).toHaveLength(1);

    // 관리자 집계
    const o = await call(t, admin, "staff_mentoring_overview()");
    expect(o.stats.mentee_reviews.count).toBeGreaterThanOrEqual(1);
    expect(o.stats.comments.map((c: Json) => c.comment)).toContain(
      "멘티비밀후기",
    );
    const oc = await call(t, c1, "staff_mentoring_overview()");
    expect(oc.stats).toBeNull();
    expect(oc.reports).toBeNull();
  });
});

describe("신고", () => {
  it("접수 즉시 매칭이 멈추고 링크가 지워진다. 관리자·상대에게 알림, 다시 신고하면 같은 신고", async () => {
    await setSetting(
      "mentoring.video_link_template",
      "https://video.example.test/{code}",
    );
    const m = await mentor({ monthly_limit: 5 });
    const me = await mentee();
    const rid = await scheduled(me, m);
    await setSetting("mentoring.video_link_template", "");
    const r = await call(
      t,
      me,
      "report_mentor_match($1, 'money', $2, 'conversation')",
      [rid, "금전을 요구했어요"],
    );
    expect(r.created).toBe(true);
    expect(
      (
        await call(
          t,
          me,
          "report_mentor_match($1, 'money', null, 'conversation')",
          [rid],
        )
      ).report_id,
    ).toBe(r.report_id);
    const [row] = await t.sql<{
      status: string;
      video_url: string | null;
      stopped_at: Date | null;
    }>(
      `select r.status, s.video_url, s.stopped_at from public.mentor_requests r join public.mentor_sessions s on s.request_id = r.id where r.id = $1`,
      [rid],
    );
    expect(row.status).toBe("stopped");
    expect(row.video_url).toBeNull();
    expect(row.stopped_at).not.toBeNull();
    expect(
      (await notificationsOf(t, admin, "mentor_report_received")).length,
    ).toBeGreaterThanOrEqual(1);
    expect(await notificationsOf(t, m, "mentor_match_stopped")).toHaveLength(1);
    const v = (await call(t, m, "my_mentor_requests()")).as_mentor.find(
      (x: Json) => x.id === rid,
    );
    expect(v.state).toBe("stopped");
    expect(v.video_url).toBeNull();
  });

  it("관리자만 검토한다. 멘토 활동 중단이면 그 멘토의 다른 진행 중 신청도 멈춘다", async () => {
    const m = await mentor({ monthly_limit: 5 });
    const a = await mentee();
    const b = await mentee();
    const ra = await request(a, m);
    const rb = await request(b, m);
    const rep = await call(
      t,
      a,
      "report_mentor_match($1, 'sales', null, 'conversation')",
      [ra.request_id],
    );
    await expect(
      call(t, c1, "resolve_mentor_report($1, 'dismiss', '확인')", [
        rep.report_id,
      ]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      call(t, admin, "resolve_mentor_report($1, 'suspend_mentor', '')", [
        rep.report_id,
      ]),
    ).rejects.toThrow(/reason_required/);
    const res = await call(
      t,
      admin,
      "resolve_mentor_report($1, 'suspend_mentor', '영업 권유 확인')",
      [rep.report_id],
    );
    expect(res.resolution).toBe("mentor_suspended");
    expect(
      (
        await call(
          t,
          admin,
          "resolve_mentor_report($1, 'suspend_mentor', '다시')",
          [rep.report_id],
        )
      ).resolution,
    ).toBe("mentor_suspended");
    await expect(
      call(t, admin, "resolve_mentor_report($1, 'dismiss', '다시')", [
        rep.report_id,
      ]),
    ).rejects.toThrow(/invalid_state/);
    const [{ status }] = await t.sql<{ status: string }>(
      `select status from public.mentors where user_id = $1`,
      [m],
    );
    expect(status).toBe("suspended");
    const [{ status: rbStatus }] = await t.sql<{ status: string }>(
      `select status from public.mentor_requests where id = $1`,
      [rb.request_id],
    );
    expect(rbStatus).toBe("stopped");
    expect(await notificationsOf(t, b, "mentor_match_stopped")).toHaveLength(1);
    await expect(call(t, a, "mentor_profile($1)", [m])).rejects.toThrow(
      /not_found/,
    );
    // 활동 재개는 관리자만
    await expect(call(t, c1, "review_mentor($1, true)", [m])).rejects.toThrow(
      /invalid_state/,
    );
    expect((await call(t, admin, "review_mentor($1, true)", [m])).status).toBe(
      "approved",
    );
    const o = await call(t, admin, "staff_mentoring_overview()");
    expect(o.reports.find((p: Json) => p.id === rep.report_id).status).toBe(
      "resolved",
    );
  });
});

describe("연락처 비공개", () => {
  it("추천·상세·신청 목록 어디에도 상대 메일·전화·전체 이름이 없다", async () => {
    const m = await mentor({ company_public: false });
    const me = await mentee();
    const rid = await scheduled(me, m);
    const [mu] = await t.sql<{ email: string; name: string }>(
      `select email, name from public.users where id = $1`,
      [m],
    );
    const [eu] = await t.sql<{ email: string; name: string }>(
      `select email, name from public.users where id = $1`,
      [me],
    );
    const outputs = [
      JSON.stringify(await call(t, me, "mentor_recommendations(100)")),
      JSON.stringify(await call(t, me, "mentor_profile($1)", [m])),
      JSON.stringify(await call(t, me, "my_mentor_requests()")),
      JSON.stringify(await call(t, m, "my_mentor_requests()")),
    ];
    for (const out of outputs) {
      expect(out).not.toContain(mu.email);
      expect(out).not.toContain(eu.email);
      expect(out).not.toContain("010-");
      expect(out).not.toContain(mu.name);
      expect(out).not.toContain(eu.name);
      expect(out).not.toContain("가상미디어"); // 회사명 비공개(업종만)
    }
    const p = await call(t, me, "mentor_profile($1)", [m]);
    expect(p.mentor.display_name).toBe(
      `${mu.name[0]}${"*".repeat(mu.name.length - 1)}`,
    );
    expect(p.mentor.company).toBeNull();
    expect(p.mentor.industry).toBe("media");
    expect(rid).toBeTruthy();
  });
});

describe("매칭 추천: 순수 함수와 SQL 결과 일치", () => {
  it("직무 +3·학과 +2·지역 +1, 남은 대화가 있는 멘토만, 같은 순서", async () => {
    // 다른 테스트의 멘토가 섞이지 않게 기존 멘토는 신청을 닫는다
    await t.sql(`update public.mentors set accepting = false`);
    const jobs = ["marketing", "it", "design"];
    const depts = ["가상학과", "다른학과"];
    const regions = ["capital", "daegu_gyeongbuk", "other"];
    let k = 0;
    const ids: string[] = [];
    for (const job of jobs)
      for (const dept of depts)
        for (const region of regions) {
          k += 1;
          const limit = (k % 3) + 1;
          ids.push(
            await mentor({ job, region, monthly_limit: limit }, { dept }),
          );
        }
    // 몇 명은 이번 달 대화를 써 둔다
    for (const [i, id] of ids.entries()) {
      if (i % 4 !== 0) continue;
      await request(await mentee(), id);
    }
    const me = await grad({ dept: "가상학과" });
    await checkin(me, ["marketing", "design"], "capital");

    const rows = await t.sql<{
      user_id: string;
      job: string;
      dept: string;
      region: string;
      monthly_limit: number;
      used: number;
    }>(
      `select m.user_id, m.job, m.dept, m.region, m.monthly_limit, public.mentor_month_used(m.user_id, now()) as used
       from public.mentors m where m.status = 'approved' and m.accepting`,
    );
    const candidates: MentorCandidate[] = rows.map((r) => ({
      id: r.user_id,
      job: r.job,
      dept: r.dept,
      region: r.region,
      monthlyLimit: r.monthly_limit,
      monthUsed: r.used,
    }));
    const expected = recommendMentors(
      {
        desiredJobs: ["marketing", "design"],
        dept: "가상학과",
        region: "capital",
      },
      candidates,
      { limit: 100 },
    );
    const actual = (await call(
      t,
      me,
      "mentor_recommendations(100)",
    )) as unknown as Json[];
    expect(actual.map((r) => [r.mentor_id, r.score, r.remaining])).toEqual(
      expected.map((r) => [r.id, r.score, r.remaining]),
    );
    expect(actual.map((r) => r.matches)).toEqual(
      expected.map((r) => r.matches),
    );
    expect(actual[0].score).toBe(6);
    expect(expected.length).toBeLessThan(candidates.length);

    // 희망 지역 "무관"은 같은 지역 점수를 주지 않는다
    const any = await grad({ dept: "없는학과" });
    await checkin(any, ["it"], "any");
    const recs = (await call(
      t,
      any,
      "mentor_recommendations(100)",
    )) as unknown as Json[];
    expect(Math.max(...recs.map((r) => r.score))).toBe(3);
    await t.sql(`update public.mentors set accepting = true`);
  });
});

describe("멘토 활동 확인서", () => {
  it("분기 안에 마친 대화만 센다. 미래 분기는 invalid_input, 멘토가 아니면 not_found", async () => {
    const m = await mentor({ monthly_limit: 5 });
    const r1 = await scheduled(await mentee(), m);
    await finish(r1, 1);
    const r2 = await scheduled(await mentee(), m);
    void r2; // 아직 대화 전
    const now = new Date(Date.now() - 86400_000 + 9 * 3600_000);
    const year = now.getUTCFullYear();
    const quarter = Math.floor(now.getUTCMonth() / 3) + 1;
    const c = await call(t, m, "mentor_activity_certificate($1, $2)", [
      year,
      quarter,
    ]);
    expect(c.count).toBe(1);
    expect(c.total_minutes).toBe(30);
    expect(c.certificate_no).toMatch(
      new RegExp(`^MT-${year}Q${quarter}-[0-9A-F]{8}$`),
    );
    expect(JSON.stringify(c.sessions)).not.toContain("가상멘토링");
    await expect(
      call(t, m, "mentor_activity_certificate($1, 1)", [year + 2]),
    ).rejects.toThrow(/invalid_input/);
    await expect(
      call(t, await mentee(), "mentor_activity_certificate($1, $2)", [
        year,
        quarter,
      ]),
    ).rejects.toThrow(/not_found/);
  });
});

describe("상담사 화면", () => {
  it("상담사는 담당 졸업생의 재직 확인 대기만, 관리자는 전체와 화상 링크 형식을 본다", async () => {
    const mine = await grad({ counselor: c1 });
    await employ(mine);
    await call(t, mine, "register_mentor($1::jsonb)", [
      JSON.stringify(PROFILE),
    ]);
    const theirs = await grad({ counselor: c2 });
    await employ(theirs);
    await call(t, theirs, "register_mentor($1::jsonb)", [
      JSON.stringify(PROFILE),
    ]);
    const o1 = await call(t, c1, "staff_mentoring_overview()");
    const ids = o1.pending.map((p: Json) => p.mentor_id);
    expect(ids).toContain(mine);
    expect(ids).not.toContain(theirs);
    expect(o1.video_link_template).toBeNull();
    expect(
      o1.pending.find((p: Json) => p.mentor_id === mine).employment.company,
    ).toBe("가상회사");
    const oa = await call(t, admin, "staff_mentoring_overview()");
    expect(oa.pending.map((p: Json) => p.mentor_id)).toEqual(
      expect.arrayContaining([mine, theirs]),
    );
    expect(oa.video_link_template).toBe("");
    expect(oa.enabled).toBe(true);
  });
});
