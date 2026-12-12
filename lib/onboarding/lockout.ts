/**
 * 본인 확인 3회 실패 → 10분 잠금 안내 (설계서 "온보딩": 2단계에서 3회 실패하면 10분 잠금 후 상담사 확인 요청으로 안내).
 *
 * 이 파일은 화면 안내용 클라이언트 카운트다. 브라우저 저장소를 지우면 풀리므로 실제 차단은 서버 액션의
 * 요청 제한(E25)이 맡는다. 서버 차단이 생기면 숫자를 그쪽 설정에서 내려받게 바꾼다.
 */

/** 설계서 온보딩 표의 숫자 */
export const IDENTITY_MAX_FAILURES = 3;
export const IDENTITY_LOCK_MS = 10 * 60 * 1000;

export const LOCK_STORAGE_KEY = "itda.signup.identity-lock";

export type LockState = {
  /** 지금까지 연속 실패 수 (잠금이 걸리면 0으로 돌아간다) */
  failures: number;
  /** 잠금이 풀리는 시각(ms). 없으면 null */
  lockedUntil: number | null;
};

export const EMPTY_LOCK: LockState = { failures: 0, lockedUntil: null };

/** 저장된 문자열 → 상태. 망가진 값이면 빈 상태 */
export function parseLockState(raw: string | null | undefined): LockState {
  if (!raw) return EMPTY_LOCK;
  try {
    const v = JSON.parse(raw) as Partial<LockState>;
    const failures =
      typeof v.failures === "number" &&
      Number.isInteger(v.failures) &&
      v.failures >= 0
        ? Math.min(v.failures, IDENTITY_MAX_FAILURES)
        : 0;
    const lockedUntil =
      typeof v.lockedUntil === "number" && Number.isFinite(v.lockedUntil)
        ? v.lockedUntil
        : null;
    return { failures, lockedUntil };
  } catch {
    return EMPTY_LOCK;
  }
}

/** 잠금이 끝났으면 지운다 */
export function normalizeLock(state: LockState, now: number): LockState {
  if (state.lockedUntil !== null && state.lockedUntil <= now) return EMPTY_LOCK;
  return state;
}

/** 남은 잠금 시간(ms). 잠겨 있지 않으면 0 */
export function lockRemainingMs(state: LockState, now: number): number {
  return state.lockedUntil !== null && state.lockedUntil > now
    ? state.lockedUntil - now
    : 0;
}

export function isLocked(state: LockState, now: number): boolean {
  return lockRemainingMs(state, now) > 0;
}

/** 실패 1회를 더한다. 3회째면 10분 잠금 */
export function registerFailure(state: LockState, now: number): LockState {
  const current = normalizeLock(state, now);
  if (isLocked(current, now)) return current;
  const failures = current.failures + 1;
  if (failures >= IDENTITY_MAX_FAILURES) {
    return { failures: 0, lockedUntil: now + IDENTITY_LOCK_MS };
  }
  return { failures, lockedUntil: null };
}

/** 잠금까지 남은 시도 횟수 */
export function attemptsLeft(state: LockState): number {
  return Math.max(0, IDENTITY_MAX_FAILURES - state.failures);
}
