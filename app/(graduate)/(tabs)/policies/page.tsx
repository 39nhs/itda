import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { requireRole } from "@/lib/auth";
import { DESIRED_REGION } from "@/lib/codes";
import {
  getLatestCheckinBrief,
  getPolicyReviewDays,
  listPolicies,
} from "@/lib/data/ext-students";
import { t } from "@/lib/i18n";
import {
  POLICY_REGIONS,
  defaultRegion,
  filterByRegion,
  isPolicyRegion,
  isPriorityFor,
  isReviewDue,
  orderPolicies,
  type PolicyRow,
} from "@/lib/policies";
import { PolicyCards, type PolicyCardItem } from "./policy-cards";

const title = t("graduate.policies.title");

export const metadata: Metadata = { title };

/**
 * 외부 지원 제도 (설계서 "외부 지원사업 연계", 확장 X8). 시스템은 신청을 대신하지 않고 자가진단과 공식 링크만 보여 준다.
 * - 지역 필터: ?region=코드|all. 없으면 최근 체크인 희망 지역(무관이면 전체)
 * - 최근 체크인이 "잠시 쉬는 중"이면 resting_priority 제도를 맨 위에
 */
export default function PoliciesPage({ searchParams }: PageProps<"/policies">) {
  return (
    <div className="flex flex-col gap-6">
      <SupportPageHeader title={title} intro={t("graduate.policies.intro")} />
      <Suspense fallback={<SupportSkeleton rows={3} />}>
        <PoliciesContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function PoliciesContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const user = await requireRole(["graduate"], "/policies");
  const sp = await searchParams;
  const param = Array.isArray(sp.region) ? sp.region[0] : sp.region;

  let policies: PolicyRow[];
  let reviewDays: number;
  let brief: { status: string | null; desiredRegion: string | null };
  try {
    [policies, reviewDays, brief] = await Promise.all([
      listPolicies(),
      getPolicyReviewDays(),
      getLatestCheckinBrief(user.id),
    ]);
  } catch {
    return <SupportLoadError messageKey="graduate.policies.loadError" />;
  }

  const region =
    param === "all"
      ? null
      : isPolicyRegion(param)
        ? param
        : defaultRegion(brief.desiredRegion);
  const resting = brief.status === "resting";
  const now = new Date();
  const items: PolicyCardItem[] = orderPolicies(
    filterByRegion(
      policies.filter((p) => p.active),
      region,
    ),
    { resting },
  ).map((p) => ({
    id: p.id,
    name: p.name,
    agency: p.agency,
    details: p.details,
    questions: p.questions,
    guideMode: p.guide_mode,
    regions: p.regions,
    lastCheckedAt: p.last_checked_at,
    officialUrl: p.official_url,
    priority: isPriorityFor(p, { resting }),
    stale: isReviewDue(p.last_checked_at, now, reviewDays),
  }));

  return (
    <>
      <form method="get" className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="policy-region" className="text-sm font-medium">
            {t("graduate.policies.region.label")}
          </label>
          <select
            id="policy-region"
            name="region"
            defaultValue={region ?? "all"}
            className={`${nativeSelectClass} h-11 min-w-40`}
          >
            <option value="all">{t("graduate.policies.region.all")}</option>
            {POLICY_REGIONS.map((r) => (
              <option key={r} value={r}>
                {DESIRED_REGION.label(r)}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline" className="h-11">
          {t("graduate.policies.region.apply")}
        </Button>
      </form>
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          {t("graduate.policies.empty")}
        </p>
      ) : (
        <PolicyCards items={items} />
      )}
    </>
  );
}
