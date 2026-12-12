import { describe, expect, it } from "vitest";
import {
  destinationAfterLogin,
  isStaffPath,
  safeNextPath,
} from "@/lib/onboarding/safe-next";
import {
  attemptsLeft,
  EMPTY_LOCK,
  IDENTITY_LOCK_MS,
  isLocked,
  lockRemainingMs,
  normalizeLock,
  parseLockState,
  registerFailure,
} from "@/lib/onboarding/lockout";
import {
  fieldErrorKey,
  fieldErrorsOf,
  identitySchema,
  isValidBirth6,
  loginSchema,
  newAccountSchema,
  newPasswordSchema,
  otpSchema,
} from "@/lib/onboarding/validation";

describe("next 파라미터: 같은 사이트 경로만", () => {
  it("사이트 안 경로는 그대로 (검색어·해시 포함)", () => {
    expect(safeNextPath("/programs/abc?x=1#top")).toBe("/programs/abc?x=1#top");
    expect(safeNextPath("/home")).toBe("/home");
  });

  it("다른 사이트로 나가는 값은 버린다", () => {
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "javascript:alert(1)",
      "home",
      "",
      "/%0d%0aSet-Cookie:x",
      "/\u0000x",
      undefined,
      null,
      42,
    ]) {
      const out = safeNextPath(bad);
      if (out !== null)
        expect(out.startsWith("/") && !out.startsWith("//")).toBe(true);
      if (typeof bad === "string" && !bad.startsWith("/%"))
        expect(out, String(bad)).toBeNull();
    }
  });

  it("역할에 맞는 경로로만 돌려보낸다", () => {
    expect(destinationAfterLogin("graduate", "/programs/1")).toBe(
      "/programs/1",
    );
    expect(destinationAfterLogin("graduate", "/staff/dashboard")).toBe("/home");
    expect(destinationAfterLogin("counselor", "/staff/graduates/1")).toBe(
      "/staff/graduates/1",
    );
    expect(destinationAfterLogin("admin", "/home")).toBe("/staff/dashboard");
    expect(destinationAfterLogin("graduate", null)).toBe("/home");
    expect(
      destinationAfterLogin("counselor", "https://evil.example/staff"),
    ).toBe("/staff/dashboard");
  });

  it("로그인·가입 화면으로는 돌려보내지 않는다", () => {
    expect(destinationAfterLogin("graduate", "/login")).toBe("/home");
    expect(destinationAfterLogin("graduate", "/login/reset")).toBe("/home");
    expect(destinationAfterLogin("graduate", "/auth/confirm")).toBe("/home");
  });

  it("isStaffPath", () => {
    expect(isStaffPath("/staff")).toBe(true);
    expect(isStaffPath("/staff/x?y=1")).toBe(true);
    expect(isStaffPath("/staffing")).toBe(false);
  });
});

describe("본인 확인 3회 실패 → 10분 잠금 (화면 안내용)", () => {
  const now = 1_700_000_000_000;

  it("두 번까지는 남은 횟수를 알려 주고, 세 번째에 10분 잠근다", () => {
    let s = EMPTY_LOCK;
    expect(attemptsLeft(s)).toBe(3);
    s = registerFailure(s, now);
    expect(attemptsLeft(s)).toBe(2);
    s = registerFailure(s, now + 1000);
    expect(attemptsLeft(s)).toBe(1);
    expect(isLocked(s, now + 1000)).toBe(false);
    s = registerFailure(s, now + 2000);
    expect(isLocked(s, now + 2000)).toBe(true);
    expect(lockRemainingMs(s, now + 2000)).toBe(IDENTITY_LOCK_MS);
  });

  it("잠금 중 실패는 잠금을 늘리지 않고, 10분 뒤 풀리면 처음부터 센다", () => {
    const locked = { failures: 0, lockedUntil: now + IDENTITY_LOCK_MS };
    expect(registerFailure(locked, now + 1)).toEqual(locked);
    const later = now + IDENTITY_LOCK_MS;
    expect(isLocked(locked, later)).toBe(false);
    expect(normalizeLock(locked, later)).toEqual(EMPTY_LOCK);
    expect(registerFailure(locked, later)).toEqual({
      failures: 1,
      lockedUntil: null,
    });
  });

  it("저장된 값이 망가졌으면 빈 상태", () => {
    expect(parseLockState(null)).toEqual(EMPTY_LOCK);
    expect(parseLockState("{oops")).toEqual(EMPTY_LOCK);
    expect(parseLockState('{"failures":-1,"lockedUntil":"x"}')).toEqual(
      EMPTY_LOCK,
    );
    expect(parseLockState('{"failures":2,"lockedUntil":null}')).toEqual({
      failures: 2,
      lockedUntil: null,
    });
  });
});

describe("가입·로그인 입력 검사", () => {
  it("비밀번호는 10자 이상 (설계서 보안 기능). 로그인은 형식만 본다 (lib/security loginInputSchema)", () => {
    const short = newPasswordSchema.safeParse({
      password: "123456789",
      passwordConfirm: "123456789",
    });
    expect(short.success).toBe(false);
    if (!short.success)
      expect(fieldErrorsOf(short.error).password).toBe(
        "graduate.onboarding.validation.passwordTooShort",
      );
    expect(
      loginSchema.safeParse({
        email: " A@Example.com ",
        password: "1234567890",
      }),
    ).toMatchObject({
      success: true,
      data: { email: "a@example.com" },
    });
    expect(
      loginSchema.safeParse({ email: "a@example.com", password: "123456789" })
        .success,
    ).toBe(true);
  });

  it("가입: 비밀번호 확인이 다르면 그 칸에 오류", () => {
    const r = newAccountSchema.safeParse({
      studentNo: "20190001",
      name: "가나다",
      birth: "010304",
      email: "a@example.com",
      password: "abcdefghij",
      passwordConfirm: "abcdefghik",
    });
    expect(r.success).toBe(false);
    if (!r.success)
      expect(fieldErrorsOf(r.error).passwordConfirm).toBe(
        "graduate.onboarding.validation.passwordMismatch",
      );
  });

  it("생년월일 6자리: 없는 날짜는 거절, 하이픈은 지운다", () => {
    expect(isValidBirth6("010304")).toBe(true);
    expect(isValidBirth6("000229")).toBe(true); // 2000-02-29
    expect(isValidBirth6("010229")).toBe(false); // 1901, 2001 모두 평년
    expect(isValidBirth6("011301")).toBe(false);
    expect(isValidBirth6("01030")).toBe(false);
    const r = identitySchema.safeParse({
      studentNo: " 2019a001 ",
      name: " 가나 ",
      birth: "01-03-04",
    });
    expect(r).toMatchObject({
      success: true,
      // 학번 영문은 대문자로 맞춘다 (lib/security/validation.ts studentNoSchema)
      data: { studentNo: "2019A001", name: "가나", birth: "010304" },
    });
  });

  it("학번은 영문·숫자 4~20자", () => {
    expect(
      identitySchema.safeParse({ studentNo: "12", name: "가", birth: "010304" })
        .success,
    ).toBe(false);
    expect(
      identitySchema.safeParse({
        studentNo: "2019-001",
        name: "가",
        birth: "010304",
      }).success,
    ).toBe(false);
  });

  it("인증 코드: 숫자 6~10자리, 띄어쓰기는 지운다", () => {
    expect(otpSchema.safeParse("123 456")).toMatchObject({
      success: true,
      data: "123456",
    });
    expect(otpSchema.safeParse("12345").success).toBe(false);
    expect(otpSchema.safeParse("12345a").success).toBe(false);
  });
});

describe("lib/security 검사 코드 → 가입·로그인 화면 문구 키", () => {
  it.each([
    ["email", "invalid_email", "graduate.onboarding.validation.emailInvalid"],
    ["password", "required", "graduate.onboarding.validation.passwordRequired"],
    [
      "password",
      "password_too_long",
      "graduate.onboarding.validation.passwordTooLong",
    ],
    [
      "studentNo",
      "invalid_student_no",
      "graduate.onboarding.validation.studentNoInvalid",
    ],
    ["name", "html_not_allowed", "graduate.onboarding.validation.nameInvalid"],
    ["birth", "invalid_birth", "graduate.onboarding.validation.birthInvalid"],
    ["_", "x", "graduate.onboarding.errors.invalidInput"],
  ])("%s/%s → %s", (field, code, key) => {
    expect(fieldErrorKey(field, code)).toBe(key);
  });
});
