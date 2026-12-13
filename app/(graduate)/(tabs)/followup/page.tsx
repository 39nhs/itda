import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { MentorRegisterLink } from "@/components/mentoring/mentor-register-link";
import { FollowupToggle } from "@/components/surveys/followup-toggle";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth";
import { getMyFollowups } from "@/lib/data/surveys";
import { formatKstDate, formatKstDateTime } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/i18n";
import type { FollowupItem } from "@/lib/surveys/parse";
import { FollowupForm } from "./followup-form";

const title = t("graduate.surveys.followup.title");

export const metadata: Metadata = { title };

/**
 * 취업 후 사후관리 (설계서 "취업 후 사후관리"): 입사 1·3·6개월 2문항(+ 3개월 필요한 도움, 6개월 멘토 의향).
 * 알림(followup_due)의 링크로 들어온다. 퇴사 입력은 취업 소식 화면으로 이어 주고, 사후관리는 여기서 끌 수 있다.
 * 회사명·연봉은 묻지 않는다(취업 소식 등록 때 받은 정보만 보여 준다).
 */
export default function FollowupPage() {
  return (
    <div className="flex flex-col gap-8">
      <SupportPageHeader
        title={title}
        intro={t("graduate.surveys.followup.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={4} />}>
        <FollowupContent />
      </Suspense>
    </div>
  );
}

function stateText(item: FollowupItem): string {
  const key = `graduate.surveys.followup.state.${item.state}` as MessageKey;
  if (item.state === "upcoming")
    return t(key, { when: formatKstDateTime(item.dueAt) });
  if (item.state === "open")
    return t(key, { when: formatKstDateTime(item.closesAt) });
  return t(key);
}

async function FollowupContent() {
  await connection();
  await requireRole(["graduate"], "/followup");
  const loaded = await getMyFollowups();
  if (!loaded.ok) return <SupportLoadError messageKey={loaded.messageKey} />;
  const { enabled, employment, items } = loaded.data;
  const open = items.find((i) => i.state === "open") ?? null;

  return (
    <>
      {employment ? (
        <p className="font-medium">
          {t("graduate.surveys.followup.company", {
            company: employment.company,
            date: employment.startDate
              ? formatKstDate(employment.startDate)
              : "",
          })}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-muted-foreground">
            {t("graduate.surveys.followup.noEmployment")}
          </p>
          <Button asChild variant="outline" size="lg" className="h-11">
            <Link href="/employment">
              {t("graduate.surveys.followup.reportEmployment")}
            </Link>
          </Button>
        </div>
      )}

      {employment && open && enabled ? (
        <SupportSection
          id="followup-open"
          title={t("graduate.surveys.followup.milestone", {
            months: open.milestone,
          })}
          description={stateText(open)}
        >
          <FollowupForm followupId={open.id} extra={open.extra} />
        </SupportSection>
      ) : null}

      {employment && items.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-0.5 rounded-xl p-4 ring-1 ring-foreground/10"
            >
              <span className="font-medium">
                {t("graduate.surveys.followup.milestone", {
                  months: item.milestone,
                })}
              </span>
              <span className="text-sm text-muted-foreground">
                {stateText(item)}
              </span>
              {item.state === "answered" &&
              item.satisfaction !== null &&
              item.intent ? (
                <span className="text-sm">
                  {t("graduate.surveys.followup.answerSummary", {
                    satisfaction: item.satisfaction,
                    intent: t(
                      `graduate.surveys.followup.intent.${item.intent}` as MessageKey,
                    ),
                  })}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {employment ? (
        <p className="text-xs text-muted-foreground">
          {t("graduate.surveys.common.timezone")}
        </p>
      ) : null}
      {items.some((i) => i.mentorInterest === true) ? (
        <MentorRegisterLink />
      ) : null}

      {employment ? (
        <SupportSection
          id="followup-resign"
          title={t("graduate.surveys.followup.resignTitle")}
          description={t("graduate.surveys.followup.resignBody")}
        >
          <Button asChild variant="outline" size="lg" className="h-11">
            <Link href="/employment#employment-resign">
              {t("graduate.surveys.followup.resignLink")}
            </Link>
          </Button>
        </SupportSection>
      ) : null}

      <SupportSection
        id="followup-setting"
        title={t("graduate.surveys.setting.title")}
        description={t("graduate.surveys.setting.description")}
      >
        <FollowupToggle enabled={enabled} />
      </SupportSection>
    </>
  );
}
