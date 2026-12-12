import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { throttle } from "./throttle";

describe("다시 그리기 간격 제한 (1초에 한 번)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("처음은 바로, 간격 안의 호출은 간격 끝에 마지막 값으로 한 번", () => {
    const calls: number[] = [];
    const f = throttle((n: number) => calls.push(n), 1000);
    f(1);
    f(2);
    f(3);
    expect(calls).toEqual([1]);
    vi.advanceTimersByTime(999);
    expect(calls).toEqual([1]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual([1, 3]);
  });

  it("초당 수십 번 불러도 1초에 한 번을 넘지 않는다", () => {
    let count = 0;
    const f = throttle(() => count++, 1000);
    for (let i = 0; i < 100; i++) {
      f();
      vi.advanceTimersByTime(50); // 5초 동안 100번
    }
    vi.advanceTimersByTime(1000);
    expect(count).toBeLessThanOrEqual(6);
    expect(count).toBeGreaterThanOrEqual(5);
  });

  it("간격이 지난 뒤 부르면 다시 바로 실행", () => {
    const calls: number[] = [];
    const f = throttle((n: number) => calls.push(n), 1000);
    f(1);
    vi.advanceTimersByTime(1500);
    f(2);
    expect(calls).toEqual([1, 2]);
  });

  it("cancel하면 남은 실행이 사라진다 (화면 정리)", () => {
    const calls: number[] = [];
    const f = throttle((n: number) => calls.push(n), 1000);
    f(1);
    f(2);
    f.cancel();
    vi.advanceTimersByTime(2000);
    expect(calls).toEqual([1]);
  });
});
