import { requireStaffMfa } from "@/lib/security/mfa";

/**
 * 관리자 메뉴: 들어올 때 최근 2단계 인증 시각을 확인한다 (설계서 "2단계 인증": 관리자 메뉴에 들어갈 때 다시 인증).
 * 기능 스위치 staff_mfa가 꺼져 있으면 그대로 통과. 역할 확인은 상위 레이아웃과 페이지가 한다.
 */
export default async function AdminMenuLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireStaffMfa({ recent: true, next: "/staff/programs" });
  return <>{children}</>;
}
