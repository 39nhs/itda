import { describe, expect, it, vi } from "vitest";
import { changePasswordAndSignOutOthers } from "./password";

function fakeAuth(
  updateError: { code?: string; message: string } | null = null,
) {
  const calls: string[] = [];
  return {
    calls,
    auth: {
      updateUser: vi.fn(async () => {
        calls.push("updateUser");
        return { error: updateError };
      }),
      signOut: vi.fn(async (opts: { scope: string }) => {
        calls.push(`signOut:${opts.scope}`);
        return { error: null };
      }),
    },
  };
}

describe("비밀번호를 바꾸면 다른 기기도 로그아웃", () => {
  it("비밀번호를 바꾼 뒤 signOut({scope: 'others'})를 부른다 (이 기기는 남김)", async () => {
    const { auth, calls } = fakeAuth();
    expect(
      await changePasswordAndSignOutOthers(auth, "new-password-123"),
    ).toEqual({
      ok: true,
      otherSessionsSignedOut: true,
    });
    expect(calls).toEqual(["updateUser", "signOut:others"]);
    expect(auth.updateUser).toHaveBeenCalledWith({
      password: "new-password-123",
    });
  });

  it("10자 미만이면 Supabase에 보내지 않는다", async () => {
    const { auth, calls } = fakeAuth();
    expect(await changePasswordAndSignOutOthers(auth, "short")).toEqual({
      ok: false,
      code: "invalid_input",
      fields: { _: "password_too_short" },
    });
    expect(calls).toEqual([]);
  });

  it("바꾸기에 실패하면 다른 기기를 로그아웃하지 않는다", async () => {
    const { auth, calls } = fakeAuth({
      code: "same_password",
      message: "same",
    });
    expect(
      await changePasswordAndSignOutOthers(auth, "same-password-1"),
    ).toEqual({
      ok: false,
      code: "auth_error",
      authCode: "same_password",
    });
    expect(calls).toEqual(["updateUser"]);
  });
});
