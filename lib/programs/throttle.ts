/**
 * 간격 안에 여러 번 불러도 한 번만 실행하는 도우미 (앞·뒤 모두 실행).
 * 실시간 경쟁률을 "1초에 한 번까지만 다시 그린다"(설계서 "동시 접속 처리")에 쓴다.
 * - 처음 부르면 바로 실행한다.
 * - 간격 안에 다시 부르면 간격이 끝날 때 마지막 값으로 한 번 더 실행한다.
 * - cancel()로 남은 실행을 지운다 (컴포넌트 정리 때).
 */
export interface Throttled<A extends unknown[]> {
  (...args: A): void;
  cancel(): void;
}

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export function throttle<A extends unknown[]>(
  fn: (...args: A) => void,
  intervalMs: number,
  clock: Clock = realClock,
): Throttled<A> {
  let last = Number.NEGATIVE_INFINITY;
  let timer: unknown = null;
  let pending: A | null = null;

  const run = (args: A) => {
    last = clock.now();
    fn(...args);
  };

  const throttled = ((...args: A) => {
    const wait = last + intervalMs - clock.now();
    if (wait <= 0 && timer == null) {
      run(args);
      return;
    }
    pending = args;
    if (timer == null) {
      timer = clock.setTimeout(
        () => {
          timer = null;
          const p = pending;
          pending = null;
          if (p) run(p);
        },
        Math.max(0, wait),
      );
    }
  }) as Throttled<A>;

  throttled.cancel = () => {
    if (timer != null) clock.clearTimeout(timer);
    timer = null;
    pending = null;
  };
  return throttled;
}
