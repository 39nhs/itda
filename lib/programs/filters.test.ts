import { describe, expect, it } from "vitest";
import { DAY_MS } from "@/lib/scoring/common";
import { NOW, application, card } from "./fixtures.test-helpers";
import {
  DEFAULT_FILTERS,
  filterAndSortPrograms,
  filtersToSearch,
  parseProgramFilters,
  pickRelaxedPrograms,
} from "./filters";
import { computeBadges } from "./view";

const iso = (ms: number) => new Date(ms).toISOString();

describe("거르기 값 읽기", () => {
  it("아는 코드만 받고 나머지는 기본값", () => {
    expect(parseProgramFilters({})).toEqual(DEFAULT_FILTERS);
    expect(
      parseProgramFilters({
        type: "internship",
        job: "it",
        deadline: "week",
        sort: "deadline",
      }),
    ).toEqual({
      type: "internship",
      job: "it",
      deadline: "week",
      sort: "deadline",
    });
    expect(
      parseProgramFilters({
        type: "x",
        job: ["marketing", "it"],
        deadline: "soon",
        sort: "?",
      }),
    ).toEqual({
      ...DEFAULT_FILTERS,
      job: "marketing",
    });
  });

  it("주소 검색어로 되돌리면 기본값은 빠진다", () => {
    expect(filtersToSearch(DEFAULT_FILTERS)).toBe("");
    expect(
      filtersToSearch({ ...DEFAULT_FILTERS, type: "camp", sort: "newest" }),
    ).toBe("?type=camp&sort=newest");
  });
});

describe("거르기와 정렬", () => {
  const open = card(
    { id: "open", title: "열림", type: "training", job_tags: ["it"] },
    { program_id: "open" },
  );
  const upcoming = card(
    {
      id: "upcoming",
      type: "internship",
      job_tags: ["marketing"],
      apply_opens_at: iso(NOW + 2 * DAY_MS),
      apply_closes_at: iso(NOW + 9 * DAY_MS),
    },
    { program_id: "upcoming" },
  );
  const closingSoon = card(
    { id: "soon", apply_closes_at: iso(NOW + 2 * DAY_MS) },
    { program_id: "soon" },
  );
  const closed = card(
    { id: "closed", apply_closes_at: iso(NOW - DAY_MS) },
    { program_id: "closed" },
  );
  const all = [open, upcoming, closingSoon, closed];

  it("기본은 신청할 수 있는 것 (마감 제외)", () => {
    const ids = filterAndSortPrograms(all, DEFAULT_FILTERS, NOW).map(
      (c) => c.program.id,
    );
    expect(ids).not.toContain("closed");
    expect(ids).toHaveLength(3);
  });

  it("마감 거르기: 지금 신청 중, 오픈 예정, 7일 안에 마감, 마감된 것까지", () => {
    const by = (deadline: (typeof DEFAULT_FILTERS)["deadline"]) =>
      filterAndSortPrograms(all, { ...DEFAULT_FILTERS, deadline }, NOW)
        .map((c) => c.program.id)
        .sort();
    expect(by("openNow")).toEqual(["open", "soon"]);
    expect(by("upcoming")).toEqual(["upcoming"]);
    expect(by("week")).toEqual(["open", "soon"]);
    expect(by("all")).toEqual(["closed", "open", "soon", "upcoming"]);
  });

  it("유형·직무 거르기", () => {
    expect(
      filterAndSortPrograms(
        all,
        { ...DEFAULT_FILTERS, type: "internship" },
        NOW,
      ).map((c) => c.program.id),
    ).toEqual(["upcoming"]);
    expect(
      filterAndSortPrograms(
        all,
        { ...DEFAULT_FILTERS, job: "marketing" },
        NOW,
      ).map((c) => c.program.id),
    ).toEqual(["upcoming"]);
  });

  it("추천순: 추천 순위 → 마감 가까운 순 → 최근 등록 순, 추천 없는 것은 뒤로", () => {
    const a = {
      ...open,
      recommendation: {
        rank: 2,
        score: 50,
        reason: null,
        reason_source: "template" as const,
      },
    };
    const b = {
      ...upcoming,
      recommendation: {
        rank: 1,
        score: 60,
        reason: null,
        reason_source: "template" as const,
      },
    };
    const ids = filterAndSortPrograms(
      [a, b, closingSoon],
      DEFAULT_FILTERS,
      NOW,
    ).map((c) => c.program.id);
    expect(ids).toEqual(["upcoming", "open", "soon"]);
  });

  it("마감 가까운 순은 마감된 것을 맨 뒤로", () => {
    const ids = filterAndSortPrograms(
      all,
      { ...DEFAULT_FILTERS, deadline: "all", sort: "deadline" },
      NOW,
    ).map((c) => c.program.id);
    expect(ids).toEqual(["soon", "open", "upcoming", "closed"]);
  });

  it("최근 등록 순", () => {
    const older = card(
      { id: "older", created_at: "2026-11-01T00:00:00Z" },
      { program_id: "older" },
    );
    const newer = card(
      { id: "newer", created_at: "2026-12-10T00:00:00Z" },
      { program_id: "newer" },
    );
    expect(
      filterAndSortPrograms(
        [older, newer],
        { ...DEFAULT_FILTERS, sort: "newest" },
        NOW,
      ).map((c) => c.program.id),
    ).toEqual(["newer", "older"]);
  });
});

describe("여유 프로그램 함께 보이기", () => {
  it("여유 배지가 있고 아직 신청하지 않았고 자격이 되는 것만, 최대 3개", () => {
    const relaxed = (id: string, over = {}) =>
      card(
        { id, selection_type: "selective" },
        { program_id: id, applied_count: 2 },
        over,
      );
    const items = [
      relaxed("r1"),
      relaxed("r2", { application: application({ program_id: "r2" }) }),
      relaxed("r3", { ineligibleReasons: ["졸업 2년 이내만 가능"] }),
      relaxed("r4"),
      relaxed("r5"),
      relaxed("r6"),
      card(
        { id: "busy", selection_type: "selective" },
        { program_id: "busy", applied_count: 40 },
      ),
    ];
    const badges = computeBadges(items, NOW);
    const picked = pickRelaxedPrograms(items, badges, NOW).map(
      (c) => c.program.id,
    );
    expect(picked).toHaveLength(3);
    expect(picked).not.toContain("r2");
    expect(picked).not.toContain("r3");
    expect(picked).not.toContain("busy");
  });
});
