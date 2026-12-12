import { describe, expect, it } from "vitest";
import {
  daysSinceChecked,
  defaultRegion,
  diagnose,
  filterByRegion,
  isReviewDue,
  orderPolicies,
  showsTrainingBadge,
  type PolicyRow,
} from "@/lib/policies";
import { parsePolicyForm, type PolicyFormInput } from "@/lib/policies/form";
import { renderEmail } from "@/lib/notify/templates";

/** X8 외부 지원사업 연계 순수 함수 (가상 데이터) */

const base: PolicyRow = {
  id: "p0",
  name: "가",
  agency: "테스트 기관",
  questions: [],
  guide_mode: "region_list",
  regions: [],
  details: null,
  last_checked_at: "2026-12-01",
  official_url: "https://example.test",
  active: true,
};
const row = (over: Partial<PolicyRow>): PolicyRow => ({ ...base, ...over });

describe("자가진단", () => {
  const qs = [
    { text: "질문 1", expect: "yes" as const },
    { text: "질문 2", expect: "no" as const },
  ];

  it("모두 조건과 맞으면 likely (가능성이 있어요)", () => {
    expect(diagnose(qs, ["yes", "no"])).toBe("likely");
  });
  it("하나라도 다르면 mismatch", () => {
    expect(diagnose(qs, ["yes", "yes"])).toBe("mismatch");
    expect(diagnose(qs, ["unsure", "yes"])).toBe("mismatch");
  });
  it("모르겠어요·빈 답이 있으면 unclear", () => {
    expect(diagnose(qs, ["yes", "unsure"])).toBe("unclear");
    expect(diagnose(qs, ["yes"])).toBe("unclear");
  });
  it("질문이 없으면 unclear (판단 근거 없음)", () => {
    expect(diagnose([], [])).toBe("unclear");
  });
});

describe("지역 필터와 순서", () => {
  const list = [
    row({ id: "a", name: "다 지역", regions: ["daegu_gyeongbuk"] }),
    row({ id: "b", name: "나 수도권", regions: ["capital"] }),
    row({ id: "c", name: "가 전국" }),
    row({ id: "d", name: "라 쉬는 중", guide_mode: "resting_priority" }),
  ];

  it("지역을 고르면 그 지역과 전국 제도만", () => {
    expect(filterByRegion(list, "daegu_gyeongbuk").map((p) => p.id)).toEqual([
      "a",
      "c",
      "d",
    ]);
    expect(filterByRegion(list, null)).toHaveLength(4);
  });

  it("쉬는 중이면 resting_priority 제도가 맨 앞, 아니면 이름순", () => {
    expect(orderPolicies(list, { resting: true }).map((p) => p.id)).toEqual([
      "d",
      "c",
      "b",
      "a",
    ]);
    expect(orderPolicies(list, { resting: false }).map((p) => p.id)).toEqual([
      "c",
      "b",
      "a",
      "d",
    ]);
  });

  it("기본 지역은 체크인 희망 지역 (무관이면 전체)", () => {
    expect(defaultRegion("capital")).toBe("capital");
    expect(defaultRegion("any")).toBeNull();
    expect(defaultRegion(null)).toBeNull();
  });
});

describe("마지막 확인 90일", () => {
  // 2027-03-02 00:30 KST = 2027-03-01 15:30 UTC
  const now = new Date("2027-03-01T15:30:00Z");
  it("한국 날짜 기준으로 날 수를 센다", () => {
    expect(daysSinceChecked("2027-03-01", now)).toBe(1);
  });
  it("90일이 되면 갱신 필요", () => {
    expect(isReviewDue("2026-12-02", now, 90)).toBe(true);
    expect(isReviewDue("2026-12-03", now, 90)).toBe(false);
  });
});

describe("추천 카드 훈련비 표시", () => {
  const badge = row({ guide_mode: "recommend_badge" });
  it("켜진 recommend_badge 제도가 있고 교육 프로그램일 때만", () => {
    expect(
      showsTrainingBadge(
        { itemType: "program", kind: "training" },
        [badge],
        null,
      ),
    ).toBe(true);
    expect(
      showsTrainingBadge({ itemType: "program", kind: "camp" }, [badge], null),
    ).toBe(false);
    expect(
      showsTrainingBadge(
        { itemType: "job_posting", kind: "training" },
        [badge],
        null,
      ),
    ).toBe(false);
    expect(
      showsTrainingBadge(
        { itemType: "program", kind: "training" },
        [{ ...badge, active: false }],
        null,
      ),
    ).toBe(false);
  });
  it("지역이 정해진 제도는 졸업생 지역과 맞아야", () => {
    const local = { ...badge, regions: ["capital" as const] };
    const item = { itemType: "program", kind: "training" };
    expect(showsTrainingBadge(item, [local], "capital")).toBe(true);
    expect(showsTrainingBadge(item, [local], "daegu_gyeongbuk")).toBe(false);
    expect(showsTrainingBadge(item, [local], null)).toBe(false);
  });
});

function input(values: Record<string, string | string[]>): PolicyFormInput {
  return {
    get: (k) => {
      const v = values[k];
      return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
    },
    getAll: (k) => {
      const v = values[k];
      return v === undefined ? [] : Array.isArray(v) ? v : [v];
    },
  };
}

describe("관리자 폼", () => {
  const ok = {
    name: " 테스트 제도 ",
    agency: "테스트 기관",
    guide_mode: "counselor_referral",
    regions: ["capital", "capital"],
    question_text_0: "질문 하나",
    question_expect_0: "no",
    question_text_2: "질문 셋",
    last_checked_at: "2026-12-10",
    official_url: "https://example.test/a",
  };

  it("모양을 맞춰 upsert_policy 인자로", () => {
    const r = parsePolicyForm(input(ok), "2026-12-13");
    expect(r).toEqual({
      ok: true,
      data: {
        id: null,
        name: "테스트 제도",
        agency: "테스트 기관",
        guide_mode: "counselor_referral",
        regions: ["capital"],
        questions: [
          { text: "질문 하나", expect: "no" },
          { text: "질문 셋", expect: "yes" },
        ],
        details: null,
        last_checked_at: "2026-12-10",
        official_url: "https://example.test/a",
        active: true,
      },
    });
  });

  it.each([
    [{ name: "" }, "name"],
    [{ guide_mode: "x" }, "guide_mode"],
    [{ regions: ["seoul"] }, "regions"],
    [{ last_checked_at: "2026-12-14" }, "last_checked_at"],
    [{ official_url: "ftp://x" }, "official_url"],
    [{ id: "not-a-uuid" }, "id"],
    [{ question_expect_0: "maybe" }, "questions"],
  ])("칸 오류 %o → %s", (over, field) => {
    expect(parsePolicyForm(input({ ...ok, ...over }), "2026-12-13")).toEqual({
      ok: false,
      field,
    });
  });

  it("active=false면 끈 채로 저장", () => {
    const r = parsePolicyForm(input({ ...ok, active: "false" }), "2026-12-13");
    expect(r.ok && r.data.active).toBe(false);
  });
});

describe("갱신 알림 메일", () => {
  it("제도 이름·마지막 확인 날짜와 관리 화면 링크", () => {
    const e = renderEmail(
      "policy_review_due",
      {
        policy_name: "테스트 제도",
        agency: "테스트 기관",
        last_checked_at: "2026-09-01",
      },
      { appUrl: "https://itda.example.test" },
    );
    expect(e.usedDefault).toBe(false);
    expect(e.subject).toContain("테스트 제도");
    expect(e.text).toContain("2026년 9월 1일");
    expect(e.text).toContain("https://itda.example.test/staff/policies");
  });
});
