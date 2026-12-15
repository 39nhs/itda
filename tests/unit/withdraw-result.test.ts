import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n";
import { withdrawErrorKey } from "@/lib/security/withdraw-result";
import { fileKeepMonths } from "@/lib/support/rules";

describe("탈퇴 실패 문구", () => {
  it.each(["rate_limited", "not_authenticated", "forbidden", "unknown"])(
    "%s: 실제로 있는 문구를 고른다",
    (code) => {
      const key = withdrawErrorKey({ ok: false, code });
      expect(t(key)).not.toBe(key);
    },
  );
});

describe("올린 파일 보관 개월 수", () => {
  it("정책 범위(3~6개월) 밖이면 가까운 끝값을 보여 준다", () => {
    expect([0, 3, 5, 6, 24].map(fileKeepMonths)).toEqual([3, 3, 5, 6, 6]);
  });
});
