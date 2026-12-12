import { describe, expect, it } from "vitest";
import {
  RPC_ERROR_CODES,
  authErrorMessage,
  isIdentityFailure,
  isMaskedEmail,
  messageText,
  parseRpcError,
  rpcErrorMessage,
} from "@/lib/onboarding/errors";
import { findBannedTerms, hasMessage } from "@/lib/i18n";

describe("RPC 오류 → 문구 (가입·체크인)", () => {
  it("PostgREST 오류의 message를 코드로, details를 세부로 읽는다", () => {
    expect(
      parseRpcError({
        message: "already_registered",
        details: "a***@example.com",
        code: "P0001",
      }),
    ).toEqual({
      code: "already_registered",
      detail: "a***@example.com",
    });
    expect(
      parseRpcError({
        message: "roster_not_found",
        details: "identity_mismatch",
      }),
    ).toEqual({
      code: "roster_not_found",
      detail: "identity_mismatch",
    });
    expect(parseRpcError({ message: "invalid_answer", details: "" })).toEqual({
      code: "invalid_answer",
      detail: null,
    });
  });

  it("모르는 오류는 unknown이고 원래 메시지를 쓰지 않는다", () => {
    expect(
      parseRpcError({
        message: "duplicate key value violates unique constraint",
      }),
    ).toEqual({
      code: "unknown",
      detail: null,
    });
    expect(parseRpcError(null)).toEqual({ code: "unknown", detail: null });
    expect(rpcErrorMessage({ code: "unknown", detail: null }).key).toBe(
      "graduate.onboarding.errors.generic",
    );
  });

  it("코드마다 다른 문구가 있고 모두 실제 키다", () => {
    for (const code of RPC_ERROR_CODES) {
      const m = rpcErrorMessage({ code, detail: null });
      expect(hasMessage(m.key), code).toBe(true);
      expect(findBannedTerms(messageText(m), "graduate"), code).toEqual([]);
    }
  });

  it("already_registered: 가린 이메일이 오면 문구에 넣고, 아니면 넣지 않는다", () => {
    const withEmail = rpcErrorMessage({
      code: "already_registered",
      detail: "a***@example.com",
    });
    expect(withEmail.key).toBe(
      "graduate.onboarding.errors.alreadyRegisteredWithEmail",
    );
    expect(messageText(withEmail)).toContain("a***@example.com");
    // 가리지 않은 값이 오면 그대로 보이지 않게 한다
    expect(
      rpcErrorMessage({ code: "already_registered", detail: "abc@example.com" })
        .key,
    ).toBe("graduate.onboarding.errors.alreadyRegistered");
    expect(
      rpcErrorMessage({ code: "already_registered", detail: null }).key,
    ).toBe("graduate.onboarding.errors.alreadyRegistered");
  });

  it("가린 이메일 모양 확인 (public.mask_email: 첫 글자 + *** + @도메인)", () => {
    expect(isMaskedEmail("a***@example.com")).toBe(true);
    expect(isMaskedEmail("abc@example.com")).toBe(false);
    expect(isMaskedEmail("****@example.com")).toBe(false);
    expect(isMaskedEmail(null)).toBe(false);
  });

  it("invalid_input의 email_mismatch는 따로 안내한다", () => {
    expect(
      rpcErrorMessage({ code: "invalid_input", detail: "email_mismatch" }).key,
    ).toBe("graduate.onboarding.errors.emailMismatch");
    expect(rpcErrorMessage({ code: "invalid_input", detail: null }).key).toBe(
      "graduate.onboarding.errors.invalidInput",
    );
  });

  it("roster_not_found 오류는 명단 불일치 안내, 본인 확인 실패로 센다", () => {
    const parsed = {
      code: "roster_not_found" as const,
      detail: "identity_mismatch",
    };
    expect(rpcErrorMessage(parsed).key).toBe(
      "graduate.onboarding.errors.rosterMismatch",
    );
    expect(isIdentityFailure(parsed)).toBe(true);
    expect(
      isIdentityFailure({ code: "already_registered", detail: null }),
    ).toBe(false);
    expect(isIdentityFailure({ code: "unknown", detail: null })).toBe(false);
  });
});

describe("Supabase Auth 오류 → 문구", () => {
  it("code로 판단한다", () => {
    expect(authErrorMessage({ code: "invalid_credentials" }).key).toBe(
      "graduate.onboarding.errors.invalidCredentials",
    );
    expect(authErrorMessage({ code: "email_not_confirmed" }).key).toBe(
      "graduate.onboarding.errors.emailNotConfirmed",
    );
    expect(authErrorMessage({ code: "user_already_exists" }).key).toBe(
      "graduate.onboarding.errors.userExists",
    );
    expect(authErrorMessage({ code: "otp_expired" }).key).toBe(
      "graduate.onboarding.errors.otpInvalid",
    );
    expect(authErrorMessage({ code: "over_email_send_rate_limit" }).key).toBe(
      "graduate.onboarding.errors.rateLimited",
    );
    expect(authErrorMessage({ code: "weak_password" }).key).toBe(
      "graduate.onboarding.errors.weakPassword",
    );
    expect(authErrorMessage({ code: "same_password" }).key).toBe(
      "graduate.onboarding.errors.samePassword",
    );
  });

  it("code가 없으면 상태와 메시지로 판단한다", () => {
    expect(authErrorMessage({ status: 429, message: "Too many" }).key).toBe(
      "graduate.onboarding.errors.rateLimited",
    );
    expect(
      authErrorMessage({ status: 400, message: "Invalid login credentials" })
        .key,
    ).toBe("graduate.onboarding.errors.invalidCredentials");
    expect(
      authErrorMessage({
        status: 403,
        message: "Token has expired or is invalid",
      }).key,
    ).toBe("graduate.onboarding.errors.otpInvalid");
    expect(authErrorMessage({ status: 500, message: "boom" }).key).toBe(
      "graduate.onboarding.errors.generic",
    );
    expect(authErrorMessage(null).key).toBe(
      "graduate.onboarding.errors.generic",
    );
  });
});
