import "server-only";

/**
 * 서버 액션 공통: 로그인·역할 확인과 RPC 오류 → 결과 변환.
 * 권한의 최종 판단은 DB(RPC 안의 역할 확인)가 한다. 여기서는 일찍 거절하고 문구를 맞춘다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCurrentUser, type CurrentUser, type Role } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { failure, rpcErrorMessage, type ActionResult } from "./errors";

export type Guarded =
  | { ok: true; user: CurrentUser; supabase: SupabaseClient }
  | { ok: false; result: ActionResult<never> };

export async function guardAction(roles: Role[]): Promise<Guarded> {
  let user: CurrentUser | null;
  try {
    user = await getCurrentUser();
  } catch {
    return { ok: false, result: failure(t("staff.ops.errors.unknown")) };
  }
  if (!user || !user.isActive) {
    return {
      ok: false,
      result: failure(t("staff.ops.errors.not_authenticated")),
    };
  }
  if (!roles.includes(user.role)) {
    return { ok: false, result: failure(t("staff.ops.errors.forbidden")) };
  }
  return { ok: true, user, supabase: await createServerSupabaseClient() };
}

export function rpcFailure(error: unknown): ActionResult<never> {
  return failure(rpcErrorMessage(error));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 폼 값 하나 (앞뒤 공백 제거) */
export function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}

/** uuid 폼 값. 형식이 틀리면 null */
export function uuidField(form: FormData, name: string): string | null {
  const v = field(form, name);
  return UUID.test(v) ? v : null;
}

export function invalidInput(): ActionResult<never> {
  return failure(t("staff.ops.errors.invalid_input"));
}
