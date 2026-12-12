import { describe, expect, it } from "vitest";
import { hasMessage, interpolate, listMessages, t } from "@/lib/i18n";

describe("문구 도우미 t()", () => {
  it("점으로 이은 키로 문구를 찾는다", () => {
    expect(t("common.appName")).toBe("잇다");
    expect(t("graduate.landing.cta")).toBe("3분 체크인 시작");
  });

  it("{이름} 자리에 값을 넣고, 값이 없는 자리는 그대로 둔다", () => {
    expect(interpolate("{name}님, 반가워요", { name: "가나" })).toBe(
      "가나님, 반가워요",
    );
    expect(
      interpolate("신청 {count}명 / 정원 {capacity}명", { count: 42 }),
    ).toBe("신청 42명 / 정원 {capacity}명");
    expect(t("common.appName", { unused: 1 })).toBe("잇다");
  });

  it("없는 키는 키 이름을 돌려줘 화면이 깨지지 않게 한다", () => {
    expect(hasMessage("no.such.key")).toBe(false);
    expect(t("no.such.key" as never)).toBe("no.such.key");
    // 문자열이 아닌 중간 노드도 문구가 아니다
    expect(hasMessage("graduate.nav")).toBe(false);
  });

  it("모든 문구가 비어 있지 않은 문자열이다", () => {
    for (const { key, value } of listMessages()) {
      expect(typeof value, key).toBe("string");
      expect(value.trim().length, key).toBeGreaterThan(0);
      expect(hasMessage(key)).toBe(true);
    }
  });
});
