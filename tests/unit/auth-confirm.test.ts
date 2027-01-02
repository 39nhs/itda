import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 메일 링크(/auth/confirm)와 메일 템플릿이 서로 맞는지 */

const verifyOtp = vi.fn();
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({ auth: { verifyOtp } }),
}));

const open = async (path: string) => {
  const { GET } = await import("@/app/auth/confirm/route");
  return GET(new NextRequest(`https://itda.example.test${path}`)).then(
    () => "이동 안 함",
    (e: Error) => e.message.replace("redirect:", ""),
  );
};
const linkOf = (name: string) => {
  const html = readFileSync(
    join(__dirname, "../../supabase/templates", `${name}.html`),
    "utf8",
  );
  const href = /href="([^"]+)"/.exec(html)![1];
  expect(href).toMatch(/^\{\{ \.SiteURL \}\}\//);
  return href
    .replace("{{ .SiteURL }}", "")
    .replace("{{ .TokenHash }}", "hash-1");
};

beforeEach(() => verifyOtp.mockReset().mockResolvedValue({ error: null }));

describe("/auth/confirm", () => {
  it("초대 메일 링크를 누르면 비밀번호 정하는 화면으로 간다", async () => {
    expect(await open(linkOf("invite"))).toBe("/login/reset");
    expect(verifyOtp).toHaveBeenCalledWith({
      type: "invite",
      token_hash: "hash-1",
    });
  });

  it("초대 링크에 next가 없어도 가입 화면으로 보내지 않는다", async () => {
    expect(await open("/auth/confirm?token_hash=h&type=invite")).toBe(
      "/login/reset",
    );
  });

  it("비밀번호 다시 정하기와 가입 확인 링크는 그대로", async () => {
    expect(await open(linkOf("recovery"))).toBe("/login/reset");
    expect(await open(linkOf("confirmation"))).toBe("/signup");
  });

  it("만료된 링크는 로그인 화면의 오류 안내로, 다른 사이트로는 보내지 않는다", async () => {
    expect(
      await open(
        "/auth/confirm?token_hash=h&type=invite&next=https://evil.example",
      ),
    ).toBe("/login/reset");
    verifyOtp.mockResolvedValue({ error: { message: "expired" } });
    expect(await open(linkOf("invite"))).toBe("/login?error=link");
  });
});
