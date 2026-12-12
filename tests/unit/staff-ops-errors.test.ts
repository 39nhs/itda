import { describe, expect, it } from "vitest";
import { hasMessage, t } from "@/lib/i18n";
import {
  RPC_ERROR_MESSAGES,
  rpcErrorCode,
  rpcErrorMessage,
} from "@/lib/staff-ops/errors";

describe("RPC 오류 코드 → 문구 (운영 화면)", () => {
  it("표의 모든 키에 문구가 있다", () => {
    for (const key of Object.values(RPC_ERROR_MESSAGES))
      expect(hasMessage(key), key).toBe(true);
    expect(hasMessage("staff.ops.errors.unknown")).toBe(true);
  });

  it("PostgrestError의 message에서 코드를 뽑는다", () => {
    expect(rpcErrorCode({ message: "already_published" })).toBe(
      "already_published",
    );
    expect(rpcErrorCode({ message: " forbidden " })).toBe("forbidden");
    expect(rpcErrorCode({ message: "duplicate key value violates" })).toBe(
      "unknown",
    );
    expect(rpcErrorCode(null)).toBe("unknown");
    expect(rpcErrorCode("x")).toBe("unknown");
  });

  it("코드별 문구를 돌려주고 모르는 코드는 일반 문구", () => {
    expect(rpcErrorMessage({ message: "draft_stale" })).toBe(
      t("staff.ops.errors.draft_stale"),
    );
    expect(rpcErrorMessage({ message: "something_new" })).toBe(
      t("staff.ops.errors.unknown"),
    );
    expect(rpcErrorMessage(new Error("network"))).toBe(
      t("staff.ops.errors.unknown"),
    );
  });

  it("register_too_late는 DETAIL의 일수를, over_capacity는 DETAIL을 문구에 넣는다", () => {
    expect(
      rpcErrorMessage({ message: "register_too_late", details: "7" }),
    ).toContain("7일 전");
    expect(
      rpcErrorMessage({ message: "over_capacity", details: "12 > 10" }),
    ).toContain("12 > 10");
  });

  it("open_time_conflict는 30분 간격 안내", () => {
    expect(
      rpcErrorMessage({ message: "open_time_conflict", details: "uuid" }),
    ).toContain("30분");
  });

  it("DETAIL이 있는 invalid_change·invalid_input은 더 구체적인 문구", () => {
    expect(
      rpcErrorMessage({ message: "invalid_change", details: "after_open" }),
    ).toBe(t("staff.ops.errors.invalid_change_after_open"));
    expect(rpcErrorMessage({ message: "invalid_input", details: "self" })).toBe(
      t("staff.ops.errors.invalid_input_self"),
    );
    expect(
      rpcErrorMessage({ message: "invalid_input", details: "other" }),
    ).toBe(t("staff.ops.errors.invalid_input"));
  });
});
