import { describe, expect, it } from "vitest";
import { maskEmail, maskName, maskPhone } from "./mask";

describe("maskPhone: 목록에서 연락처 가운데를 가린다 (010-****-1234)", () => {
  it.each([
    ["010-1234-5678", "010-****-5678"],
    ["01012345678", "010-****-5678"],
    ["010 1234 5678", "010-****-5678"],
    ["011-123-4567", "011-***-4567"],
    ["+82 10-1234-5678", "010-****-5678"],
    ["+82-010-1234-5678", "010-****-5678"],
    ["02-123-4567", "02-***-4567"],
    ["02-1234-5678", "02-****-5678"],
    ["031-123-4567", "031-***-4567"],
  ])("%s → %s", (input, out) => {
    expect(maskPhone(input)).toBe(out);
  });

  it("형식을 모르면 마지막 4자리만 남긴다", () => {
    expect(maskPhone("1588-1234")).toBe("****1234");
    expect(maskPhone("123")).toBe("***");
  });

  it("빈 값은 null", () => {
    expect(maskPhone(null)).toBeNull();
    expect(maskPhone(undefined)).toBeNull();
    expect(maskPhone("  ")).toBeNull();
  });

  it("가린 결과에 가운데 숫자가 남지 않는다", () => {
    const masked = maskPhone("010-9876-5432")!;
    expect(masked).not.toContain("9876");
  });
});

describe("maskEmail: a***@... (DB public.mask_email과 같은 모양)", () => {
  it.each([
    ["abc@example.com", "a***@example.com"],
    ["a@example.com", "a***@example.com"],
    ["Hong.Gil@school.ac.kr", "H***@school.ac.kr"],
    ["한글@example.com", "한***@example.com"],
    ["😀abc@example.com", "😀***@example.com"],
  ])("%s → %s", (input, out) => {
    expect(maskEmail(input)).toBe(out);
  });

  it("@가 없거나 빈 값은 null", () => {
    expect(maskEmail("no-at-sign")).toBeNull();
    expect(maskEmail(null)).toBeNull();
  });
});

describe("maskName", () => {
  it.each([
    ["홍길동", "홍*동"],
    ["남궁민수", "남**수"],
    ["김철", "김*"],
    ["이", "이"],
  ])("%s → %s", (input, out) => {
    expect(maskName(input)).toBe(out);
  });
  it("빈 값은 null", () => {
    expect(maskName(" ")).toBeNull();
    expect(maskName(null)).toBeNull();
  });
});

describe("maskPhone: 짧은 번호와 숫자 없는 값 (예전 lib/staff-core/mask.ts와 합친 규칙)", () => {
  it("5~6자리는 끝 2자리만, 숫자가 없으면 null", () => {
    expect(maskPhone("12345")).toBe("***45");
    expect(maskPhone("없음")).toBeNull();
  });
  it("@ 앞이 비면 null", () => {
    expect(maskEmail("@x")).toBeNull();
  });
});
