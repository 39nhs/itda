"use client";

/**
 * 본인 확인 실패 카운트(브라우저 저장소). 3회 실패하면 10분 동안 본인 확인 버튼을 멈추고 안내한다.
 * 화면 안내용이며 실제 차단은 서버(E25)가 한다. 계산은 lib/onboarding/lockout.ts.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  LOCK_STORAGE_KEY,
  attemptsLeft,
  isLocked,
  normalizeLock,
  parseLockState,
  registerFailure,
} from "@/lib/onboarding/lockout";

const CHANGE_EVENT = "itda:identity-lock";

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(LOCK_STORAGE_KEY);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function useIdentityLock() {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 5_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, []);

  const state = parseLockState(raw);
  const ready = now > 0;
  const current = ready ? normalizeLock(state, now) : state;
  const locked = ready && isLocked(current, now);

  const recordFailure = useCallback(() => {
    const at = Date.now();
    const next = registerFailure(parseLockState(readRaw()), at);
    try {
      window.localStorage.setItem(LOCK_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // 저장소를 쓸 수 없으면(사생활 보호 모드 등) 안내 없이 진행한다
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
    setNow(at);
  }, []);

  return {
    locked,
    lockedUntil: locked ? current.lockedUntil : null,
    attemptsLeft: attemptsLeft(current),
    failures: current.failures,
    recordFailure,
  };
}
