import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { errorOf, makeGraduate, makeStaff } from "./graduate-helpers";

/**
 * X8 외부 지원사업 연계 (설계서 "외부 지원사업 연계"). 모두 가상 데이터.
 * 제도 이름·소관 외의 내용(자격 요건·금액)은 테스트용 가짜 문장이다.
 */

let t: TestDb;
let admin: string;
let counselor: string;
let grad: string;

const DAY = 86_400_000;
const kstDate = (ms: number) =>
  new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => kstDate(Date.now() - n * DAY);

function policy(over: Record<string, unknown> = {}) {
  return {
    name: "테스트 제도",
    agency: "테스트 기관",
    guide_mode: "region_list",
    regions: ["daegu_gyeongbuk"],
    questions: [{ text: "테스트 질문인가요?", expect: "yes" }],
    details: "테스트용 설명",
    last_checked_at: daysAgo(1),
    official_url: "https://example.test/policy",
    ...over,
  };
}

type Policy = {
  id: string;
  name: string;
  last_checked_at: string;
  review_notified_at: string | null;
  active: boolean;
  regions: string[];
};

async function upsert(data: Record<string, unknown>, uid = admin) {
  const [r] = await t.asUser<{ r: Policy }>(
    uid,
    `select public.upsert_policy($1::jsonb) as r`,
    [JSON.stringify(data)],
  );
  return r.r;
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await makeStaff(t, "admin", "정책 관리자");
  counselor = await makeStaff(t, "counselor", "정책 상담사");
  grad = await makeGraduate(t);
});
afterAll(() => t.close());

describe("upsert_policy", () => {
  it("관리자가 등록하고, 같은 id로 다시 보내면 같은 행을 고친다(멱등)", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const a = await upsert(policy({ id }));
    const b = await upsert(policy({ id, name: "테스트 제도 (수정)" }));
    expect(a.id).toBe(id);
    expect(b).toMatchObject({ id, name: "테스트 제도 (수정)" });
    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int n from public.policies where id = $1`,
      [id],
    );
    expect(n).toBe(1);
    const logs = await t.sql<{ action: string }>(
      `select action from public.audit_logs where target_id = $1 order by id`,
      [id],
    );
    expect(logs.map((l) => l.action)).toEqual([
      "policy_created",
      "policy_updated",
    ]);
  });

  it("칸 검사: 이름·안내 방식·링크·지역·질문·미래 날짜", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ name: "" }, "name"],
      [{ guide_mode: "auto_apply" }, "guide_mode"],
      [{ official_url: "javascript:alert(1)" }, "official_url"],
      [{ regions: ["seoul"] }, "regions"],
      [{ questions: [{ text: "질문", expect: "maybe" }] }, "questions"],
      [{ last_checked_at: kstDate(Date.now() + 3 * DAY) }, "last_checked_at"],
    ];
    for (const [over, detail] of cases) {
      const e = await errorOf(upsert(policy(over)));
      expect(e, detail).toMatchObject({ message: "invalid_input", detail });
    }
  });

  it("상담사·졸업생은 등록할 수 없다", async () => {
    for (const uid of [counselor, grad]) {
      const e = await errorOf(upsert(policy(), uid));
      expect(e.message).toBe("forbidden");
    }
  });

  it("anon은 함수와 테이블 모두 쓸 수 없다", async () => {
    await expect(
      t.asAnon(`select public.upsert_policy('{}'::jsonb)`),
    ).rejects.toThrow(/permission denied/);
    await expect(t.asAnon(`select * from public.policies`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it("졸업생이 테이블에 직접 쓸 수 없다", async () => {
    await expect(
      t.asUser(
        grad,
        `insert into public.policies (name, agency, guide_mode, last_checked_at, official_url)
         values ('x', 'y', 'region_list', current_date, 'https://example.test')`,
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("읽기 권한", () => {
  let hiddenId: string;

  beforeAll(async () => {
    hiddenId = (await upsert(policy({ name: "꺼진 제도", active: false }))).id;
  });

  it("졸업생·상담사는 켜진 제도만 읽는다", async () => {
    for (const uid of [grad, counselor]) {
      const rows = await t.asUser<{ id: string }>(
        uid,
        `select id from public.policies`,
      );
      expect(rows.map((r) => r.id)).not.toContain(hiddenId);
      expect(rows.length).toBeGreaterThan(0);
    }
  });

  it("관리자는 꺼진 제도도 읽는다", async () => {
    const rows = await t.asUser<{ id: string }>(
      admin,
      `select id from public.policies`,
    );
    expect(rows.map((r) => r.id)).toContain(hiddenId);
  });
});

describe("마지막 확인 90일 → 관리자 갱신 알림", () => {
  it("90일이 지난 켜진 제도만 한 번 알리고, 확인 완료하면 다시 셈한다", async () => {
    const old = await upsert(
      policy({ name: "오래된 제도", last_checked_at: daysAgo(91) }),
    );
    await upsert(
      policy({
        name: "꺼진 오래된 제도",
        last_checked_at: daysAgo(200),
        active: false,
      }),
    );
    await upsert(policy({ name: "최근 제도", last_checked_at: daysAgo(10) }));

    const [first] = await t.asService<{ n: number }>(
      `select public.policies_review_check(now()) as n`,
    );
    expect(first.n).toBe(1);
    const [again] = await t.asService<{ n: number }>(
      `select public.policies_review_check(now()) as n`,
    );
    expect(again.n).toBe(0);

    const notes = await t.sql<{ payload: { policy_id: string } }>(
      `select payload from public.notifications where user_id = $1 and type = 'policy_review_due'`,
      [admin],
    );
    expect(notes.map((n) => n.payload.policy_id)).toEqual([old.id]);

    // 확인 완료 → 날짜가 오늘, 알림 기록 비움. 같은 날 두 번 눌러도 같다
    const [m1] = await t.asUser<{ r: Policy }>(
      admin,
      `select public.mark_policy_checked($1) as r`,
      [old.id],
    );
    const [m2] = await t.asUser<{ r: Policy }>(
      admin,
      `select public.mark_policy_checked($1) as r`,
      [old.id],
    );
    expect(m1.r.last_checked_at).toBe(daysAgo(0));
    expect(m2.r).toEqual(m1.r);
    expect(m1.r.review_notified_at).toBeNull();

    // 90일 뒤에는 새 날짜 기준으로 다시 한 번
    const [later] = await t.asService<{ n: number }>(
      `select public.policies_review_check(now() + interval '91 days') as n`,
    );
    expect(later.n).toBeGreaterThanOrEqual(1);
  });

  it("상담사는 확인 완료를 누를 수 없고, 없는 제도는 not_found", async () => {
    const p = await upsert(policy());
    const e1 = await errorOf(
      t.asUser(counselor, `select public.mark_policy_checked($1)`, [p.id]),
    );
    expect(e1.message).toBe("forbidden");
    const e2 = await errorOf(
      t.asUser(admin, `select public.mark_policy_checked($1)`, [
        "22222222-2222-4222-8222-222222222222",
      ]),
    );
    expect(e2.message).toBe("not_found");
  });

  it("run_job으로 돌리면 job_runs에 남는다", async () => {
    const [r] = await t.asService<{ r: { error: string | null } }>(
      `select public.run_job('policies_review_check') as r`,
    );
    expect(r.r.error).toBeNull();
  });

  it("시드·마이그레이션은 제도 행을 넣지 않는다 (관리자 화면에서 넣는다)", async () => {
    const fresh = await createTestDb();
    const [{ n }] = await fresh.sql<{ n: number }>(
      `select count(*)::int n from public.policies`,
    );
    expect(n).toBe(0);
    await fresh.close();
  });
});
