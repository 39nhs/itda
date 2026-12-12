import { describe, expect, it } from "vitest";
import {
  badgesForPrograms,
  competitionBadges,
  competitionRatio,
  currentRatio,
  expectedRatio,
  formatRatio,
  isClosingSoon,
  popularThreshold,
} from "./competition";
import type { ProgramStats } from "./types";

const NOW = new Date("2026-12-13T01:00:00Z");
const hours = (h: number) =>
  new Date(NOW.getTime() + h * 3600_000).toISOString();

const stats = (
  wish: number,
  applied: number,
  capacity: number,
  id = "p",
): ProgramStats => ({
  program_id: id,
  wish_count: wish,
  applied_count: applied,
  confirmed_count: 0,
  waitlist_count: 0,
  capacity,
});

describe("경쟁률 계산", () => {
  it("신청 42 / 정원 10 = 4.2 : 1", () => {
    expect(currentRatio(42, 10)).toBe(4.2);
    expect(formatRatio(4.2)).toBe("4.2 : 1");
  });

  it("관심 담기 48 / 정원 10 = 예상 4.8 : 1", () => {
    expect(expectedRatio(48, 10)).toBe(4.8);
  });

  it("정원 0이면 null", () => {
    expect(currentRatio(3, 0)).toBeNull();
    expect(expectedRatio(3, 0)).toBeNull();
  });

  it("오픈 전에는 예상 경쟁률, 오픈 시각부터는 신청 기준", () => {
    const s = stats(48, 0, 10);
    expect(competitionRatio(s, { apply_opens_at: hours(1) }, NOW)).toEqual({
      kind: "expected",
      ratio: 4.8,
    });
    expect(competitionRatio(s, { apply_opens_at: hours(0) }, NOW)).toEqual({
      kind: "current",
      ratio: 0,
    });
  });

  it("소수 첫째 자리 반올림", () => {
    expect(formatRatio(7 / 3)).toBe("2.3 : 1");
    expect(formatRatio(0.6)).toBe("0.6 : 1");
    expect(formatRatio(3)).toBe("3.0 : 1");
  });
});

describe("배지", () => {
  it("마감 임박: 마감 24시간 전부터 마감 전까지", () => {
    expect(isClosingSoon(hours(24), NOW)).toBe(true);
    expect(isClosingSoon(hours(24.01), NOW)).toBe(false);
    expect(isClosingSoon(hours(0.5), NOW)).toBe(true);
    expect(isClosingSoon(hours(0), NOW)).toBe(false);
    expect(isClosingSoon(hours(-1), NOW)).toBe(false);
  });

  it("여유: 경쟁률 1 : 1 미만", () => {
    const ctx = { now: NOW, popularThreshold: null };
    expect(
      competitionBadges({ apply_closes_at: hours(100), ratio: 0.99 }, ctx),
    ).toEqual(["여유"]);
    expect(
      competitionBadges({ apply_closes_at: hours(100), ratio: 1 }, ctx),
    ).toEqual([]);
    expect(
      competitionBadges({ apply_closes_at: hours(100), ratio: null }, ctx),
    ).toEqual([]);
  });

  it("인기 기준: 상위 10%, 10개면 1등 값, 11개면 2등 값", () => {
    const ten = [4.2, 3, 2.5, 2, 1.8, 1.5, 1.2, 1, 0.8, 0.6];
    expect(popularThreshold(ten)).toBe(4.2);
    expect(popularThreshold([...ten, 5])).toBe(4.2);
    expect(popularThreshold([null, null])).toBeNull();
    expect(popularThreshold([0.5])).toBe(0.5);
  });

  it("인기는 경쟁률 1 이상일 때만 (여유와 같이 붙지 않음)", () => {
    expect(
      competitionBadges(
        { apply_closes_at: hours(100), ratio: 0.5 },
        { now: NOW, popularThreshold: 0.5 },
      ),
    ).toEqual(["여유"]);
  });

  it("목록 전체: 마감 임박과 인기가 함께 붙을 수 있다", () => {
    const programs = [
      { id: "a", applied: 42, cap: 10, closes: hours(10) },
      { id: "b", applied: 20, cap: 10, closes: hours(100) },
      { id: "c", applied: 6, cap: 10, closes: hours(100) },
      { id: "d", applied: 10, cap: 10, closes: hours(100) },
    ];
    const m = badgesForPrograms(
      programs.map((p) => ({
        program: {
          id: p.id,
          apply_opens_at: hours(-48),
          apply_closes_at: p.closes,
        },
        stats: stats(0, p.applied, p.cap, p.id),
      })),
      NOW,
    );
    expect(m.get("a")!.badges).toEqual(["마감 임박", "인기"]);
    expect(m.get("b")!.badges).toEqual([]);
    expect(m.get("c")!.badges).toEqual(["여유"]);
    expect(m.get("d")!.badges).toEqual([]);
    expect(m.get("a")!.ratio).toEqual({ kind: "current", ratio: 4.2 });
  });
});
