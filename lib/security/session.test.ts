import { describe, expect, it } from "vitest";
import {
  ACTIVITY_COOKIE_MAX_AGE_SECONDS,
  authenticatedAt,
  evaluateActivity,
  IDLE_TIMEOUT_MS,
  parseActivity,
  serializeActivity,
} from "./session";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2027-03-02T09:00:00Z");
const SID = "8f6c7a2e-1111-4222-8333-944455556666";
const claims = (over: Record<string, unknown> = {}) => ({
  session_id: SID,
  amr: [{ method: "password", timestamp: Math.floor((NOW - 2 * HOUR) / 1000) }],
  ...over,
});
const cookieAt = (msAgo: number, sid = SID) =>
  serializeActivity(sid, NOW - msAgo);

describe("세션 시간 숫자 (설계서: 졸업생 30일, 상담사·관리자 8시간)", () => {
  it("무활동 로그아웃 시간", () => {
    expect(IDLE_TIMEOUT_MS).toEqual({
      graduate: 30 * DAY,
      counselor: 8 * HOUR,
      admin: 8 * HOUR,
    });
  });
  it("쿠키는 가장 긴 시간보다 오래 남는다", () => {
    expect(ACTIVITY_COOKIE_MAX_AGE_SECONDS * 1000).toBeGreaterThan(30 * DAY);
  });
});

describe("evaluateActivity: 무활동 로그아웃", () => {
  it("상담사: 7시간 59분 쉬면 계속, 8시간 넘게 쉬면 로그아웃", () => {
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: cookieAt(8 * HOUR - 60_000),
        role: "counselor",
      }),
    ).toMatchObject({ action: "continue" });
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: cookieAt(8 * HOUR + 1),
        role: "counselor",
      }),
    ).toEqual({ action: "expire", idleMs: 8 * HOUR + 1, limitMs: 8 * HOUR });
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: cookieAt(9 * HOUR),
        role: "admin",
      }).action,
    ).toBe("expire");
  });

  it("졸업생: 29일 쉬어도 계속, 30일 넘게 쉬면 로그아웃", () => {
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: cookieAt(29 * DAY),
        role: "graduate",
      }).action,
    ).toBe("continue");
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: cookieAt(30 * DAY + 1),
        role: "graduate",
      }).action,
    ).toBe("expire");
  });

  it("역할을 모르면 8시간까지는 판단하고, 넘으면 역할을 읽으라고 한다", () => {
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: cookieAt(HOUR),
        role: null,
      }).action,
    ).toBe("continue");
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: cookieAt(9 * HOUR),
        role: null,
      }),
    ).toEqual({
      action: "need_role",
      idleMs: 9 * HOUR,
    });
  });

  it("쿠키가 없으면 로그인 시각(amr)을 마지막 활동으로 본다 (쿠키를 지워도 시간이 늘지 않음)", () => {
    const loggedIn9hAgo = claims({
      amr: [
        { method: "password", timestamp: Math.floor((NOW - 9 * HOUR) / 1000) },
      ],
    });
    expect(
      evaluateActivity({
        now: NOW,
        claims: loggedIn9hAgo,
        cookie: undefined,
        role: "counselor",
      }).action,
    ).toBe("expire");
    expect(
      evaluateActivity({
        now: NOW,
        claims: loggedIn9hAgo,
        cookie: undefined,
        role: "graduate",
      }),
    ).toEqual({
      action: "continue",
      cookie: serializeActivity(SID, NOW),
    });
  });

  it("다른 세션(새로 로그인)의 쿠키는 무시한다 (예전 쿠키 때문에 바로 로그아웃되지 않음)", () => {
    const r = evaluateActivity({
      now: NOW,
      claims: claims(),
      cookie: cookieAt(40 * DAY, "old-session"),
      role: "counselor",
    });
    expect(r).toEqual({
      action: "continue",
      cookie: serializeActivity(SID, NOW),
    });
  });

  it("쿠키는 1분에 한 번만 다시 쓴다", () => {
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: cookieAt(30_000),
        role: "admin",
      }),
    ).toEqual({
      action: "continue",
      cookie: null,
    });
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: cookieAt(61_000),
        role: "admin",
      }),
    ).toEqual({
      action: "continue",
      cookie: serializeActivity(SID, NOW),
    });
  });

  it("망가진 쿠키·미래 시각은 믿지 않는다", () => {
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: "garbage",
        role: "admin",
      }),
    ).toMatchObject({
      action: "continue",
    });
    // 미래 시각 쿠키 → 지금으로 본다 (쉰 시간 0)
    const future = serializeActivity(SID, NOW + 10 * DAY);
    expect(
      evaluateActivity({
        now: NOW,
        claims: claims(),
        cookie: future,
        role: "admin",
      }).action,
    ).toBe("continue");
  });
});

describe("쿠키·클레임 해석", () => {
  it("serialize/parse", () => {
    expect(parseActivity(serializeActivity("abc-1", 123))).toEqual({
      sessionId: "abc-1",
      at: 123,
    });
    expect(parseActivity("v2.x.1")).toBeNull();
    expect(parseActivity("v1.a b.1")).toBeNull();
    expect(parseActivity(undefined)).toBeNull();
  });
  it("authenticatedAt: amr 중 가장 늦은 시각, 없으면 iat", () => {
    expect(
      authenticatedAt({
        amr: [
          { method: "password", timestamp: 100 },
          { method: "totp", timestamp: 200 },
        ],
      }),
    ).toBe(200_000);
    expect(authenticatedAt({ iat: 50 })).toBe(50_000);
    expect(authenticatedAt({})).toBeNull();
  });
});
