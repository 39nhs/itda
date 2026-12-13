import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { GroupCard } from "@/components/community/group-card";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth";
import { GROUP_KINDS, isGroupKind, type GroupSummary } from "@/lib/community";
import {
  getCommunityLimits,
  getMyGroups,
  listGroups,
  suggestGroups,
  type CommunityLimits,
} from "@/lib/data/community";
import { t } from "@/lib/i18n";
import { CreateGroupForm } from "./groups-client";

const title = t("graduate.community.pages.groups");

export const metadata: Metadata = { title };

/**
 * 스터디·동료 그룹 (설계서 "스터디·동료 그룹", 확장 X7).
 * 내 그룹 → 시스템 제안(최근 체크인 희망 직무·지역) → 함께할 그룹 찾기(?kind=유형) → 그룹 만들기.
 * 채팅은 없다. 대화는 각 그룹 메신저에서 하고, 이 화면은 모집과 출석만 맡는다.
 */
export default function GroupsPage({ searchParams }: PageProps<"/groups">) {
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
        <GroupsContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function GroupsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  await requireRole(["graduate"], "/groups");
  const sp = await searchParams;
  const kindParam = Array.isArray(sp.kind) ? sp.kind[0] : sp.kind;
  const kind = isGroupKind(kindParam) ? kindParam : null;

  let mine: GroupSummary[];
  let suggested: GroupSummary[];
  let all: GroupSummary[];
  let limits: CommunityLimits;
  try {
    [mine, suggested, all, limits] = await Promise.all([
      getMyGroups(),
      suggestGroups(),
      listGroups(kind),
      getCommunityLimits(),
    ]);
  } catch {
    return (
      <>
        <SupportPageHeader title={title} />
        <SupportLoadError messageKey="graduate.community.common.loadError" />
      </>
    );
  }
  const mineIds = new Set(mine.map((g) => g.id));
  const browse = all.filter((g) => !mineIds.has(g.id));

  return (
    <>
      <SupportPageHeader
        title={title}
        intro={t("graduate.community.groups.intro", {
          min: limits.groupMinSize,
          max: limits.groupMaxSize,
        })}
      />

      <SupportSection
        id="groups-mine"
        title={t("graduate.community.groups.mine.title")}
      >
        {mine.length === 0 ? (
          <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
            {t("graduate.community.groups.mine.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {mine.map((g) => (
              <li key={g.id}>
                <GroupCard group={g} showMine />
              </li>
            ))}
          </ul>
        )}
      </SupportSection>

      {suggested.length > 0 ? (
        <SupportSection
          id="groups-suggest"
          title={t("graduate.community.groups.suggest.title")}
          description={t("graduate.community.groups.suggest.body")}
        >
          <ul className="flex flex-col gap-3">
            {suggested.map((g) => (
              <li key={g.id}>
                <GroupCard group={g} />
              </li>
            ))}
          </ul>
        </SupportSection>
      ) : null}

      <SupportSection
        id="groups-browse"
        title={t("graduate.community.groups.browse.title")}
      >
        <form method="get" className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="group-kind" className="text-sm font-medium">
              {t("graduate.community.groups.browse.filter")}
            </label>
            <select
              id="group-kind"
              name="kind"
              defaultValue={kind ?? ""}
              className={`${nativeSelectClass} h-11 min-w-40`}
            >
              <option value="">
                {t("graduate.community.groups.browse.all")}
              </option>
              {GROUP_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`graduate.community.kind.${k}`)}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" variant="outline" className="h-11">
            {t("graduate.community.groups.browse.apply")}
          </Button>
        </form>
        {browse.length === 0 ? (
          <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
            {t("graduate.community.groups.browse.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {browse.map((g) => (
              <li key={g.id}>
                <GroupCard group={g} />
              </li>
            ))}
          </ul>
        )}
      </SupportSection>

      <SupportSection
        id="groups-create"
        title={t("graduate.community.groups.create.title")}
      >
        <CreateGroupForm
          minSize={limits.groupMinSize}
          maxSize={limits.groupMaxSize}
        />
      </SupportSection>
    </>
  );
}
