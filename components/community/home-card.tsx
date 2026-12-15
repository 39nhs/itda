/**
 * 홈에 더하는 동기부여 카드 (확장 X7). 서버 컴포넌트. 홈에는 이 컴포넌트 한 줄만 더한다.
 * - 연속 체크인: 거르지 않은 달 수를 작게. 0이면 아무것도 보이지 않는다 (끊겼다는 표시 없음)
 * - 다음 주 첫 접속: 지난주 할 일 완료 체크
 * - 최근 14일 안에 받은 상담사 응원 메시지 (14일은 임의 값)
 * - 내 진행·스터디 그룹 바로가기
 * 읽지 못하면 아무것도 그리지 않는다 (홈은 그대로).
 */
import { Footprints, HeartHandshake } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { GoalCheck } from "@/components/community/goals";
import { checkinStreakMonths, recentCheer } from "@/lib/community";
import { getMyProgress } from "@/lib/data/community";
import { getMenuFeatures } from "@/lib/features/open";
import { t } from "@/lib/i18n";

const linkClass =
  "inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

export function CommunityHomeCard() {
  return (
    <Suspense fallback={null}>
      <CommunityHomeCardContent />
    </Suspense>
  );
}

async function CommunityHomeCardContent() {
  const [progress, features] = await Promise.all([
    getMyProgress(0).catch(() => null),
    getMenuFeatures(),
  ]);
  if (!progress) return null;
  const now = new Date();
  const streak = checkinStreakMonths(progress.checkin_months, now);
  const cheer = recentCheer(progress.cheers, now);

  return (
    <section
      aria-labelledby="home-community"
      className="flex flex-col gap-3 rounded-xl border p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="home-community"
          className="flex items-center gap-2 text-lg font-bold tracking-tight"
        >
          <Footprints aria-hidden className="size-5 text-primary" />
          {t("graduate.community.home.title")}
        </h2>
        {streak > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t("graduate.community.streak.months", { count: streak })}
          </p>
        ) : null}
      </div>

      {cheer ? (
        <div className="flex flex-col gap-1 rounded-lg bg-primary/5 p-3">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <HeartHandshake aria-hidden className="size-4 text-primary" />
            {t("graduate.community.home.cheerTitle")}
          </p>
          <p className="text-sm leading-relaxed">{cheer.body}</p>
        </div>
      ) : null}

      {progress.pending_check ? (
        <GoalCheck week={progress.pending_check} />
      ) : null}

      <div className="flex flex-wrap gap-x-4">
        <Link href="/me/progress" className={linkClass}>
          {t("graduate.community.home.progressLink")}
        </Link>
        {features.includes("study_groups") ? (
          <Link href="/groups" className={linkClass}>
            {t("graduate.community.home.groupsLink")}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
