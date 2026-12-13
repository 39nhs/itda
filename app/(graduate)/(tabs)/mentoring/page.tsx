import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  MentorSummary,
  MentoringNav,
  MentoringNotice,
} from "@/components/mentoring/parts";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Badge } from "@/components/ui/badge";
import { requireRole } from "@/lib/auth";
import { getMentoringStatus, getRecommendations } from "@/lib/data/mentoring";
import { t } from "@/lib/i18n";
import type { Recommendation } from "@/lib/mentoring/parse";

const title = t("graduate.mentoring.title");

export const metadata: Metadata = { title };

/**
 * 동문 멘토링: 멘토 추천 목록 (설계서 "동문 멘토링 매칭", 확장 X12).
 * 같은 직무 +3, 같은 학과 +2, 같은 지역 +1, 이번 달 남은 대화가 있는 멘토만 (RPC mentor_recommendations).
 */
export default function MentoringPage() {
  return (
    <div className="flex flex-col gap-6">
      <SupportPageHeader title={title} intro={t("graduate.mentoring.intro")} />
      <Suspense fallback={<SupportSkeleton rows={3} />}>
        <MentoringContent />
      </Suspense>
    </div>
  );
}

async function MentoringContent() {
  await connection();
  await requireRole(["graduate"], "/mentoring");
  let status;
  try {
    status = await getMentoringStatus();
  } catch {
    return <SupportLoadError messageKey="graduate.mentoring.loadError" />;
  }
  if (!status.enabled)
    return (
      <MentoringNotice>{t("graduate.mentoring.disabled")}</MentoringNotice>
    );

  let recs: Recommendation[];
  try {
    recs = await getRecommendations();
  } catch {
    return <SupportLoadError messageKey="graduate.mentoring.loadError" />;
  }

  return (
    <>
      <MentoringNav
        current="list"
        activeRequests={status.activeRequests}
        maxActive={status.limits.maxActive}
      />
      <SupportSection
        id="mentoring-list"
        title={t("graduate.mentoring.list.title")}
        description={t("graduate.mentoring.list.description")}
      >
        <p className="text-xs text-muted-foreground">
          {t("graduate.mentoring.list.noCheckin")}
        </p>
        {recs.length === 0 ? (
          <MentoringNotice>
            {t("graduate.mentoring.list.empty")}
          </MentoringNotice>
        ) : (
          <ul className="flex flex-col gap-3">
            {recs.map((m) => (
              <li key={m.mentorId}>
                <Link
                  href={`/mentoring/${m.mentorId}`}
                  className="flex flex-col gap-2 rounded-xl p-4 ring-1 ring-foreground/10 outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{m.displayName}</span>
                    {m.matches.job ? (
                      <Badge>{t("graduate.mentoring.card.match.job")}</Badge>
                    ) : null}
                    {m.matches.dept ? (
                      <Badge variant="secondary">
                        {t("graduate.mentoring.card.match.dept")}
                      </Badge>
                    ) : null}
                    {m.matches.region ? (
                      <Badge variant="secondary">
                        {t("graduate.mentoring.card.match.region")}
                      </Badge>
                    ) : null}
                    {m.hasOpenRequest ? (
                      <Badge variant="outline">
                        {t("graduate.mentoring.card.requested")}
                      </Badge>
                    ) : null}
                  </div>
                  <MentorSummary mentor={m} />
                  <span className="text-xs text-muted-foreground">
                    {t("graduate.mentoring.card.remaining", {
                      count: m.remaining,
                    })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SupportSection>
    </>
  );
}
