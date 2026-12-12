import "server-only";

/**
 * 로그인 사용자와 역할 확인 (서버 컴포넌트·서버 액션 공용).
 *
 * - 권한은 DB(RLS·RPC)가 최종 판단한다. 여기서는 화면을 열지 말지, 어디로 보낼지만 정한다.
 * - `cookies()`를 읽으므로 cacheComponents 규칙대로 이 함수를 쓰는 컴포넌트는 `<Suspense>` 안에 둔다.
 */
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export type Role = "graduate" | "counselor" | "admin";

export type CurrentUser = {
  id: string;
  email: string | null;
  name: string | null;
  role: Role;
  isActive: boolean;
};

/** 로그인하지 않았거나 Supabase가 설정되지 않았으면 null */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createServerSupabaseClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const { data: row } = await supabase
    .from("users")
    .select("id, email, name, role, is_active")
    .eq("id", auth.user.id)
    .maybeSingle();
  if (!row) {
    return { id: auth.user.id, email: auth.user.email ?? null, name: null, role: "graduate", isActive: true };
  }
  return {
    id: row.id as string,
    email: (row.email as string | null) ?? auth.user.email ?? null,
    name: (row.name as string | null) ?? null,
    role: row.role as Role,
    isActive: row.is_active as boolean,
  };
}

/** 로그인이 필요하다. 없으면 /login?next=... 로 보낸다. */
export async function requireUser(next?: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !user.isActive) {
    redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  }
  return user;
}

/** 역할이 맞아야 한다. 졸업생이 상담사 화면에 오면 /home, 상담사가 졸업생 화면에 오면 /staff/dashboard로 보낸다. */
export async function requireRole(roles: Role[], next?: string): Promise<CurrentUser> {
  const user = await requireUser(next);
  if (!roles.includes(user.role)) {
    redirect(user.role === "graduate" ? "/home" : "/staff/dashboard");
  }
  return user;
}

export const STAFF_ROLES: Role[] = ["counselor", "admin"];
