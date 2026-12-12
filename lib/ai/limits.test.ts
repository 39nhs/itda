import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  checkDailyLimit,
  kstDayRange,
  recommendationReasonCacheKey,
} from "./limits";

describe("checkDailyLimit", () => {
  it("한도 안이면 허용하고 남은 횟수를 돌려준다", () => {
    expect(checkDailyLimit({ usedToday: 0, limit: 30 })).toEqual({
      allowed: true,
      remaining: 30,
    });
    expect(checkDailyLimit({ usedToday: 29, limit: 30 })).toEqual({
      allowed: true,
      remaining: 1,
    });
  });

  it("한도에 닿거나 넘으면 막는다", () => {
    expect(checkDailyLimit({ usedToday: 30, limit: 30 })).toEqual({
      allowed: false,
      remaining: 0,
    });
    expect(checkDailyLimit({ usedToday: 31, limit: 30 })).toEqual({
      allowed: false,
      remaining: 0,
    });
  });

  it("한도가 0이거나 잘못된 값이면 막는다", () => {
    expect(checkDailyLimit({ usedToday: 0, limit: 0 }).allowed).toBe(false);
    expect(checkDailyLimit({ usedToday: 0, limit: Number.NaN }).allowed).toBe(
      false,
    );
    expect(checkDailyLimit({ usedToday: Number.NaN, limit: 10 }).allowed).toBe(
      false,
    );
  });
});

describe("kstDayRange", () => {
  it("한국 날짜 자정 기준 범위를 UTC로 돌려준다", () => {
    // KST 2026-03-02 08:30 = UTC 2026-03-01 23:30
    const { start, end } = kstDayRange(new Date("2026-03-01T23:30:00Z"));
    expect(start.toISOString()).toBe("2026-03-01T15:00:00.000Z");
    expect(end.toISOString()).toBe("2026-03-02T15:00:00.000Z");
  });

  it("KST 자정 직전은 전날이다", () => {
    const { start } = kstDayRange(new Date("2026-03-01T14:59:59Z"));
    expect(start.toISOString()).toBe("2026-02-28T15:00:00.000Z");
  });
});

describe("recommendationReasonCacheKey", () => {
  it("(졸업생, 프로그램, 체크인 버전) 조합마다 다른 키를 만든다", () => {
    const base = { graduateId: "g1", programId: "p1", checkinVersion: 3 };
    const key = recommendationReasonCacheKey(base);
    expect(key).toBe(recommendationReasonCacheKey({ ...base }));
    expect(key).not.toBe(
      recommendationReasonCacheKey({ ...base, checkinVersion: 4 }),
    );
    expect(key).not.toBe(
      recommendationReasonCacheKey({ ...base, programId: "p2" }),
    );
    expect(key).not.toBe(
      recommendationReasonCacheKey({ ...base, graduateId: "g2" }),
    );
  });

  it("구분자가 든 id로 키가 겹치지 않는다", () => {
    const a = recommendationReasonCacheKey({
      graduateId: "g:1",
      programId: "p",
      checkinVersion: 1,
    });
    const b = recommendationReasonCacheKey({
      graduateId: "g",
      programId: "1:p",
      checkinVersion: 1,
    });
    expect(a).not.toBe(b);
  });
});
