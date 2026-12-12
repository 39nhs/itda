import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import {
  errorOf,
  insertCheckin,
  makeGraduate,
  makeStaff,
} from "./graduate-helpers";

/**
 * 확장 X7 스터디·동료 그룹, 동기부여 장치 (설계서 "스터디·동료 그룹", "동기부여 장치"). 모두 가상 데이터.
 */

let t: TestDb;
let counselor: string;
let otherCounselor: string;
let admin: string;

type Summary = {
  id: string;
  name: string;
  kind: string;
  visibility: string;
  capacity: number;
  member_count: number;
  status: string;
  is_owner: boolean;
  my_status: string | null;
  attended_this_week: boolean;
  reasons?: string[];
};

type Detail = Summary & {
  can_manage: boolean;
  messenger_url?: string | null;
  members?: {
    display_name: string;
    dept: string | null;
    grad_year: number | null;
    is_owner: boolean;
    is_me: boolean;
    attended_this_week: boolean;
  }[];
  weeks?: {
    week_start: string;
    entries: { display_name: string; progress: string | null }[];
  }[];
  pending?: { graduate_id: string; display_name: string }[] | null;
  disband_votes?: number;
};

async function rpc<T>(uid: string, sql: string, params: unknown[] = []) {
  const [row] = await t.asUser<{ r: T }>(uid, `select ${sql} as r`, params);
  return row.r;
}

function groupData(over: Record<string, unknown> = {}) {
  return {
    name: "테스트 직무 스터디",
    kind: "job_study",
    visibility: "public",
    capacity: 4,
    job_tag: "marketing",
    region: "daegu_gyeongbuk",
    description: "테스트용 설명",
    messenger_url: "https://example.test/room",
    ...over,
  };
}

async function create(uid: string, over: Record<string, unknown> = {}) {
  return rpc<Summary>(uid, `public.create_study_group($1::jsonb)`, [
    JSON.stringify(groupData(over)),
  ]);
}

async function join(uid: string, groupId: string, profile = {}) {
  return rpc<Summary>(uid, `public.join_study_group($1, $2::jsonb)`, [
    groupId,
    JSON.stringify(profile),
  ]);
}

async function detail(uid: string, groupId: string) {
  return rpc<Detail>(uid, `public.study_group_detail($1)`, [groupId]);
}

async function notifications(uid: string, type: string) {
  return t.sql<{ target_id: string; payload: Record<string, unknown> }>(
    `select target_id, payload from public.notifications where user_id = $1 and type = $2 order by created_at`,
    [uid, type],
  );
}

beforeAll(async () => {
  t = await createTestDb();
  counselor = await makeStaff(t, "counselor", "그룹 상담사");
  otherCounselor = await makeStaff(t, "counselor", "다른 상담사");
  admin = await makeStaff(t, "admin", "그룹 관리자");
});
afterAll(() => t.close());

describe("그룹 만들기 (create_study_group)", () => {
  it("정원은 settings의 4~6명 안에서 개설자가 정한다", async () => {
    const g = await makeGraduate(t);
    for (const capacity of [3, 7, "x"]) {
      const e = await errorOf(create(g, { capacity }));
      expect(e, String(capacity)).toMatchObject({
        message: "invalid_input",
        detail: "capacity",
      });
    }
    const four = await create(g, { capacity: 4 });
    const six = await create(g, { capacity: 6, name: "여섯 명 그룹" });
    expect(four).toMatchObject({
      capacity: 4,
      member_count: 1,
      is_owner: true,
      my_status: "active",
    });
    expect(six.capacity).toBe(6);
  });

  it("그룹 유형은 4가지, 공개·비공개, 이름·링크를 검사한다", async () => {
    const g = await makeGraduate(t);
    const cases: [Record<string, unknown>, string][] = [
      [{ kind: "chat_room" }, "kind"],
      [{ visibility: "secret" }, "visibility"],
      [{ name: "a" }, "name"],
      [{ messenger_url: "javascript:alert(1)" }, "messenger_url"],
      [{ region: "seoul" }, "region"],
      [{ profile: { nickname: "가".repeat(21) } }, "nickname"],
    ];
    for (const [over, d] of cases) {
      const e = await errorOf(create(g, over));
      expect(e, d).toMatchObject({ message: "invalid_input", detail: d });
    }
    for (const kind of [
      "job_study",
      "interview_study",
      "cert_study",
      "life_share",
    ]) {
      const s = await create(g, { kind, name: `${kind} 그룹` });
      expect(s.kind).toBe(kind);
      await rpc(g, `public.leave_study_group($1)`, [s.id]);
    }
  });

  it("같은 id로 두 번 보내면 그룹은 하나만 생긴다 (멱등)", async () => {
    const g = await makeGraduate(t);
    const id = "22222222-2222-4222-8222-222222222222";
    const a = await create(g, { id });
    const b = await create(g, { id });
    expect(a.id).toBe(id);
    expect(b.id).toBe(id);
    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int n from public.study_members where group_id = $1`,
      [id],
    );
    expect(n).toBe(1);
    // 다른 사람이 같은 id를 쓰면 거절
    const other = await makeGraduate(t);
    expect(await errorOf(create(other, { id }))).toMatchObject({
      message: "invalid_input",
      detail: "id",
    });
  });

  it("한 사람이 동시에 들어갈 수 있는 그룹은 3개 (임의 값)", async () => {
    const g = await makeGraduate(t);
    for (let i = 0; i < 3; i += 1) await create(g, { name: `한도 그룹 ${i}` });
    const e = await errorOf(create(g, { name: "네 번째 그룹" }));
    expect(e).toMatchObject({ message: "group_limit", detail: "3" });
  });

  it("상담사·승인 대기 졸업생은 그룹을 만들 수 없다", async () => {
    expect((await errorOf(create(counselor))).message).toBe("forbidden");
    const pending = await makeGraduate(t);
    await t.sql(
      `update public.graduates set approval_status = 'pending' where user_id = $1`,
      [pending],
    );
    expect(await errorOf(create(pending))).toMatchObject({
      message: "forbidden",
      detail: "approval",
    });
  });
});

describe("가입: 공개는 바로, 비공개는 개설자 승인", () => {
  it("공개 그룹은 바로 멤버가 되고, 다시 눌러도 그대로다", async () => {
    const owner = await makeGraduate(t);
    const g = await create(owner);
    const a = await makeGraduate(t);
    const first = await join(a, g.id);
    const again = await join(a, g.id);
    expect(first).toMatchObject({ my_status: "active", member_count: 2 });
    expect(again).toMatchObject({ my_status: "active", member_count: 2 });
  });

  it("정원이 차면 group_full", async () => {
    const owner = await makeGraduate(t);
    const g = await create(owner, { capacity: 4 });
    for (let i = 0; i < 3; i += 1) await join(await makeGraduate(t), g.id);
    const late = await makeGraduate(t);
    expect((await errorOf(join(late, g.id))).message).toBe("group_full");
  });

  it("비공개 그룹은 승인 대기 + 개설자 알림, 개설자만 승인한다", async () => {
    const owner = await makeGraduate(t);
    const g = await create(owner, { visibility: "private" });
    const a = await makeGraduate(t);
    const b = await makeGraduate(t);
    expect(await join(a, g.id)).toMatchObject({
      my_status: "pending",
      member_count: 1,
    });
    await join(a, g.id);
    const n = await notifications(owner, "study_join_requested");
    expect(n).toHaveLength(1);
    expect(n[0].target_id).toBe(`${g.id}:${a}`);

    // 승인 대기 목록은 개설자에게만
    const ownerView = await detail(owner, g.id);
    expect(ownerView.pending?.map((p) => p.graduate_id)).toEqual([a]);
    await join(b, g.id);
    const decideAsB = errorOf(
      rpc(b, `public.decide_study_join($1, $2, true)`, [g.id, a]),
    );
    expect((await decideAsB).message).toBe("not_owner");

    const r1 = await rpc<{ status: string }>(
      owner,
      `public.decide_study_join($1, $2, true)`,
      [g.id, a],
    );
    const r2 = await rpc<{ status: string }>(
      owner,
      `public.decide_study_join($1, $2, true)`,
      [g.id, a],
    );
    expect(r1.status).toBe("active");
    expect(r2.status).toBe("active");
    expect(await notifications(a, "study_join_approved")).toHaveLength(1);

    const r3 = await rpc<{ status: string }>(
      owner,
      `public.decide_study_join($1, $2, false)`,
      [g.id, b],
    );
    expect(r3.status).toBe("declined");
    expect(await notifications(b, "study_join_approved")).toHaveLength(0);
    // 함께하지 못하게 된 신청은 내 그룹 목록에 잠시 남는다
    const mine = await rpc<Summary[]>(b, `public.my_study_groups()`);
    expect(mine.find((x) => x.id === g.id)?.my_status).toBe("declined");
  });
});

describe("표시 이름과 공개 범위 (study_group_detail)", () => {
  it("닉네임을 고르면 실명 대신 보이고, 학과·졸업연도는 고른 사람만 보인다", async () => {
    const owner = await makeGraduate(t, { dept: "가상학과" });
    const g = await create(owner, {
      profile: { nickname: "새벽공부", show_dept: true, show_grad_year: false },
    });
    const a = await makeGraduate(t, { dept: "다른학과" });
    await join(a, g.id);
    const view = await detail(a, g.id);
    const ownerCard = view.members?.find((m) => m.is_owner);
    const meCard = view.members?.find((m) => m.is_me);
    expect(ownerCard).toMatchObject({
      display_name: "새벽공부",
      dept: "가상학과",
      grad_year: null,
    });
    // 기본은 학과·졸업연도 비공개, 이름은 users.name
    expect(meCard?.dept).toBeNull();
    expect(meCard?.grad_year).toBeNull();
    expect(meCard?.display_name).toMatch(/테스트 졸업생/);

    const card = await rpc<{ grad_year: number; dept: string | null }>(
      a,
      `public.update_study_profile($1, $2::jsonb)`,
      [g.id, JSON.stringify({ show_grad_year: true })],
    );
    expect(card).toMatchObject({ grad_year: 2025, dept: null });
  });

  it("멤버가 아니면 멤버 목록·진행 상황·메신저 주소를 받지 않는다", async () => {
    const owner = await makeGraduate(t);
    const g = await create(owner);
    const stranger = await makeGraduate(t);
    const view = await detail(stranger, g.id);
    expect(view.name).toBe("테스트 직무 스터디");
    expect(view).not.toHaveProperty("members");
    expect(view).not.toHaveProperty("weeks");
    expect(view).not.toHaveProperty("messenger_url");
    const own = await detail(owner, g.id);
    expect(own.messenger_url).toBe("https://example.test/room");
  });

  it("졸업생은 테이블을 직접 읽거나 쓰지 못하고, anon은 함수도 못 부른다", async () => {
    const g = await makeGraduate(t);
    for (const table of [
      "study_groups",
      "study_members",
      "study_attendance",
      "weekly_goals",
      "cheer_messages",
    ]) {
      await expect(
        t.asUser(g, `select * from public.${table}`),
      ).rejects.toThrow(/permission denied/);
      await expect(t.asAnon(`select * from public.${table}`)).rejects.toThrow(
        /permission denied/,
      );
    }
    const limits = await rpc<Record<string, number>>(
      g,
      `public.community_limits()`,
    );
    expect(limits).toMatchObject({
      group_min_size: 4,
      group_max_size: 6,
      dormant_weeks: 4,
      weekly_goal_max: 3,
    });
    for (const fn of [
      `public.community_limits()`,
      `public.list_study_groups()`,
      `public.my_progress()`,
      `public.staff_study_groups()`,
      `public.study_groups_dormancy()`,
    ]) {
      await expect(t.asAnon(`select ${fn}`)).rejects.toThrow(
        /permission denied/,
      );
    }
    await expect(
      t.asUser(g, `select public.study_groups_dormancy()`),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("주 1회 출석과 한 줄 진행 상황", () => {
  it("같은 주에 다시 보내면 문장만 바뀐다", async () => {
    const owner = await makeGraduate(t);
    const g = await create(owner);
    const a = await makeGraduate(t);
    await join(a, g.id);
    await rpc(owner, `public.check_in_study_group($1, $2)`, [
      g.id,
      "NCS 모듈 1 풀이",
    ]);
    const r = await rpc<{ attended_count: number }>(
      owner,
      `public.check_in_study_group($1, $2)`,
      [g.id, "NCS 모듈 2까지 풀이"],
    );
    expect(r.attended_count).toBe(1);
    const view = await detail(a, g.id);
    expect(view.weeks).toHaveLength(1);
    expect(view.weeks?.[0].entries).toEqual([
      expect.objectContaining({ progress: "NCS 모듈 2까지 풀이" }),
    ]);
    expect(view.members?.find((m) => m.is_owner)?.attended_this_week).toBe(
      true,
    );
    expect(view.members?.find((m) => m.is_me)?.attended_this_week).toBe(false);
  });

  it("한 줄은 100자까지, 멤버가 아니면 not_member", async () => {
    const owner = await makeGraduate(t);
    const g = await create(owner);
    expect(
      await errorOf(
        rpc(owner, `public.check_in_study_group($1, $2)`, [
          g.id,
          "가".repeat(101),
        ]),
      ),
    ).toMatchObject({ message: "invalid_input", detail: "progress" });
    const stranger = await makeGraduate(t);
    expect(
      (
        await errorOf(
          rpc(stranger, `public.check_in_study_group($1, null)`, [g.id]),
        )
      ).message,
    ).toBe("not_member");
  });
});

describe("휴면과 해산 여부 묻기 (study_groups_dormancy)", () => {
  async function runDormancy(days: number) {
    const [{ n }] = await t.asService<{ n: number }>(
      `select public.study_groups_dormancy(now() + make_interval(days => $1)) as n`,
      [days],
    );
    return n;
  }

  it("4주 동안 출석이 없으면 휴면, 멤버에게 묻고, 계속하기를 누르면 다시 활동", async () => {
    const owner = await makeGraduate(t);
    const g = await create(owner, { name: "휴면 확인 그룹" });
    const a = await makeGraduate(t);
    await join(a, g.id);

    expect(await runDormancy(27)).toBe(0);
    expect(await runDormancy(29)).toBeGreaterThanOrEqual(1);
    expect((await detail(a, g.id)).status).toBe("dormant");
    for (const uid of [owner, a]) {
      const n = await notifications(uid, "study_group_dormant");
      expect(n).toHaveLength(1);
      expect(n[0].payload).toMatchObject({ group_id: g.id, weeks: 4 });
    }
    // 같은 날 다시 돌려도 알림은 한 번
    await runDormancy(29);
    expect(await notifications(owner, "study_group_dormant")).toHaveLength(1);

    const r = await rpc<{ status: string }>(
      a,
      `public.vote_study_group($1, 'keep')`,
      [g.id],
    );
    expect(r.status).toBe("active");
    // 다시 보내도 그대로
    expect(
      (
        await rpc<{ status: string }>(
          a,
          `public.vote_study_group($1, 'keep')`,
          [g.id],
        )
      ).status,
    ).toBe("active");
  });

  it("해산 표가 멤버 과반이면 해산, 출석하면 휴면이 풀린다", async () => {
    const owner = await makeGraduate(t);
    const g = await create(owner, { name: "해산 확인 그룹" });
    const a = await makeGraduate(t);
    const b = await makeGraduate(t);
    await join(a, g.id);
    await join(b, g.id);
    await runDormancy(30);

    const v1 = await rpc<{ status: string; disband_votes: number }>(
      a,
      `public.vote_study_group($1, 'disband')`,
      [g.id],
    );
    expect(v1).toMatchObject({ status: "dormant", disband_votes: 1 });

    // 출석하면 다시 활동, 해산 표는 지워진다
    await rpc(b, `public.check_in_study_group($1, null)`, [g.id]);
    expect((await detail(owner, g.id)).status).toBe("active");
    expect((await detail(owner, g.id)).disband_votes).toBe(0);
    expect(
      (await errorOf(rpc(a, `public.vote_study_group($1, 'disband')`, [g.id])))
        .message,
    ).toBe("not_dormant");

    // 출석이 5주 전 → 휴면 → 두 명이 해산 (3명 중 과반)
    await runDormancy(36);
    await rpc(a, `public.vote_study_group($1, 'disband')`, [g.id]);
    const v2 = await rpc<{ status: string }>(
      b,
      `public.vote_study_group($1, 'disband')`,
      [g.id],
    );
    expect(v2.status).toBe("disbanded");
    expect(
      (
        await errorOf(
          rpc(owner, `public.check_in_study_group($1, null)`, [g.id]),
        )
      ).message,
    ).toBe("group_closed");
    const mine = await rpc<Summary[]>(owner, `public.my_study_groups()`);
    expect(mine.find((x) => x.id === g.id)).toBeUndefined();
  });
});

describe("나가기", () => {
  it("개설자가 나가면 먼저 들어온 멤버가 이어받고, 모두 나가면 해산", async () => {
    const owner = await makeGraduate(t);
    const g = await create(owner, { name: "나가기 그룹" });
    const a = await makeGraduate(t);
    await join(a, g.id);
    await rpc(owner, `public.leave_study_group($1)`, [g.id]);
    const view = await detail(a, g.id);
    expect(view).toMatchObject({ is_owner: true, can_manage: true });
    // 다시 눌러도 그대로
    const again = await rpc<{ status: string }>(
      owner,
      `public.leave_study_group($1)`,
      [g.id],
    );
    expect(again.status).toBe("left");

    const last = await rpc<{ group_status: string }>(
      a,
      `public.leave_study_group($1)`,
      [g.id],
    );
    expect(last.group_status).toBe("disbanded");
  });
});

describe("상담사 화면 (staff_study_groups): 목록과 활동 수만", () => {
  it("상담사·관리자는 활동 수를 보고, 이름·진행 상황 문장은 받지 않는다", async () => {
    const owner = await makeGraduate(t);
    const g = await create(owner, { name: "상담사 확인 그룹" });
    await rpc(owner, `public.check_in_study_group($1, $2)`, [
      g.id,
      "비밀스러운 진행 상황",
    ]);
    for (const uid of [counselor, admin]) {
      const list = await rpc<Record<string, unknown>[]>(
        uid,
        `public.staff_study_groups()`,
      );
      const row = list.find((x) => x.id === g.id);
      expect(row).toMatchObject({
        name: "상담사 확인 그룹",
        member_count: 1,
        attendance_4w: 1,
        attendance_total: 1,
      });
      expect(Object.keys(row ?? {}).sort()).toEqual(
        [
          "attendance_4w",
          "attendance_total",
          "capacity",
          "created_at",
          "disbanded_at",
          "dormant_at",
          "id",
          "kind",
          "last_attendance_at",
          "member_count",
          "name",
          "pending_count",
          "status",
          "visibility",
        ].sort(),
      );
      expect(JSON.stringify(list)).not.toContain("비밀스러운");
      expect(JSON.stringify(list)).not.toContain("example.test/room");
    }
    expect(
      (await errorOf(rpc(owner, `public.staff_study_groups()`))).message,
    ).toBe("forbidden");
    // 상담사는 그룹 상세(대화·진행 상황)를 열 수 없다
    expect((await errorOf(detail(counselor, g.id))).message).toBe("forbidden");
  });
});

describe("시스템 제안 (suggest_study_groups)", () => {
  it("최근 체크인의 희망 직무(+3)·지역(+1)이 맞고 자리 있는 그룹, 내 그룹은 빼고", async () => {
    const owner = await makeGraduate(t);
    const jobRegion = await create(owner, {
      name: "제안 직무+지역",
      job_tag: "design",
      region: "capital",
    });
    const jobOnly = await create(owner, {
      name: "제안 직무만",
      job_tag: "design",
      region: "other",
    });
    const other = await makeGraduate(t);
    await create(other, {
      name: "제안 무관",
      job_tag: "sales",
      region: "other",
    });

    const me = await makeGraduate(t);
    expect(await rpc<Summary[]>(me, `public.suggest_study_groups()`)).toEqual(
      [],
    );
    await insertCheckin(t, me, {
      desired_jobs: ["design"],
      desired_region: "capital",
    });
    const list = await rpc<Summary[]>(me, `public.suggest_study_groups(10)`);
    const ids = list.map((x) => x.id);
    expect(ids.indexOf(jobRegion.id)).toBeLessThan(ids.indexOf(jobOnly.id));
    expect(list[0].reasons).toEqual(["job", "region"]);
    expect(list.every((x) => x.name !== "제안 무관")).toBe(true);
    await join(me, jobRegion.id);
    const after = await rpc<Summary[]>(me, `public.suggest_study_groups(10)`);
    expect(after.map((x) => x.id)).not.toContain(jobRegion.id);
  });

  it("목록은 유형으로 거르고, 자리 있는 그룹이 먼저", async () => {
    const owner = await makeGraduate(t);
    await create(owner, { name: "자격증 목록 그룹", kind: "cert_study" });
    const me = await makeGraduate(t);
    const list = await rpc<Summary[]>(
      me,
      `public.list_study_groups('cert_study')`,
    );
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((x) => x.kind === "cert_study")).toBe(true);
  });
});

describe("이번 주 할 일 (set_weekly_goals, check_weekly_goals)", () => {
  type Week = {
    week_start: string;
    checked_at: string | null;
    goals: { code: string; custom_text: string | null; done: boolean | null }[];
  };

  it("1~3개, 정해진 코드, 직접 쓰기는 글이 있어야 한다", async () => {
    const g = await makeGraduate(t);
    const cases: [string[], string | null, string][] = [
      [[], null, "count"],
      [
        ["view_postings", "write_essay", "apply_one", "update_resume"],
        null,
        "count",
      ],
      [["win_lottery"], null, "code"],
      [["custom"], null, "custom"],
      [["view_postings"], "직접 쓴 할 일", "custom"],
    ];
    for (const [codes, custom, d] of cases) {
      const e = await errorOf(
        rpc(g, `public.set_weekly_goals($1, $2)`, [codes, custom]),
      );
      expect(e, d).toMatchObject({ message: "invalid_input", detail: d });
    }
  });

  it("같은 목록을 다시 보내면 그대로, 바꾸면 바뀐다", async () => {
    const g = await makeGraduate(t);
    const a = await rpc<Week>(g, `public.set_weekly_goals($1, $2)`, [
      ["view_postings", "custom"],
      "포트폴리오 정리",
    ]);
    const b = await rpc<Week>(g, `public.set_weekly_goals($1, $2)`, [
      ["view_postings", "custom"],
      "포트폴리오 정리",
    ]);
    expect(b).toEqual(a);
    expect(a.goals).toHaveLength(2);
    const c = await rpc<Week>(g, `public.set_weekly_goals($1, null)`, [
      ["write_essay"],
    ]);
    expect(c.goals.map((x) => x.code)).toEqual(["write_essay"]);
  });

  it("지난주 할 일은 다음 접속 때 완료 체크로 나오고, 체크하면 사라진다", async () => {
    const g = await makeGraduate(t);
    await t.sql(
      `insert into public.weekly_goals (graduate_id, week_start, code)
       values ($1, public.community_week_start(now()) - 7, 'view_postings'),
              ($1, public.community_week_start(now()) - 7, 'write_essay')`,
      [g],
    );
    const p1 = await rpc<{ pending_check: Week | null }>(
      g,
      `public.my_progress(0)`,
    );
    expect(p1.pending_check?.goals).toHaveLength(2);

    const week = p1.pending_check!.week_start;
    const r = await rpc<Week>(g, `public.check_weekly_goals($1::date, $2)`, [
      week,
      ["view_postings"],
    ]);
    expect(r.goals.find((x) => x.code === "view_postings")?.done).toBe(true);
    expect(r.goals.find((x) => x.code === "write_essay")?.done).toBe(false);
    const p2 = await rpc<{ pending_check: Week | null }>(
      g,
      `public.my_progress(0)`,
    );
    expect(p2.pending_check).toBeNull();
    // 다시 체크해도 같은 결과(마지막 답)
    const r2 = await rpc<Week>(g, `public.check_weekly_goals($1::date, $2)`, [
      week,
      ["view_postings"],
    ]);
    expect(r2.goals).toEqual(r.goals);
  });

  it("이번 주를 완료 체크한 뒤에는 목록을 바꿀 수 없다", async () => {
    const g = await makeGraduate(t);
    const w = await rpc<Week>(g, `public.set_weekly_goals($1, null)`, [
      ["take_rest"],
    ]);
    await rpc(g, `public.check_weekly_goals($1::date, $2)`, [
      w.week_start,
      ["take_rest"],
    ]);
    expect(
      await errorOf(
        rpc(g, `public.set_weekly_goals($1, null)`, [["apply_one"]]),
      ),
    ).toMatchObject({ message: "invalid_state", detail: "checked" });
  });
});

describe("내 진행 (my_progress): 배지 4개, 타임라인, 연속 체크인 월", () => {
  type Progress = {
    checkin_months: string[];
    badges: { code: string; earned_at: string | null }[];
    timeline: {
      kind: string;
      at: string;
      status: string;
      title: string | null;
    }[];
    cheers: { body: string; occasion: string }[];
  };

  it("배지는 첫 체크인·첫 신청·첫 상담·첫 수료 4개만, 아직이면 earned_at 없음", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    const p0 = await rpc<Progress>(g, `public.my_progress()`);
    expect(p0.badges.map((b) => b.code)).toEqual([
      "first_checkin",
      "first_application",
      "first_counseling",
      "first_completion",
    ]);
    expect(p0.badges.every((b) => b.earned_at === null)).toBe(true);
    expect(p0.timeline).toEqual([]);

    await insertCheckin(t, g, { created_at: "2026-10-05T01:00:00Z" });
    await insertCheckin(t, g, { created_at: "2026-11-05T01:00:00Z" });
    const [{ id: programId }] = await t.sql<{ id: string }>(
      `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
       values ('training', '가상 직무 교육', 'first_come', 10, now() - interval '20 days', now() - interval '10 days')
       returning id`,
    );
    await t.sql(
      `insert into public.applications (program_id, graduate_id, status, applied_at, decided_at)
       values ($1, $2, 'completed', now() - interval '15 days', now() - interval '1 day')`,
      [programId, g],
    );
    await t.sql(
      `insert into public.counseling_sessions (graduate_id, counselor_id, scheduled_at, status)
       values ($1, $2, now() - interval '3 days', 'completed'),
              ($1, $2, now() - interval '2 days', 'cancelled')`,
      [g, counselor],
    );

    const p = await rpc<Progress>(g, `public.my_progress()`);
    expect(p.badges.every((b) => b.earned_at !== null)).toBe(true);
    expect(p.checkin_months).toEqual(
      expect.arrayContaining(["2026-11", "2026-10"]),
    );
    const kinds = p.timeline.map((x) => x.kind);
    expect(kinds.filter((k) => k === "checkin")).toHaveLength(2);
    expect(kinds).toContain("application");
    // 취소한 상담은 넣지 않는다
    expect(kinds.filter((k) => k === "counseling")).toHaveLength(1);
    expect(p.timeline.find((x) => x.kind === "application")?.title).toBe(
      "가상 직무 교육",
    );
    // 최신순
    const times = p.timeline.map((x) => new Date(x.at).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it("비교·순위·졸업일·경과 기간은 돌려주지 않는다", async () => {
    const g = await makeGraduate(t);
    const p = await rpc<Record<string, unknown>>(g, `public.my_progress()`);
    expect(Object.keys(p).sort()).toEqual(
      [
        "badges",
        "checkin_months",
        "cheers",
        "current_goals",
        "pending_check",
        "timeline",
        "week_start",
      ].sort(),
    );
    const text = JSON.stringify(p);
    for (const word of [
      "rank",
      "percentile",
      "average",
      "dept",
      "grad_date",
      "elapsed",
    ]) {
      expect(text).not.toContain(word);
    }
  });

  it("첨삭(review_requests)이 있으면 타임라인에 들어간다", async () => {
    const g = await makeGraduate(t);
    await t.sql(
      `create table if not exists public.review_requests (
         id uuid primary key default gen_random_uuid(),
         graduate_id uuid not null,
         status text,
         created_at timestamptz not null default now())`,
    );
    await t.sql(
      `insert into public.review_requests (graduate_id, status) values ($1, 'done')`,
      [g],
    );
    const p = await rpc<Progress>(g, `public.my_progress()`);
    expect(p.timeline).toEqual([
      expect.objectContaining({ kind: "review", status: "done" }),
    ]);
    await t.sql(`drop table public.review_requests`);
  });
});

describe("응원 메시지 (send_cheer_message)", () => {
  async function completedApp(g: string) {
    const [{ id: programId }] = await t.sql<{ id: string }>(
      `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
       values ('camp', '가상 캠프', 'first_come', 10, now() - interval '20 days', now() - interval '10 days')
       returning id`,
    );
    const [{ id }] = await t.sql<{ id: string }>(
      `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'completed') returning id`,
      [programId, g],
    );
    return id;
  }

  it("담당 상담사만, 수료가 있을 때만, 같은 수료에는 한 번만", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    const send = (
      uid: string,
      occasion = "completion",
      body = "수료 축하해요. 애쓰셨어요.",
    ) =>
      rpc<{ id: string; duplicate: boolean }>(
        uid,
        `public.send_cheer_message($1, $2, $3)`,
        [g, occasion, body],
      );

    expect((await errorOf(send(counselor))).message).toBe("not_eligible");
    const appId = await completedApp(g);
    expect((await errorOf(send(otherCounselor))).message).toBe("forbidden");
    expect((await errorOf(send(admin))).message).toBe("forbidden");
    expect((await errorOf(send(g))).message).toBe("forbidden");
    expect(
      await errorOf(send(counselor, "completion", "가".repeat(201))),
    ).toMatchObject({
      message: "invalid_input",
      detail: "body",
    });

    const first = await send(counselor);
    const second = await send(counselor, "completion", "두 번째 메시지");
    expect(first.duplicate).toBe(false);
    expect(second).toMatchObject({ id: first.id, duplicate: true });
    const n = await notifications(g, "cheer_message");
    expect(n).toHaveLength(1);
    expect(n[0].payload).toMatchObject({
      occasion: "completion",
      program_title: "가상 캠프",
    });

    const ctx = await rpc<{
      completions: { application_id: string; cheered: boolean }[];
      interviewing: boolean;
    }>(counselor, `public.staff_cheer_context($1)`, [g]);
    expect(ctx.completions).toEqual([
      expect.objectContaining({ application_id: appId, cheered: true }),
    ]);
    expect(ctx.interviewing).toBe(false);

    const p = await rpc<{ cheers: { body: string; occasion: string }[] }>(
      g,
      `public.my_progress(0)`,
    );
    expect(p.cheers).toEqual([
      expect.objectContaining({
        body: "수료 축하해요. 애쓰셨어요.",
        occasion: "completion",
      }),
    ]);
  });

  it("면접 진행(상태 면접 중 또는 체크인 단계 면접)일 때 하루 한 번", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    const send = () =>
      rpc<{ duplicate: boolean }>(
        counselor,
        `public.send_cheer_message($1, 'interview', '면접 잘 보고 오세요.')`,
        [g],
      );
    expect((await errorOf(send())).message).toBe("not_eligible");
    await insertCheckin(t, g, { stage: "interviewing" });
    expect((await send()).duplicate).toBe(false);
    expect((await send()).duplicate).toBe(true);
    expect(
      (
        await rpc<{ interview_cheered_today: boolean }>(
          counselor,
          `public.staff_cheer_context($1)`,
          [g],
        )
      ).interview_cheered_today,
    ).toBe(true);
    expect(
      (
        await errorOf(
          rpc(otherCounselor, `public.staff_cheer_context($1)`, [g]),
        )
      ).message,
    ).toBe("forbidden");
  });
});

describe("만들지 않는 것", () => {
  it("연속 기록 끊김 알림·순위 알림 type을 만들지 않는다", async () => {
    // 이 확장이 예약하는 알림 type은 네 가지뿐이다
    const types = await t.sql<{ type: string }>(
      `select distinct type from public.notifications
       where type like 'study_%' or type like 'cheer_%' or type like '%streak%' or type like '%rank%'
       order by type`,
    );
    expect(types.map((x) => x.type).sort()).toEqual(
      [
        "cheer_message",
        "study_group_dormant",
        "study_join_approved",
        "study_join_requested",
      ].sort(),
    );
  });
});
