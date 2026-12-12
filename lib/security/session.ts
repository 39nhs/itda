/**
 * 세션 시간 (설계서 "보안 기능 > 세션"): 졸업생은 30일, 상담사·관리자는 8시간 동안 활동이 없으면 로그아웃.
 *
 * proxy(lib/supabase/proxy.ts)가 요청마다 마지막 활동 쿠키를 읽어 판단하고 쿠키를 갱신한다.
 * - 쿠키 값: `v1.<세션 id>.<마지막 활동 epoch ms>`. 세션 id(JWT session_id)가 바뀌면(새로 로그인) 새로 센다.
 * - 쿠키가 없으면(처음 요청, 사용자가 지움) 로그인 시각(JWT amr의 timestamp)을 마지막 활동으로 본다.
 * - 역할은 JWT의 user_role 클레임(custom_access_token_hook)에서 읽는다. 없으면 8시간으로 먼저 판단하고,
 *   8시간이 넘었을 때만 DB에서 역할을 읽는다(졸업생이면 30일 기준으로 다시 판단).
 *
 * 이 파일은 순수 함수만 둔다(단위 테스트: lib/security/session.test.ts). 시간 숫자는 proxy가 요청마다 DB를 읽지 않도록
 * 코드에 둔다(설계서 숫자 그대로). 바꾸면 설계서와 같이 고친다.
 */

export type SessionRole = "graduate" | "counselor" | "admin";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** 무활동 로그아웃 시간(ms) */
export const IDLE_TIMEOUT_MS: Record<SessionRole, number> = {
  graduate: 30 * DAY,
  counselor: 8 * HOUR,
  admin: 8 * HOUR,
};

/** 역할을 모를 때 쓰는 가장 짧은 시간 */
export const STRICTEST_IDLE_MS = Math.min(...Object.values(IDLE_TIMEOUT_MS));

export const ACTIVITY_COOKIE = "itda_last_active";

/** 같은 쿠키를 너무 자주 다시 쓰지 않도록, 마지막 기록 뒤 이만큼 지나야 갱신한다 */
export const ACTIVITY_WRITE_INTERVAL_MS = 60 * 1000;

/** 쿠키 수명: 가장 긴 무활동 시간 + 하루 (그보다 먼저 사라져도 amr 시각으로 판단한다) */
export const ACTIVITY_COOKIE_MAX_AGE_SECONDS = Math.ceil(
  (Math.max(...Object.values(IDLE_TIMEOUT_MS)) + DAY) / 1000,
);

export function isSessionRole(v: unknown): v is SessionRole {
  return v === "graduate" || v === "counselor" || v === "admin";
}

export function serializeActivity(sessionId: string, at: number): string {
  return `v1.${sessionId}.${Math.floor(at)}`;
}

export function parseActivity(
  value: string | undefined | null,
): { sessionId: string; at: number } | null {
  if (!value) return null;
  const m = /^v1\.([A-Za-z0-9-]{1,64})\.(\d{1,15})$/.exec(value);
  if (!m) return null;
  return { sessionId: m[1], at: Number(m[2]) };
}

/** JWT 클레임 중 세션 판단에 쓰는 것 */
export type SessionClaims = {
  session_id?: unknown;
  user_role?: unknown;
  /** [{method, timestamp(초)}] */
  amr?: unknown;
  iat?: unknown;
};

/** 로그인(인증) 시각 ms. amr의 가장 늦은 timestamp, 없으면 iat */
export function authenticatedAt(claims: SessionClaims): number | null {
  let latest: number | null = null;
  if (Array.isArray(claims.amr)) {
    for (const entry of claims.amr) {
      const ts = (entry as { timestamp?: unknown })?.timestamp;
      if (typeof ts === "number" && Number.isFinite(ts))
        latest = Math.max(latest ?? 0, ts * 1000);
    }
  }
  if (latest == null && typeof claims.iat === "number")
    latest = claims.iat * 1000;
  return latest;
}

export type ActivityDecision =
  /** 계속. cookie가 있으면 응답에 그 값으로 쿠키를 쓴다 */
  | { action: "continue"; cookie: string | null }
  /** 무활동 시간이 지났다. 로그아웃하고 로그인 화면으로 */
  | { action: "expire"; idleMs: number; limitMs: number }
  /** 역할을 몰라 판단을 미뤘다. 역할을 읽어 role을 채워 다시 부른다 */
  | { action: "need_role"; idleMs: number };

/**
 * 무활동 로그아웃 판단.
 * @param role JWT user_role 또는 DB에서 읽은 역할. 모르면 null
 */
export function evaluateActivity(input: {
  now: number;
  claims: SessionClaims;
  cookie: string | undefined | null;
  role: SessionRole | null;
}): ActivityDecision {
  const { now, claims } = input;
  const sessionId =
    typeof claims.session_id === "string" && claims.session_id
      ? claims.session_id
      : "nosession";
  const parsed = parseActivity(input.cookie);
  const last =
    parsed && parsed.sessionId === sessionId
      ? parsed.at
      : (authenticatedAt(claims) ?? now);
  const idleMs = Math.max(0, now - Math.min(last, now));

  if (idleMs > STRICTEST_IDLE_MS) {
    if (input.role == null) return { action: "need_role", idleMs };
    const limitMs = IDLE_TIMEOUT_MS[input.role];
    if (idleMs > limitMs) return { action: "expire", idleMs, limitMs };
  }

  const fresh =
    parsed &&
    parsed.sessionId === sessionId &&
    now - parsed.at < ACTIVITY_WRITE_INTERVAL_MS;
  return {
    action: "continue",
    cookie: fresh ? null : serializeActivity(sessionId, now),
  };
}

/** 로그인 화면으로 보낼 때 붙이는 사유 (?reason=idle) */
export const IDLE_LOGOUT_REASON = "idle";
