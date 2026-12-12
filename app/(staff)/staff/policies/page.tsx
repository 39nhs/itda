import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import { LoadError } from "@/components/staff-ops/load-error";
import {
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TableWrap,
} from "@/components/staff-ops/ui";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { DESIRED_REGION } from "@/lib/codes";
import { getPolicyReviewDays, listPolicies } from "@/lib/data/ext-students";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import {
  daysSinceChecked,
  isReviewDue,
  kstToday,
  type PolicyRow,
} from "@/lib/policies";
import { MarkCheckedButton, PolicyForm } from "./policy-client";

const title = t("staff.policies.title");

export const metadata: Metadata = { title };

/**
 * 외부 지원사업 관리 (관리자, 설계서 "외부 지원사업 연계", 확장 X8).
 * 제도 행은 시드에 넣지 않고 이 화면에서 넣는다 (docs/demo.md). 자격 요건·금액은 설명 칸에 데이터로만.
 * ?edit=<id> 이면 그 제도를 고치는 폼을 연다.
 */
export default function Page({ searchParams }: PageProps<"/staff/policies">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("staff.policies.description")}
      />
      <Suspense fallback={<OpsLoading />}>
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
  await requireRole(["admin"], "/staff/policies");
  const sp = await searchParams;
  const editParam = Array.isArray(sp.edit) ? sp.edit[0] : sp.edit;
  const now = new Date();
  const today = kstToday(now);

  let policies: PolicyRow[];
  let reviewDays: number;
  try {
    [policies, reviewDays] = await Promise.all([
      listPolicies(),
      getPolicyReviewDays(),
    ]);
  } catch (error) {
    return <LoadError error={error} />;
  }
  const editing = policies.find((p) => p.id === editParam) ?? null;

  return (
    <div className="flex flex-col gap-8">
      <OpsSection id="policies-list" title={t("staff.policies.listTitle")}>
        {policies.length === 0 ? (
          <OpsNotice>{t("staff.policies.empty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("staff.policies.col.name")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.policies.col.agency")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.policies.col.mode")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.policies.col.regions")}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t("staff.policies.col.questions")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.policies.col.lastChecked")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.policies.col.state")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.policies.col.actions")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {policies.map((p) => {
                  const due = isReviewDue(p.last_checked_at, now, reviewDays);
                  return (
                    <TableRow key={p.id}>
                      <TableHead scope="row" className="font-medium">
                        <a
                          href={p.official_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline-offset-4 hover:underline"
                        >
                          {p.name}
                        </a>
                      </TableHead>
                      <TableCell>{p.agency}</TableCell>
                      <TableCell className="text-xs">
                        {t(`staff.policies.modes.${p.guide_mode}`)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {p.regions.length === 0
                          ? t("staff.policies.nationwide")
                          : p.regions
                              .map((r) => DESIRED_REGION.label(r) ?? r)
                              .join(", ")}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {t("staff.policies.questionCount", {
                          count: p.questions.length,
                        })}
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <time dateTime={p.last_checked_at}>
                          {formatKstDate(`${p.last_checked_at}T00:00:00+09:00`)}
                        </time>
                        {due ? (
                          <Badge variant="destructive" className="ml-2">
                            {t("staff.policies.reviewDue", {
                              days: daysSinceChecked(p.last_checked_at, now),
                            })}
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Badge variant={p.active ? "default" : "outline"}>
                          {p.active
                            ? t("staff.policies.active")
                            : t("staff.policies.inactive")}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-2">
                          <MarkCheckedButton id={p.id} name={p.name} />
                          <Link
                            href={`/staff/policies?edit=${p.id}`}
                            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                          >
                            {t("staff.policies.edit")}
                          </Link>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>

      <OpsSection
        id="policies-form"
        title={
          editing
            ? t("staff.policies.editTitle", { name: editing.name })
            : t("staff.policies.createTitle")
        }
      >
        <PolicyForm policy={editing} newId={randomUUID()} today={today} />
      </OpsSection>
    </div>
  );
}
