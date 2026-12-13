import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { getMentoringStatus } from "@/lib/data/mentoring";
import { t } from "@/lib/i18n";

/**
 * 사후관리 6개월 멘토 의향 "예" → 멘토 등록 안내 (확장 X12).
 * 멘토링 기능이 켜져 있고 아직 멘토로 등록하지 않았을 때만 보인다. 읽지 못하면 아무것도 보이지 않는다.
 */
export function MentorRegisterLink() {
  return (
    <Suspense fallback={null}>
      <MentorRegisterLinkInner />
    </Suspense>
  );
}

async function MentorRegisterLinkInner() {
  const status = await getMentoringStatus().catch(() => null);
  if (!status?.enabled || status.mentor) return null;
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-muted/40 p-4">
      <p className="text-sm">{t("graduate.mentoring.registerLinkHint")}</p>
      <Button asChild variant="outline" size="lg" className="h-11 w-fit">
        <Link href="/mentoring/me">{t("graduate.mentoring.registerLink")}</Link>
      </Button>
    </div>
  );
}
