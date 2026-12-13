import { connection } from "next/server";
import {
  CalendarClock,
  ClipboardList,
  MessageCircle,
  Sparkles,
  Timer,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import {
  PoliciesHomeLink,
  PreGraduateCard,
} from "@/components/ext-students/home-cards";
import { CommunityHomeCard } from "@/components/community/home-card";
import { NoticeBanners } from "@/components/ext-ops/notice-banners";
import { MockInterviewHomeCard } from "@/components/documents/mock-interview-home";
import { FormMessage } from "@/components/onboarding/form-parts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";
import { getHomeExtras, type HomeExtras } from "@/lib/data/ext-students";
import { getHomeData, type HomeData } from "@/lib/data/onboarding";
import { formatKstDate, formatKstShort } from "@/lib/datetime";
import { koT, type T } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { showsTrainingBadge } from "@/lib/policies";
import { showPreGraduateCard } from "@/lib/students";
import {
  isAiReason,
  isCheckinDue,
  prioritizeInterviewCounseling,
  summarizeApplications,
  upcomingOpenings,
} from "@/lib/onboarding/home";
import { PwaHint } from "./pwa-hint";
import {
  RecommendationCards,
  type RecommendationCardItem,
} from "./recommendation-cards";

export const metadata: Metadata = {
  title: koT("graduate.pages.home.title"),
};

/**
 * 졸업생 홈 (설계서 "화면 설계 > 홈", 온보딩 6·7단계).
 * 순서: 체크인 → 다가오는 신청 오픈 → 내 신청 → (면접 중이면 상담 예약) → 맞춤 추천 3개 → 홈 화면 추가 안내 1회.
 * 체크인 전이면 화면 위 띠(졸업생 앱 레이아웃)가 "체크인을 마치면 맞춤 추천이 열려요"를 보여 준다.
 */
export default async function HomePage() {
  const t = await getT();
  return (
    <Suspense fallback={<HomeSkeleton t={t} />}>
      <HomeContent />
    </Suspense>
  );
}

function HomeSkeleton({ t }: { t: T }) {
  return (
    <div
      className="flex flex-col gap-6"
      aria-busy="true"
      aria-label={t("graduate.onboarding.common.loading")}
    >
      <h1 className="sr-only">{t("graduate.pages.home.title")}</h1>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

const linkClass =
  "inline-flex min-h-11 w-fit items-center rounded-md text-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

function SectionTitle({
  id,
  icon: Icon,
  children,
}: {
  id: string;
  icon: typeof Sparkles;
  children: React.ReactNode;
}) {
  return (
    <h2
      id={id}
      className="flex items-center gap-2 text-lg font-bold tracking-tight"
    >
      <Icon aria-hidden className="size-5 text-primary" />
      {children}
    </h2>
  );
}

async function HomeContent() {
  // 요청 때 읽는다 (Supabase 설정이 없는 빌드에서도 정적 화면으로 굳지 않게)
  await connection();
  const user = await requireRole(["graduate"], "/home");
  const t = await getT();
  const [data, extras] = await Promise.all([
    getHomeData(user.id),
    getHomeExtras(user.id),
  ]);
  if (!data || !data.graduate.consent_at) redirect("/signup");
  const now = new Date();

  const hasCheckin = data.latestCheckin !== null;
  const interviewFirst = prioritizeInterviewCounseling(
    data.graduate.status,
    data.latestCheckin?.stage ?? null,
  );

  return (
    <div className="flex flex-col gap-8">
      {/* X14 공지 배너: 관리자가 기간을 정해 올린 졸업생 대상 공지 */}
      <Suspense fallback={null}>
        <NoticeBanners audience="graduate" />
      </Suspense>
      <h1 className="text-2xl leading-snug font-bold tracking-tight text-balance">
        {user.name
          ? t("graduate.onboarding.home.greeting", { name: user.name })
          : t("graduate.onboarding.home.greetingNoName")}
      </h1>

      {data.graduate.approval_status === "pending" && (
        <FormMessage tone="info">
          {t("graduate.onboarding.home.pendingApproval")}
        </FormMessage>
      )}

      {extras.preGraduate && showPreGraduateCard(extras.preGraduate) && (
        <PreGraduateCard status={extras.preGraduate} />
      )}

      {/* X6 모의면접: 면접 중이면 모의면접 버튼을 먼저 */}
      {data.graduate.status === "interviewing" && <MockInterviewHomeCard />}

      <CheckinSection data={data} now={now} />
      <CommunityHomeCard />
      <OpeningsSection data={data} now={now} />
      <ApplicationsSection data={data} now={now} />
      {interviewFirst && <InterviewCounselingCard />}
      <RecommendationsSection
        data={data}
        now={now}
        hasCheckin={hasCheckin}
        extras={extras}
      />
      <PoliciesHomeLink />
      <PwaHint />
    </div>
  );
}

async function CheckinSection({ data, now }: { data: HomeData; now: Date }) {
  const t = await getT();
  const hasCheckin = data.latestCheckin !== null;
  const next = data.graduate.next_checkin_at;
  const due = isCheckinDue(next, now);
  return (
    <section
      aria-labelledby="home-checkin"
      className="flex flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <SectionTitle id="home-checkin" icon={CalendarClock}>
        {t("graduate.onboarding.home.nextCheckin.title")}
      </SectionTitle>
      {!hasCheckin ? (
        <>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t("graduate.onboarding.home.nextCheckin.none")}
          </p>
          <Button asChild size="lg" className="h-12 text-base">
            <Link href="/checkin?from=home">
              {t("graduate.onboarding.home.checkinStart")}
            </Link>
          </Button>
        </>
      ) : due ? (
        <>
          <p className="text-sm leading-relaxed">
            {t("graduate.onboarding.home.nextCheckin.due")}
          </p>
          <Button asChild size="lg" className="h-12 text-base">
            <Link href="/checkin?from=home">
              {t("graduate.onboarding.home.nextCheckin.action")}
            </Link>
          </Button>
        </>
      ) : (
        <>
          {next && (
            <p className="text-sm leading-relaxed">
              <time dateTime={next}>
                {t("graduate.onboarding.home.nextCheckin.date", {
                  date: formatKstDate(next, t.locale),
                })}
              </time>
            </p>
          )}
          <Link href="/checkin?from=home" className={linkClass}>
            {t("graduate.onboarding.home.nextCheckin.action")}
          </Link>
        </>
      )}
    </section>
  );
}

async function OpeningsSection({ data, now }: { data: HomeData; now: Date }) {
  const t = await getT();
  const openings = upcomingOpenings(data.wishPrograms, now);
  return (
    <section aria-labelledby="home-openings" className="flex flex-col gap-3">
      <SectionTitle id="home-openings" icon={Timer}>
        {t("graduate.onboarding.home.openings.title")}
      </SectionTitle>
      {openings.length === 0 ? (
        <div className="flex flex-col gap-1 rounded-xl border border-dashed p-4">
          <p className="text-sm text-muted-foreground">
            {t("graduate.onboarding.home.openings.empty")}
          </p>
          <Link href="/programs" className={linkClass}>
            {t("graduate.onboarding.home.openings.browse")}
          </Link>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {openings.map((p) => (
            <li key={p.id}>
              <Link
                href={`/programs/${p.id}`}
                className="flex min-h-14 flex-col justify-center gap-0.5 rounded-xl border bg-card px-4 py-3 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="font-semibold">{p.title}</span>
                <span className="text-sm text-primary">
                  <time dateTime={p.apply_opens_at}>
                    {t("graduate.onboarding.home.openings.opensAt", {
                      time: formatKstShort(p.apply_opens_at, t.locale),
                    })}
                  </time>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

async function ApplicationsSection({
  data,
  now,
}: {
  data: HomeData;
  now: Date;
}) {
  const t = await getT();
  const s = summarizeApplications(data.applications, now);
  const counts = [
    {
      key: "confirmed",
      label: t("graduate.onboarding.home.applications.confirmed"),
      n: s.confirmed,
    },
    {
      key: "waitlisted",
      label: t("graduate.onboarding.home.applications.waitlisted"),
      n: s.waitlisted,
    },
    {
      key: "submitted",
      label: t("graduate.onboarding.home.applications.submitted"),
      n: s.submitted,
    },
  ].filter((c) => c.n > 0);
  return (
    <section
      aria-labelledby="home-applications"
      className="flex flex-col gap-3"
    >
      <SectionTitle id="home-applications" icon={ClipboardList}>
        {t("graduate.onboarding.home.applications.title")}
      </SectionTitle>
      {s.active === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          {t("graduate.onboarding.home.applications.empty")}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {s.needsConfirm.map((a) => (
            <Link
              key={a.id}
              href="/applications"
              className="flex flex-col gap-0.5 rounded-xl border border-primary/40 bg-primary/5 px-4 py-3 outline-none hover:bg-primary/10 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="font-semibold">{a.program_title}</span>
              <span className="text-sm">
                {t("graduate.onboarding.home.applications.selected")}
              </span>
              {a.confirm_due_at && (
                <span className="text-sm font-medium text-primary">
                  <time dateTime={a.confirm_due_at}>
                    {t("graduate.onboarding.home.applications.confirmDue", {
                      time: formatKstShort(a.confirm_due_at, t.locale),
                    })}
                  </time>
                </span>
              )}
            </Link>
          ))}
          {counts.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {counts.map((c) => (
                <li
                  key={c.key}
                  className="rounded-full bg-muted px-3 py-1.5 text-sm"
                >
                  {c.label}{" "}
                  <span className="font-semibold">
                    {t("graduate.onboarding.home.applications.count", {
                      count: c.n,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Link href="/applications" className={linkClass}>
        {t("graduate.onboarding.home.applications.viewAll")}
      </Link>
    </section>
  );
}

async function InterviewCounselingCard() {
  const t = await getT();
  return (
    <section
      aria-labelledby="home-interview"
      className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
    >
      <SectionTitle id="home-interview" icon={MessageCircle}>
        {t("graduate.onboarding.home.interview.title")}
      </SectionTitle>
      <p className="text-sm leading-relaxed">
        {t("graduate.onboarding.home.interview.body")}
      </p>
      <Button asChild size="lg" className="h-12 text-base">
        <Link href="/counsel?from=home">
          {t("graduate.onboarding.home.interview.button")}
        </Link>
      </Button>
    </section>
  );
}

async function RecommendationsSection({
  data,
  now,
  hasCheckin,
  extras,
}: {
  data: HomeData;
  now: Date;
  hasCheckin: boolean;
  extras: HomeExtras;
}) {
  const t = await getT();
  const items: RecommendationCardItem[] = data.recommendations.map((r) => ({
    itemType: r.item_type,
    itemId: r.item_id,
    homeRank: r.home_rank,
    title: r.title,
    subtitle: r.subtitle,
    kind: r.kind,
    reason: r.reason,
    ai: isAiReason(r),
    deadline: r.deadline,
    opensAt: r.opensAt,
    url: r.url,
    // 외부 지원사업(확장 X8): 교육 프로그램에 "훈련비 지원 가능"
    badge: showsTrainingBadge(
      { itemType: r.item_type, kind: r.kind },
      extras.badgePolicies,
      extras.region,
    )
      ? t("graduate.policies.trainingBadge")
      : null,
  }));
  return (
    <section
      aria-labelledby="home-recommendations"
      className="flex flex-col gap-3"
    >
      <SectionTitle id="home-recommendations" icon={Sparkles}>
        {t("graduate.onboarding.home.recommendations.title")}
      </SectionTitle>
      {!hasCheckin ? (
        <div className="flex flex-col gap-3 rounded-xl border border-dashed p-4">
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t("graduate.onboarding.home.recommendations.lockedBody")}
          </p>
          <Button asChild size="lg" className="h-12 text-base">
            <Link href="/checkin?from=home">
              {t("graduate.onboarding.home.checkinStart")}
            </Link>
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-5">
          <p className="font-semibold">
            {t("graduate.onboarding.home.recommendations.emptyTitle")}
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t("graduate.onboarding.home.recommendations.emptyBody")}
          </p>
          <Button asChild size="lg" className="h-14 text-lg">
            <Link href="/counsel?from=home">
              {t("graduate.onboarding.home.recommendations.bookCounsel")}
            </Link>
          </Button>
        </div>
      ) : (
        <RecommendationCards items={items} nowMs={now.getTime()} />
      )}
    </section>
  );
}
