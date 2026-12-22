import { describe, expect, it } from "vitest";
import { errorDigest } from "./error-digest";

describe("오류 번호 (errorDigest)", () => {
  it("서버 오류의 digest를 돌려준다", () => {
    expect(
      errorDigest(Object.assign(new Error("x"), { digest: "123456" })),
    ).toBe("123456");
  });

  it("digest가 없거나 오류 객체가 아니면 null", () => {
    expect(errorDigest(new Error("비밀 메시지"))).toBeNull();
    expect(errorDigest("문자열")).toBeNull();
    expect(errorDigest(null)).toBeNull();
    expect(errorDigest({ digest: 1 })).toBeNull();
  });

  it("번호 모양이 아니면 보여 주지 않는다", () => {
    expect(errorDigest({ digest: "a@example.test 님" })).toBeNull();
    expect(errorDigest({ digest: "1".repeat(65) })).toBeNull();
  });
});
