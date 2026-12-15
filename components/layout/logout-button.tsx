import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { koT, type T } from "@/lib/i18n";
import { signOutHere } from "@/lib/security/sign-out";

/** 로그아웃 버튼 (졸업생 설정, 상담사·관리자·교수 사이드바, 기업 포털). 이 기기에서만 로그아웃한다. */
export function LogoutButton({
  t = koT,
  className,
  variant = "ghost",
}: {
  t?: T;
  className?: string;
  variant?: "ghost" | "outline";
}) {
  return (
    <form action={signOutHere}>
      <Button type="submit" variant={variant} className={className}>
        <LogOut aria-hidden className="size-4" />
        {t("common.logout")}
      </Button>
    </form>
  );
}
