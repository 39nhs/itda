import { describe, expect, it } from "vitest";
import { hasMessage } from "@/lib/i18n";
import {
  SUPPORT_ERROR_CODES,
  SUPPORT_ERROR_MESSAGES,
  rpcErrorCode,
  supportErrorMessageKey,
} from "@/lib/support/errors";

describe("RPC 오류 코드 → 문구", () => {
  it("표의 모든 코드에 문구가 있다", () => {
    for (const key of Object.values(SUPPORT_ERROR_MESSAGES)) {
      expect(hasMessage(key), key).toBe(true);
    }
    for (const code of SUPPORT_ERROR_CODES) {
      expect(SUPPORT_ERROR_MESSAGES[code]).toBe(
        `graduate.support.errors.${code}`,
      );
    }
  });

  it("raise exception 메시지(코드)를 꺼낸다", () => {
    expect(rpcErrorCode({ message: "slot_taken", code: "P0001" })).toBe(
      "slot_taken",
    );
    expect(rpcErrorCode({ message: " booking_closed " })).toBe(
      "booking_closed",
    );
    expect(
      rpcErrorCode({ message: "permission denied for function x" }),
    ).toBeNull();
    expect(rpcErrorCode(null)).toBeNull();
  });

  it("상담 예약 오류를 화면 문구 키로 바꾼다", () => {
    expect(supportErrorMessageKey({ message: "slot_taken" })).toBe(
      "graduate.support.errors.slot_taken",
    );
    expect(supportErrorMessageKey({ message: "booking_closed" })).toBe(
      "graduate.support.errors.booking_closed",
    );
    expect(supportErrorMessageKey({ message: "cancel_closed" })).toBe(
      "graduate.support.errors.cancel_closed",
    );
  });

  it("담당이 아닌 상담사 슬롯(forbidden + not_my_counselor)은 따로 안내한다", () => {
    expect(
      supportErrorMessageKey({
        message: "forbidden",
        details: "not_my_counselor",
      }),
    ).toBe("graduate.support.errors.not_my_counselor");
    expect(supportErrorMessageKey({ message: "forbidden" })).toBe(
      "graduate.support.errors.forbidden",
    );
  });

  it("모르는 오류는 unknown, 오류가 없으면 null", () => {
    expect(supportErrorMessageKey({ message: "fetch failed" })).toBe(
      "graduate.support.errors.unknown",
    );
    expect(supportErrorMessageKey(undefined)).toBeNull();
  });
});
