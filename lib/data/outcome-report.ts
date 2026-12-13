import "server-only";
import { getStatsOverview } from "@/lib/data/staff-ops";
import {
  getRetention,
  getSurveyReport,
  getSurveyReports,
} from "@/lib/data/surveys";
import {
  PROGRAM_REPORT_LIMIT,
  type PeriodData,
  type ReportPeriod,
} from "@/lib/outcome/report";

/**
 * 성과 분석 보고서(/staff/outcome-report) 한 기간의 숫자. 새 RPC 없이 기존 통계 RPC를 그대로 부른다.
 * - stats_overview(기간 최대 3년): 설계서 성과지표, 학과별, 월별 취업 확인. 읽지 못하면 던진다(LoadError).
 * - stats_followup_retention, program_survey_reports → program_survey_report(회차마다): 확장 지표.
 *   확장 지표는 읽지 못해도 보고서의 나머지는 보여 준다 (null·빈 목록).
 * 권한은 RPC 안에서 다시 확인한다 (상담사·관리자). cookies()를 읽으므로 <Suspense> 안에서 부른다.
 */
export async function getOutcomePeriodData(
  period: ReportPeriod,
): Promise<PeriodData & { programTotal: number }> {
  const [stats, retention, list] = await Promise.all([
    getStatsOverview(period.fromIso, period.toIso),
    getRetention(period.fromIso, period.toIso).catch(() => null),
    getSurveyReports(period.fromIso, period.toIso).catch(() => []),
  ]);
  const picked = list.slice(0, PROGRAM_REPORT_LIMIT);
  const programs = (
    await Promise.all(
      picked.map((p) => getSurveyReport(p.programId).catch(() => null)),
    )
  ).filter((r) => r !== null);
  return { stats, retention, programs, programTotal: list.length };
}
