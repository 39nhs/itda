/**
 * 비밀번호 변경 (설계서 "보안 기능 > 세션": 비밀번호를 바꾸면 다른 기기도 로그아웃).
 *
 * 설정 화면의 서버 액션에서 사용자 세션 클라이언트를 넘겨 부른다.
 *   const supabase = await createServerSupabaseClient();
 *   const r = await changePasswordAndSignOutOthers(supabase.auth, formData.get("password"));
 * 비밀번호 재설정 메일 링크로 들어온 경우(recovery 세션)도 같다.
 */
import { parseInput, passwordSchema } from "./validation";

type AuthLike = {
  updateUser: (attrs: { password: string }) => PromiseLike<{
    error: { code?: string | null; message: string } | null;
  }>;
  signOut: (opts: {
    scope: "global" | "local" | "others";
  }) => PromiseLike<{ error: { message: string } | null }>;
};

export type ChangePasswordResult =
  | { ok: true; otherSessionsSignedOut: boolean }
  | { ok: false; code: "invalid_input"; fields: Record<string, string> }
  /** Supabase 오류: same_password, weak_password, reauthentication_needed 등 */
  | { ok: false; code: "auth_error"; authCode: string | null };

export async function changePasswordAndSignOutOthers(
  auth: AuthLike,
  newPassword: unknown,
): Promise<ChangePasswordResult> {
  const parsed = parseInput(passwordSchema, newPassword);
  if (!parsed.ok)
    return { ok: false, code: "invalid_input", fields: parsed.fields };

  const { error } = await auth.updateUser({ password: parsed.data });
  if (error)
    return { ok: false, code: "auth_error", authCode: error.code ?? null };

  // 이 기기 세션은 남기고 다른 기기의 세션(리프레시 토큰)을 모두 끊는다.
  // 다른 기기의 액세스 토큰은 만료(최대 1시간, jwt_expiry) 뒤 갱신에 실패해 로그아웃된다.
  const signOut = await auth.signOut({ scope: "others" });
  return { ok: true, otherSessionsSignedOut: !signOut.error };
}
