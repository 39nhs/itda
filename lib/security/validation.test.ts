import { describe, expect, it } from "vitest";
import {
  birthSchema,
  emailSchema,
  exportReasonSchema,
  freeText,
  hasHtml,
  optionalFreeText,
  parseInput,
  passwordSchema,
  phoneSchema,
  studentNoSchema,
} from "./validation";

const ok = <T>(r: { success: boolean; data?: T }) =>
  r.success ? r.data : "FAIL";
const err = (r: {
  success: boolean;
  error?: { issues: { message: string }[] };
}) => (r.success ? "OK" : r.error!.issues[0].message);

describe("학번", () => {
  it("영문·숫자 4~20자, 공백 제거, 영문은 대문자", () => {
    expect(ok(studentNoSchema.safeParse(" 20191234 "))).toBe("20191234");
    expect(ok(studentNoSchema.safeParse("t0000001"))).toBe("T0000001");
  });
  it.each(["123", "2019-1234", "학번1234", "", "1".repeat(21), "1234; drop"])(
    "거절: %s",
    (v) => {
      expect(err(studentNoSchema.safeParse(v))).toBe("invalid_student_no");
    },
  );
});

describe("이메일", () => {
  it("소문자로 맞춘다", () => {
    expect(ok(emailSchema.safeParse("  Grad.A@Example.TEST "))).toBe(
      "grad.a@example.test",
    );
  });
  it.each(["no-at", "a@", "@b.com", "a b@c.com", `${"a".repeat(250)}@b.com`])(
    "거절: %s",
    (v) => {
      expect(err(emailSchema.safeParse(v))).toBe("invalid_email");
    },
  );
});

describe("전화번호", () => {
  it.each([
    ["010-1234-5678", "010-1234-5678"],
    ["01012345678", "010-1234-5678"],
    ["010 1234 5678", "010-1234-5678"],
    ["+82 10 1234 5678", "010-1234-5678"],
    ["02-123-4567", "02-123-4567"],
    ["031-1234-5678", "031-1234-5678"],
  ])("%s → %s", (v, out) => {
    expect(ok(phoneSchema.safeParse(v))).toBe(out);
  });
  it.each(["abc", "1234", "010-1234", "1588-1234", "010-1234-56789"])(
    "거절: %s",
    (v) => {
      expect(err(phoneSchema.safeParse(v))).toBe("invalid_phone");
    },
  );
});

describe("생년월일", () => {
  it.each([
    ["010304", "010304"],
    ["20010304", "20010304"],
    ["2001-03-04", "20010304"],
  ])("%s → %s", (v, out) => {
    expect(ok(birthSchema.safeParse(v))).toBe(out);
  });
  it.each(["0103", "2001/03/04", "011304", "010332", "abcdef"])(
    "거절: %s",
    (v) => {
      expect(err(birthSchema.safeParse(v))).toBe("invalid_birth");
    },
  );
});

describe("비밀번호: 10자 이상", () => {
  it("9자는 짧다, 10자는 된다, 72자 넘으면 길다", () => {
    expect(err(passwordSchema.safeParse("123456789"))).toBe(
      "password_too_short",
    );
    expect(err(passwordSchema.safeParse("1234567890"))).toBe("OK");
    expect(err(passwordSchema.safeParse("a".repeat(73)))).toBe(
      "password_too_long",
    );
  });
});

describe("자유 입력: 길이 제한, HTML 불가", () => {
  const memo = freeText(10);
  it("앞뒤 공백을 지우고 길이를 본다", () => {
    expect(ok(memo.safeParse("  메모  "))).toBe("메모");
    expect(err(memo.safeParse("   "))).toBe("required");
    expect(err(memo.safeParse("가".repeat(11)))).toBe("too_long");
  });
  it.each([
    "<script>alert(1)</script>",
    "<b>굵게</b>",
    "</p>",
    "<!-- x -->",
    "< img src=x>",
  ])("HTML 거절: %s", (v) => {
    expect(err(freeText(100).safeParse(v))).toBe("html_not_allowed");
  });
  it("부등호를 쓴 보통 문장은 된다", () => {
    expect(ok(freeText(100).safeParse("연봉 3000 < 4000, 1 > 0"))).toBe(
      "연봉 3000 < 4000, 1 > 0",
    );
    expect(hasHtml("a<3 b")).toBe(false);
  });
  it("optionalFreeText: 빈 값은 null", () => {
    const s = optionalFreeText(10);
    expect(ok(s.safeParse(""))).toBeNull();
    expect(ok(s.safeParse(undefined))).toBeNull();
    expect(ok(s.safeParse(" 있음 "))).toBe("있음");
    expect(err(s.safeParse("<i>x</i>"))).toBe("html_not_allowed");
  });
  it("내보내기 사유는 2자 이상", () => {
    expect(err(exportReasonSchema.safeParse("가"))).toBe("too_short");
    expect(ok(exportReasonSchema.safeParse("회의"))).toBe("회의");
  });
});

describe("parseInput: 필드별 오류 코드", () => {
  it("틀린 필드마다 첫 오류 코드를 모은다. 값이 없으면 required", async () => {
    const { identityInputSchema } = await import("./validation");
    const r = parseInput(identityInputSchema, {
      studentNo: "1",
      name: "<b>",
      birth: "x",
    });
    expect(r).toEqual({
      ok: false,
      code: "invalid_input",
      fields: {
        studentNo: "invalid_student_no",
        name: "html_not_allowed",
        birth: "invalid_birth",
        email: "required",
      },
    });
  });
  it("맞으면 정리된 값을 돌려준다", async () => {
    const { identityInputSchema } = await import("./validation");
    expect(
      parseInput(identityInputSchema, {
        studentNo: "t1234",
        name: " 홍길동 ",
        birth: "2001-03-04",
        email: "A@B.KR",
      }),
    ).toEqual({
      ok: true,
      data: {
        studentNo: "T1234",
        name: "홍길동",
        birth: "20010304",
        email: "a@b.kr",
      },
    });
  });
});
