import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { KstTime } from "@/components/staff-core/ui";
import type { BriefingTimelineItem } from "@/lib/ai/briefing-input";
import { APPLICATION_STATUS, CHECKIN_STAGE, CHECKIN_STATUS } from "@/lib/codes";
import { formatKstDate, formatKstShort } from "@/lib/datetime";
import {
  loadAiExtQuota,
  loadCounselBriefingSource,
  type CounselBriefingSource,
} from "@/lib/data/ext-ai";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/security/validation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { CounselBriefingButton } from "./counsel-briefing-button";

/**
 * 상담 기록 화면 위 "상담 전 브리핑" 카드 (확장 X13, 설계서 "AI 사용 설계 > 상담 전 브리핑").
 * - 지난 상담 이후의 체크인(최근 3회)·신청 이력과 지난 상담 요약을 늘 보여 준다(= AI 실패 시 화면).
 * - "AI 브리핑 만들기"를 누르면 "지난 상담 이후 바뀐 점" 3줄을 "AI가 작성" 표시와 함께 위에 더한다.
 * - 기능 스위치 ai_counsel_briefing이 꺼져 있거나 담당 상담사가 아니면 카드를 그리지 않는다.
 */
export function CounselBriefingCard({ sessionId }: { sessionId: string }) {
  if (!isUuid(sessionId)) return null;
  return (
    <Suspense fallback={null}>
      <BriefingContent sessionId={sessionId} />
    </Suspense>
  );
}

async function loadCard(
  sessionId: string,
): Promise<{ source: CounselBriefingSource; remaining: number } | null> {
  try {
    const quota = await loadAiExtQuota("counsel_briefing");
    if (!quota?.enabled) return null;
    const supabase = await createServerSupabaseClient();
    const source = await loadCounselBriefingSource(supabase, sessionId);
    return source ? { source, remaining: quota.remaining } : null;
  } catch (e) {
    unstable_rethrow(e);
    return null;
  }
}

async function BriefingContent({ sessionId }: { sessionId: string }) {
  const card = await loadCard(sessionId);
  if (!card) return null;
  return (
    <BriefingView
      sessionId={sessionId}
      source={card.source}
      remaining={card.remaining}
    />
  );
}

function itemText(item: BriefingTimelineItem): string {
  if (item.kind === "checkin") {
    const status = CHECKIN_STATUS.label(item.status) ?? item.status;
    return item.stage
      ? t("staff.ai.briefing.checkin", {
          status,
          stage: CHECKIN_STAGE.label(item.stage) ?? item.stage,
        })
      : t("staff.ai.briefing.checkinNoStage", { status });
  }
  return t("staff.ai.briefing.application", {
    program: item.program || "-",
    status: APPLICATION_STATUS.label(item.status) ?? item.status,
  });
}

function BriefingView({
  sessionId,
  source,
  remaining,
}: {
  sessionId: string;
  source: CounselBriefingSource;
  remaining: number;
}) {
  return (
    <section
      aria-labelledby="counsel-briefing-title"
      className="flex flex-col gap-3 rounded-xl bg-muted/40 p-4 ring-1 ring-foreground/10"
    >
      <div className="flex flex-col gap-1">
        <h2 id="counsel-briefing-title" className="text-lg font-semibold">
          {t("staff.ai.briefing.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {source.since
            ? t("staff.ai.briefing.sinceLast", {
                date: formatKstDate(source.since),
              })
            : t("staff.ai.briefing.firstSession")}
        </p>
      </div>

      <CounselBriefingButton
        sessionId={sessionId}
        initialRemaining={remaining}
      />

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2 text-sm">
          <h3 className="font-medium">
            {t("staff.ai.briefing.timelineTitle")}
          </h3>
          {source.timeline.length === 0 ? (
            <p className="text-muted-foreground">
              {t("staff.ai.briefing.timelineEmpty")}
            </p>
          ) : (
            <ol className="flex flex-col gap-2 border-l pl-4">
              {source.timeline.map((item) => (
                <li key={item.key} className="flex flex-col gap-0.5">
                  <KstTime
                    value={item.at}
                    format={formatKstShort}
                    className="text-xs text-muted-foreground"
                  />
                  <span>{itemText(item)}</span>
                </li>
              ))}
            </ol>
          )}
          <Link
            href={`/staff/graduates/${source.graduateId}`}
            className="w-fit text-xs text-primary underline underline-offset-4"
          >
            {t("staff.ai.briefing.openGraduate")}
          </Link>
        </div>
        {source.lastSummary && (
          <div className="flex flex-col gap-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-medium">
                {t("staff.ai.briefing.lastSummary")}
              </h3>
              {source.lastSummary.aiGenerated && (
                <Badge variant="outline">
                  {t("staff.ai.common.aiWritten")}
                </Badge>
              )}
            </div>
            <ul className="list-disc pl-5">
              {[
                ...source.lastSummary.summary,
                ...source.lastSummary.nextActions,
              ].map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("staff.ai.briefing.notice")}
      </p>
    </section>
  );
}
