import { describe, expect, it } from "vitest";
import { isPublicPath } from "@/lib/supabase/proxy";

describe("로그인 없이 볼 수 있는 경로", () => {
  it("랜딩·로그인·가입·도움말은 공개", () => {
    for (const p of ["/", "/login", "/signup", "/help"])
      expect(isPublicPath(p), p).toBe(true);
  });

  it("인증 콜백과 API(예약 작업은 CRON_SECRET으로 따로 확인)는 공개", () => {
    expect(isPublicPath("/auth/callback")).toBe(true);
    expect(isPublicPath("/api/cron/send-due-notifications")).toBe(true);
  });

  it("졸업생·상담사 화면은 로그인 필요", () => {
    for (const p of [
      "/home",
      "/checkin",
      "/programs/1",
      "/applications",
      "/staff/dashboard",
    ]) {
      expect(isPublicPath(p), p).toBe(false);
    }
    expect(isPublicPath("/helpdesk")).toBe(false);
  });
});
