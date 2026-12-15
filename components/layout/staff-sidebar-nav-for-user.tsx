/**
 * 로그인한 사용자의 역할에 맞춘 상담사·관리자·교수 메뉴 (서버 컴포넌트, 확장 X5).
 * 세션(cookies)을 읽으므로 <Suspense> 안에 둔다. 역할을 읽기 전에는 fallback을 보여 준다.
 * Supabase가 설정되지 않은 미리보기에서는 메뉴를 모두 보인다(role = null).
 */
import { connection } from "next/server";
import { getCurrentUser, type Role } from "@/lib/auth";
import { getMenuFeatures } from "@/lib/features/open";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { StaffSidebarNav } from "./staff-sidebar-nav";

export async function StaffSidebarNavForUser() {
  await connection();
  if (!isSupabaseConfigured()) return <StaffSidebarNav role={null} />;
  let role: Role | null = null;
  try {
    role = (await getCurrentUser())?.role ?? null;
  } catch {
    role = null;
  }
  // 로그인 정보를 읽지 못하면 상담사 메뉴(undefined)로 둔다. 화면 접근은 각 레이아웃의 확인이 막는다.
  return (
    <StaffSidebarNav
      role={role ?? undefined}
      features={await getMenuFeatures()}
    />
  );
}
