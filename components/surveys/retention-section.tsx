import { LoadError } from "@/components/staff-ops/load-error";
import { OpsNotice, OpsSection, TableWrap } from "@/components/staff-ops/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getRetention } from "@/lib/data/surveys";
import { t } from "@/lib/i18n";
import { formatCount, formatRate } from "@/lib/staff-ops/stats";
import type { Retention } from "@/lib/surveys/parse";

const UNDER5 = t("staff.surveys.under5");

/**
 * 통계 화면의 "취업 유지율 (사후관리)" (설계서: 사후관리 응답은 취업 유지율 지표(6개월 유지 비율)를 계산하는 데 쓴다).
 * 통계 화면과 같은 기간([from, to))을 받는다. 통계 화면의 Suspense 안에서 쓴다.
 */
export async function RetentionSection({
  fromIso,
  toIso,
}: {
  fromIso: string;
  toIso: string;
}) {
  let data: Retention | null = null;
  let error: unknown = null;
  try {
    data = await getRetention(fromIso, toIso);
  } catch (e) {
    error = e;
  }

  return (
    <OpsSection
      id="retention"
      title={t("staff.surveys.retention.title")}
      description={t("staff.surveys.retention.description", {
        months: data?.months ?? 6,
      })}
    >
      {error || !data ? (
        <LoadError error={error} />
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <li className="flex flex-col gap-1 rounded-lg border p-4">
              <span className="text-sm text-muted-foreground">
                {t("staff.surveys.retention.rate", { months: data.months })}
              </span>
              <span className="text-2xl font-bold tabular-nums">
                {formatRate(data.rate, UNDER5)}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("staff.surveys.retention.cohort", {
                  cohort: formatCount(data.cohort, UNDER5),
                  retained: formatCount(data.retained, UNDER5),
                  confirmed: formatCount(data.confirmedByFollowup, UNDER5),
                })}
              </span>
            </li>
          </ul>
          <h3 className="font-medium">
            {t("staff.surveys.retention.milestonesTitle")}
          </h3>
          {data.milestones.length === 0 ? (
            <OpsNotice>{t("staff.surveys.retention.empty")}</OpsNotice>
          ) : (
            <TableWrap>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">
                      {t("staff.surveys.retention.col.milestone")}
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      {t("staff.surveys.retention.col.due")}
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      {t("staff.surveys.retention.col.answered")}
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      {t("staff.surveys.retention.col.responseRate")}
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      {t("staff.surveys.retention.col.risk")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.milestones.map((m) => (
                    <TableRow key={m.milestone}>
                      <TableHead scope="row" className="font-medium">
                        {t("staff.surveys.retention.milestone", {
                          months: m.milestone,
                        })}
                      </TableHead>
                      <TableCell className="text-right tabular-nums">
                        {formatCount(m.due, UNDER5)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCount(m.answered, UNDER5)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatRate(m.responseRate, UNDER5)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCount(m.risk, UNDER5)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableWrap>
          )}
        </>
      )}
    </OpsSection>
  );
}
