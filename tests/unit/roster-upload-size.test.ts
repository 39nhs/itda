import { expect, it } from "vitest";
import { t } from "@/lib/i18n";
import { ROSTER_MAX_BYTES, ROSTER_MAX_ROWS } from "@/lib/staff-ops/roster";
import nextConfig from "@/next.config";

const MB = 1024 * 1024;

it("서버가 명단 파일 최대 크기에 폼 여유(20KB)를 더한 요청을 받는다", () => {
  const limit = String(
    nextConfig.experimental?.serverActions?.bodySizeLimit ?? "1mb",
  );
  const bytes = parseFloat(limit) * MB;
  expect(limit).toMatch(/^[\d.]+mb$/);
  expect(bytes).toBeGreaterThanOrEqual(ROSTER_MAX_BYTES + 20 * 1024);
  expect(bytes).toBeLessThanOrEqual(4.5 * MB);
});

it("안내 문구의 크기가 실제 한도와 같고, 최대 행 수만큼 넣어도 들어간다", () => {
  expect(t("staff.ops.system.roster.parseErrors.too_large")).toContain(
    `${ROSTER_MAX_BYTES / MB}MB`,
  );
  const row =
    "T20230001,가상이름,2001-01-01,가상소프트웨어융합공학과,bachelor,2025-02-20,virtual.graduate.0001@example.test\n";
  expect(new Blob([row]).size * ROSTER_MAX_ROWS).toBeLessThan(ROSTER_MAX_BYTES);
});
