import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LoadError } from "@/components/staff-ops/load-error";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TableWrap,
  TabLinks,
} from "@/components/staff-ops/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import { PROGRAM_TYPE } from "@/lib/codes";
import { getStaffFollowups, getSurveyReports } from "@/lib/data/surveys";
import { t, type MessageKey } from "@/lib/i18n";
import { formatCount, resolveStatsRange } from "@/lib/staff-ops/stats";
import {
  formatScore,
  type StaffFollowupRow,
  type SurveyReportRow,
} from "@/lib/surveys/parse";

const title = t("staff.surveys.title");

export const metadata: Metadata = { title };

const UNDER5 = t("staff.surveys.under5");
const TABS = ["reports", "followups"] as const;
type Tab = (typeof TABS)[number];

type SearchParams = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/**
 * 프로그램 평가·사후관리 (X4, 상담사·관리자).
 * - 회차 리포트: 기간 안에 끝난 회차의 신청·수료·설문 응답·만족도(5명 미만 숨김), 3개월 성과 확정 여부 → 회차 리포트
 * - 사후관리 응답: 담당 졸업생(관리자는 전체)의 입사 1·3·6개월 응답, 확인 필요(위험 신호) 먼저
 */
export default function Page({ searchParams }: PageProps<"/staff/surveys">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("staff.surveys.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <SurveysContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function SurveysContent({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireRole(STAFF_ROLES, "/staff/surveys");
  const sp = await searchParams;
  const tabParam = one(sp.tab) ?? "";
  const tab: Tab = (TABS as readonly string[]).includes(tabParam)
    ? (tabParam as Tab)
    : "reports";

  return (
    <>
      <TabLinks
        label={t("staff.surveys.tabs.label")}
        current={tab}
        items={TABS.map((value) => ({
          value,
          href:
            value === "reports"
              ? "/staff/surveys"
              : `/staff/surveys?tab=${value}`,
          label: t(`staff.surveys.tabs.${value}`),
        }))}
      />
      {tab === "reports" ? <ReportsTab sp={sp} /> : <FollowupsTab sp={sp} />}
    </>
  );
}

// ─────────────── 회차 리포트 목록 ───────────────

async function ReportsTab({ sp }: { sp: SearchParams }) {
  const range = resolveStatsRange(one(sp.from), one(sp.to));
  let rows: SurveyReportRow[] | null = null;
  let error: unknown = null;
  try {
    rows = await getSurveyReports(range.fromIso, range.toIso);
  } catch (e) {
    error = e;
  }

  return (
    <OpsSection id="survey-reports" title={t("staff.surveys.list.title")}>
      <form
        method="get"
        className="flex flex-wrap items-end gap-3"
        aria-label={t("staff.surveys.range")}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sv-from">{t("staff.surveys.from")}</Label>
          <Input
            id="sv-from"
            name="from"
            type="date"
            defaultValue={range.fromDate}
            className="w-40"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sv-to">{t("staff.surveys.to")}</Label>
          <Input
            id="sv-to"
            name="to"
            type="date"
            defaultValue={range.toDate}
            className="w-40"
          />
        </div>
        <Button type="submit" variant="outline">
          {t("staff.surveys.apply")}
        </Button>
      </form>
      {error || !rows ? (
        <LoadError error={error} />
      ) : rows.length === 0 ? (
        <OpsNotice>{t("staff.surveys.list.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.surveys.list.col.title")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.surveys.list.col.endsAt")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.surveys.list.col.applied")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.surveys.list.col.completed")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.surveys.list.col.respondents")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.surveys.list.col.score")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.surveys.list.col.connect")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.programId}>
                  <TableHead
                    scope="row"
                    className="font-normal whitespace-normal"
                  >
                    <Link
                      href={`/staff/surveys/${r.programId}`}
                      className="font-medium text-primary underline-offset-4 hover:underline"
                    >
                      {r.title}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {PROGRAM_TYPE.label(r.type) ?? r.type}
                    </span>
                  </TableHead>
                  <TableCell className="text-xs">
                    <KstTime value={r.endsAt} short />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.applied}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(r.completed, UNDER5)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(r.respondents, UNDER5)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatScore(r.avgScore) ??
                      (r.satisfactionHidden
                        ? t("staff.surveys.list.hidden")
                        : t("staff.surveys.dash"))}
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.connectComplete
                      ? t("staff.surveys.list.ready")
                      : t("staff.surveys.list.pending")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </OpsSection>
  );
}

// ─────────────── 사후관리 응답 ───────────────

function extraText(r: StaffFollowupRow): string {
  if (r.helpNeeded)
    return t(`staff.surveys.followups.help.${r.helpNeeded}` as MessageKey);
  if (r.mentorInterest === true) return t("staff.surveys.followups.mentorYes");
  if (r.mentorInterest === false) return t("staff.surveys.followups.mentorNo");
  return t("staff.surveys.dash");
}

async function FollowupsTab({ sp }: { sp: SearchParams }) {
  const onlyRisk = one(sp.risk) === "1";
  let rows: StaffFollowupRow[] | null = null;
  let error: unknown = null;
  try {
    rows = await getStaffFollowups(onlyRisk);
  } catch (e) {
    error = e;
  }

  return (
    <OpsSection
      id="followups"
      title={t("staff.surveys.followups.title")}
      description={t("staff.surveys.followups.description")}
      actions={
        <TabLinks
          label={t("staff.surveys.followups.title")}
          size="sm"
          current={onlyRisk ? "risk" : "all"}
          items={[
            {
              value: "all",
              href: "/staff/surveys?tab=followups",
              label: t("staff.surveys.followups.all"),
            },
            {
              value: "risk",
              href: "/staff/surveys?tab=followups&risk=1",
              label: t("staff.surveys.followups.onlyRisk"),
            },
          ]}
        />
      }
    >
      {error || !rows ? (
        <LoadError error={error} />
      ) : rows.length === 0 ? (
        <OpsNotice>{t("staff.surveys.followups.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.surveys.followups.col.graduate")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.surveys.followups.col.company")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.surveys.followups.col.milestone")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.surveys.followups.col.answeredAt")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.surveys.followups.col.satisfaction")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.surveys.followups.col.intent")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.surveys.followups.col.extra")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.surveys.followups.col.flag")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.followupId}>
                  <TableHead scope="row" className="font-medium">
                    <Link
                      href={`/staff/graduates/${r.graduateId}`}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {r.graduateName ?? t("staff.surveys.followups.noName")}
                    </Link>
                  </TableHead>
                  <TableCell>{r.company}</TableCell>
                  <TableCell>
                    {t("staff.surveys.followups.milestone", {
                      months: r.milestone,
                    })}
                  </TableCell>
                  <TableCell className="text-xs">
                    <KstTime value={r.answeredAt} short />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.satisfaction ?? t("staff.surveys.dash")}
                  </TableCell>
                  <TableCell>
                    {r.intent
                      ? t(
                          `staff.surveys.followups.intent.${r.intent}` as MessageKey,
                        )
                      : t("staff.surveys.dash")}
                  </TableCell>
                  <TableCell className="text-xs">{extraText(r)}</TableCell>
                  <TableCell className="text-xs">
                    {r.risk ? (
                      <span
                        className={
                          r.taskDone
                            ? "text-muted-foreground"
                            : "font-semibold text-destructive"
                        }
                      >
                        {r.taskDone
                          ? t("staff.surveys.followups.riskDone")
                          : t("staff.surveys.followups.riskOpen")}
                      </span>
                    ) : (
                      t("staff.surveys.dash")
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </OpsSection>
  );
}
