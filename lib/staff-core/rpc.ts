import "server-only";

/**
 * 상담사 화면 서버 액션 공용: 로그인한 상담사 세션으로 RPC를 부르고 오류 코드를 문구로 바꾼다.
 * 권한은 DB 함수가 최종 판단한다. 여기서는 로그인·역할만 먼저 확인한다.
 */
import { getCurrentUser, STAFF_ROLES, type CurrentUser } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { ActionState } from "./action-state";
import { errorMessageKey, rpcErrorCode, type StaffError } from "./errors";

export type RpcResult<T> =
  { ok: true; data: T } | { ok: false; error: StaffError };

/** 서버 액션 시작: 상담사·관리자 로그인 확인 */
export async function requireStaffForAction(): Promise<
  { ok: true; user: CurrentUser } | { ok: false; error: StaffError }
> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: { code: "not_configured", detail: null } };
  }
  const user = await getCurrentUser();
  if (!user || !user.isActive) {
    return { ok: false, error: { code: "not_authenticated", detail: null } };
  }
  if (!STAFF_ROLES.includes(user.role)) {
    return { ok: false, error: { code: "forbidden", detail: null } };
  }
  return { ok: true, user };
}

export async function callRpc<T>(
  fn: string,
  args: Record<string, unknown> = {},
): Promise<RpcResult<T>> {
  const auth = await requireStaffForAction();
  if (!auth.ok) return auth;
  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc(fn, args);
    if (error) return { ok: false, error: rpcErrorCode(error) };
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, error: { code: "unknown", detail: null } };
  }
}

export function errorState(error: StaffError): ActionState<never> {
  return { status: "error", message: t(errorMessageKey(error)) };
}

/** FormData 값 하나 (문자열이 아니면 빈 문자열) */
export function formString(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}

export { isUuid } from "@/lib/security/validation";
