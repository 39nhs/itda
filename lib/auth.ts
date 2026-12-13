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

/** professor: 학과 교수·조교 (확장 X5). 학과 리포트(/staff/reports)만 쓴다. partner: 기업 담당자 (확장 X11, /partner/*) */
export type Role = "graduate" | "counselor" | "admin" | "professor" | "partner";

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
    return {
      id: auth.user.id,
      email: auth.user.email ?? null,
      name: null,
      role: "graduate",
      isActive: true,
    };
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

/** 역할의 첫 화면: 졸업생 /home, 교수 /staff/reports, 상담사·관리자 /staff/dashboard */
export function homePathForRole(role: Role): string {
  if (role === "graduate") return "/home";
  if (role === "professor") return "/staff/reports";
  if (role === "partner") return "/partner/dashboard";
  return "/staff/dashboard";
}

/**
 * 역할이 맞아야 한다. 맞지 않으면 그 역할의 첫 화면으로 보낸다
 * (졸업생 → /home, 교수 → /staff/reports, 상담사·관리자 → /staff/dashboard).
 */
export async function requireRole(
  roles: Role[],
  next?: string,
): Promise<CurrentUser> {
  const user = await requireUser(next);
  if (!roles.includes(user.role)) {
    redirect(homePathForRole(user.role));
  }
  return user;
}

export const STAFF_ROLES: Role[] = ["counselor", "admin"];

/** 학과 리포트 화면(/staff/reports)을 쓰는 역할 */
export const REPORT_ROLES: Role[] = ["admin", "professor"];

/** 기업 포털(/partner/*)을 쓰는 역할 (확장 X11) */
export const PARTNER_ROLES: Role[] = ["partner"];
