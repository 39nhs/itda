import { ArrowLeft, ExternalLink, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Badge } from "@/components/ui/badge";
import { requireRole } from "@/lib/auth";
import type { GroupDetail } from "@/lib/community";
import { JOB_CATEGORY } from "@/lib/codes";
import { CommunityDataError, getGroupDetail } from "@/lib/data/community";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/security/validation";
import {
  CheckInForm,
  DormantVote,
  JoinForm,
  LeaveButton,
  PendingActions,
  ProfileForm,
} from "./group-client";

const title = t("graduate.community.pages.groupDetail");

export const metadata: Metadata = { title };

const linkClass =
  "inline-flex min-h-11 w-fit items-center gap-1 rounded-md text-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * 스터디 그룹 상세 (확장 X7). 멤버 목록·출석·진행 상황·메신저 주소는 멤버에게만, 가입 신청은 개설자에게만 (RPC가 정함).
 */
export default function GroupDetailPage({ params }: PageProps<"/groups/[id]">) {
  return (
    <div className="flex flex-col gap-6">
      <Suspense
        fallback={
          <>
            <SupportPageHeader title={title} />
            <SupportSkeleton rows={4} />
          </>
        }
      >
        <GroupContent params={params} />
      </Suspense>
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/groups" className={linkClass}>
      <ArrowLeft aria-hidden className="size-4" />
      {t("graduate.community.groups.detail.back")}
    </Link>
  );
}

async function GroupContent({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  await requireRole(["graduate"], `/groups/${id}`);
  let group: GroupDetail;
  try {
    if (!isUuid(id)) throw new CommunityDataError("not_found", "params");
    group = await getGroupDetail(id);
  } catch (e) {
    const notFound = e instanceof CommunityDataError && e.code === "not_found";
    return (
      <>
        <SupportPageHeader title={title} />
        {notFound ? (
          <p className="rounded-xl border border-dashed p-4 text-sm">
            {t("graduate.community.errors.not_found")}
          </p>
        ) : (
          <SupportLoadError messageKey="graduate.community.common.loadError" />
        )}
        <BackLink />
      </>
    );
  }

  const member = group.my_status === "active";
  const full = group.member_count >= group.capacity;
  const job = group.job_tag ? JOB_CATEGORY.label(group.job_tag) : undefined;
  const thisWeek = group.weeks?.find((w) => w.week_start === group.week_start);
  const myProgress = thisWeek?.entries.find((e) => e.is_me)?.progress ?? null;
  const attended = group.attended_this_week;

  return (
    <>
      <BackLink />
      <header className="flex flex-col gap-2">
        <p className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">
            {t(`graduate.community.kind.${group.kind}`)}
          </Badge>
          <span className="text-sm text-muted-foreground">
            {group.visibility === "public"
              ? t("graduate.community.groups.card.public")
              : t("graduate.community.groups.card.private")}
          </span>
        </p>
        <h1 id="page-title" className="text-2xl font-bold tracking-tight">
          {group.name}
        </h1>
        {group.description ? (
          <p className="leading-relaxed text-muted-foreground">
            {group.description}
          </p>
        ) : null}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="inline-flex items-center gap-1">
            <Users aria-hidden className="size-4 text-primary" />
            {t("graduate.community.groups.card.members", {
              count: group.member_count,
              capacity: group.capacity,
            })}
          </span>
          {job ? <span className="text-muted-foreground">{job}</span> : null}
          {group.region ? (
            <span className="text-muted-foreground">
              {t(
                `graduate.community.region.${group.region as "daegu_gyeongbuk" | "capital" | "other" | "online"}`,
              )}
            </span>
          ) : null}
        </p>
      </header>

      {group.status === "disbanded" ? (
        <p className="rounded-xl bg-muted p-4 text-sm">
          {t("graduate.community.groups.detail.disbanded")}
        </p>
      ) : null}

      {member && group.status === "dormant" ? (
        <DormantVote
          groupId={group.id}
          votes={group.disband_votes ?? 0}
          members={group.member_count}
          myVote={group.my_vote}
        />
      ) : null}

      {!member && group.my_status === "pending" ? (
        <p role="status" className="rounded-xl bg-muted p-4 text-sm">
          {t("graduate.community.groups.detail.pendingNotice")}
        </p>
      ) : null}

      {!member &&
      group.my_status !== "pending" &&
      group.status === "active" &&
      !full ? (
        <SupportSection
          id="group-join"
          title={
            group.visibility === "public"
              ? t("graduate.community.groups.join.public")
              : t("graduate.community.groups.join.private")
          }
          description={t("graduate.community.groups.detail.notMember")}
        >
          <JoinForm groupId={group.id} visibility={group.visibility} />
        </SupportSection>
      ) : null}

      {member && group.status !== "disbanded" ? (
        <SupportSection
          id="group-checkin"
          title={t("graduate.community.groups.checkin.title")}
          description={t("graduate.community.groups.checkin.body")}
        >
          <CheckInForm
            groupId={group.id}
            attended={attended}
            initialProgress={myProgress}
          />
        </SupportSection>
      ) : null}

      {member ? (
        <SupportSection
          id="group-messenger"
          title={t("graduate.community.groups.detail.messenger")}
        >
          {group.messenger_url ? (
            <a
              href={group.messenger_url}
              target="_blank"
              rel="noopener noreferrer"
              className={linkClass}
            >
              {t("graduate.community.groups.detail.messengerOpen")}
              <ExternalLink aria-hidden className="size-4" />
            </a>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("graduate.community.groups.detail.messengerNone")}
            </p>
          )}
        </SupportSection>
      ) : null}

      {member && group.members ? (
        <SupportSection
          id="group-members"
          title={t("graduate.community.groups.detail.members")}
        >
          <ul className="flex flex-col gap-2">
            {group.members.map((m, i) => (
              <li
                key={`${m.display_name}-${i}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{m.display_name}</span>
                  {m.is_owner ? (
                    <Badge variant="outline">
                      {t("graduate.community.groups.detail.owner")}
                    </Badge>
                  ) : null}
                  {m.is_me ? (
                    <Badge variant="secondary">
                      {t("graduate.community.groups.detail.me")}
                    </Badge>
                  ) : null}
                  {m.dept ? (
                    <span className="text-sm text-muted-foreground">
                      {m.dept}
                    </span>
                  ) : null}
                  {m.grad_year ? (
                    <span className="text-sm text-muted-foreground">
                      {t("graduate.community.groups.detail.gradYear", {
                        year: m.grad_year,
                      })}
                    </span>
                  ) : null}
                </span>
                <span
                  className={
                    m.attended_this_week
                      ? "text-sm font-medium text-primary"
                      : "text-sm text-muted-foreground"
                  }
                >
                  {m.attended_this_week
                    ? t("graduate.community.groups.detail.attended")
                    : t("graduate.community.groups.detail.notAttended")}
                </span>
              </li>
            ))}
          </ul>
        </SupportSection>
      ) : null}

      {member && group.weeks ? (
        <SupportSection
          id="group-weeks"
          title={t("graduate.community.groups.weeks.title")}
        >
          {group.weeks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("graduate.community.groups.weeks.empty")}
            </p>
          ) : (
            <ol className="flex flex-col gap-4">
              {group.weeks.map((w) => (
                <li key={w.week_start} className="flex flex-col gap-1.5">
                  <h3 className="text-sm font-semibold">
                    <time dateTime={w.week_start}>
                      {t("graduate.community.groups.weeks.week", {
                        date: formatKstDate(`${w.week_start}T00:00:00+09:00`),
                      })}
                    </time>
                  </h3>
                  <ul className="flex flex-col gap-1">
                    {w.entries.map((e, i) => (
                      <li key={`${w.week_start}-${i}`} className="text-sm">
                        <span className="font-medium">{e.display_name}</span>
                        {" · "}
                        {e.progress ??
                          t("graduate.community.groups.weeks.attendedOnly")}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </SupportSection>
      ) : null}

      {group.can_manage && group.pending && group.pending.length > 0 ? (
        <SupportSection
          id="group-pending"
          title={t("graduate.community.groups.pending.title")}
        >
          <ul className="flex flex-col gap-2">
            {group.pending.map((p) => (
              <li
                key={p.graduate_id}
                className="flex flex-col gap-2 rounded-lg border p-3"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{p.display_name}</span>
                  {p.dept ? (
                    <span className="text-sm text-muted-foreground">
                      {p.dept}
                    </span>
                  ) : null}
                  {p.grad_year ? (
                    <span className="text-sm text-muted-foreground">
                      {t("graduate.community.groups.detail.gradYear", {
                        year: p.grad_year,
                      })}
                    </span>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    {t("graduate.community.groups.pending.requestedAt", {
                      date: formatKstDate(p.requested_at),
                    })}
                  </span>
                </span>
                <PendingActions groupId={group.id} graduateId={p.graduate_id} />
              </li>
            ))}
          </ul>
        </SupportSection>
      ) : null}

      {group.my_profile && group.status !== "disbanded" ? (
        <ProfileForm
          groupId={group.id}
          initial={{
            nickname: group.my_profile.nickname ?? "",
            showDept: group.my_profile.show_dept,
            showGradYear: group.my_profile.show_grad_year,
          }}
        />
      ) : null}

      {group.my_status === "active" || group.my_status === "pending" ? (
        <LeaveButton
          groupId={group.id}
          pending={group.my_status === "pending"}
        />
      ) : null}
    </>
  );
}
