import { connection } from "next/server";
import { ArrowRight, ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasNoCheckin } from "@/lib/data/onboarding";
import { getT } from "@/lib/i18n-server";

/**
 * 졸업생 앱 화면(하단 탭 묶음)의 역할 확인. requireRole(["graduate"])과 같은 규칙이다.
 * - 상담사·관리자 → /staff/dashboard, 비활성 계정 → /login
 * - 로그인하지 않은 요청: 이 묶음에서 로그인 없이 열리는 화면은 /help 뿐이고, 나머지 경로는 proxy.ts가 먼저
 *   /login으로 보낸다. 레이아웃은 경로를 알 수 없으므로 여기서는 그대로 통과시키고, 각 화면이 자기 데이터를
 *   읽을 때 requireRole/RLS로 다시 확인한다.
 * - 체크인을 한 번도 하지 않았으면 위에 "체크인을 마치면 맞춤 추천이 열려요" 띠를 보여 준다 (설계서 온보딩:
 *   체크인 전에도 추천·신청 화면을 잠그지 않고 띠만 보여 준다).
 * cookies()를 읽으므로 레이아웃에서 <Suspense> 안에 둔다.
 */
export async function GraduateGate({
  children,
}: {
  children: React.ReactNode;
}) {
  // 요청 때 읽는다 (Supabase 설정이 없는 빌드에서도 정적 화면으로 굳지 않게)
  await connection();
  const user = await getCurrentUser();
  if (!user) return <>{children}</>;
  if (!user.isActive) redirect("/login");
  if (user.role !== "graduate") redirect("/staff/dashboard");
  const showBanner = await hasNoCheckin(user.id);
  return (
    <>
      {showBanner && <CheckinBanner />}
      {children}
    </>
  );
}

async function CheckinBanner() {
  const t = await getT();
  return (
    <Link
      href="/checkin?from=home"
      className="mb-6 flex min-h-12 items-center gap-3 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <ClipboardCheck aria-hidden className="size-5 shrink-0" />
      <span className="flex-1">{t("graduate.onboarding.checkinBanner")}</span>
      <ArrowRight aria-hidden className="size-4 shrink-0" />
    </Link>
  );
}
