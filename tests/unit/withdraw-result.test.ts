import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n";
import { withdrawErrorKey } from "@/lib/security/withdraw-result";

describe("탈퇴 실패 문구", () => {
  it("개인 정보를 지운 뒤에 멈췄으면 한 번 더 누르라고 알린다", () => {
    for (const step of ["files", "auth_user"] as const)
      expect(withdrawErrorKey({ ok: false, code: "x", step })).toBe(
        "graduate.support.settings.withdraw.errors.partial",
      );
  });

  it.each(["rate_limited", "not_authenticated", "forbidden", "unknown"])(
    "%s: 실제로 있는 문구를 고른다",
    (code) => {
      const key = withdrawErrorKey({ ok: false, code, step: "rpc" });
      expect(t(key)).not.toBe(key);
    },
  );
});
