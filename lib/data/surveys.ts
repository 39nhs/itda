import "server-only";

/**
 * 프로그램 평가·사후관리 화면의 DB 읽기 (X4).
 *
 * - 로그인한 사용자의 세션으로 RPC를 부른다. 권한은 RPC 안에서 다시 확인한다. service role은 쓰지 않는다.
 * - 졸업생 화면은 Loaded(실패하면 문구 키), 상담사 화면은 StaffOpsDataError를 던져 LoadError로 보여 준다.
 * - cookies()를 읽으므로 부르는 컴포넌트는 <Suspense> 안에 둔다 (cacheComponents).
 */
import type { MessageKey } from "@/lib/i18n";
import { StaffOpsDataError } from "@/lib/data/staff-ops";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { surveyErrorMessageKey } from "@/lib/surveys/errors";
import {
  parseMyFollowups,
  parsePublicReviews,
  parseRetention,
  parseStaffFollowups,
  parseSurveyForm,
  parseSurveyReport,
  parseSurveyReportList,
  type MyFollowups,
  type PublicReviews,
  type Retention,
  type StaffFollowupRow,
  type SurveyForm,
  type SurveyReport,
  type SurveyReportRow,
} from "@/lib/surveys/parse";

export type Loaded<T> =
  | { ok: true; data: T }
  | { ok: false; messageKey: MessageKey; notFound: boolean };

async function graduateRpc<T>(
  fn: string,
  args: Record<string, unknown> | undefined,
  parse: (raw: unknown) => T,
): Promise<Loaded<T>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.message !== "not_found")
      console.error(`[surveys] ${fn} 실패`, error);
    return {
      ok: false,
      messageKey: surveyErrorMessageKey(error),
      notFound: error.message === "not_found",
    };
  }
  return { ok: true, data: parse(data) };
}

async function staffRpc<T>(
  fn: string,
  args: Record<string, unknown> | undefined,
  parse: (raw: unknown) => T,
): Promise<T> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new StaffOpsDataError(error.message, fn);
  return parse(data);
}

// ───────────── 졸업생 ─────────────

export function getMyProgramSurvey(
  applicationId: string,
): Promise<Loaded<SurveyForm>> {
  return graduateRpc(
    "my_program_survey",
    { p_application_id: applicationId },
    parseSurveyForm,
  );
}

export function getMyFollowups(): Promise<Loaded<MyFollowups>> {
  return graduateRpc("my_followups", undefined, parseMyFollowups);
}

/** 프로그램 상세의 지난 회차 후기. 읽지 못하면 null (섹션을 숨긴다) */
export async function getProgramReviews(
  programId: string,
): Promise<PublicReviews | null> {
  const r = await graduateRpc(
    "program_public_reviews",
    { p_program_id: programId },
    parsePublicReviews,
  );
  return r.ok ? r.data : null;
}

// ───────────── 상담사·관리자 ─────────────

export function getSurveyReports(
  fromIso: string,
  toIso: string,
): Promise<SurveyReportRow[]> {
  return staffRpc(
    "program_survey_reports",
    { p_from: fromIso, p_to: toIso },
    parseSurveyReportList,
  );
}

export function getSurveyReport(programId: string): Promise<SurveyReport> {
  return staffRpc(
    "program_survey_report",
    { p_program_id: programId },
    parseSurveyReport,
  );
}

export function getStaffFollowups(
  onlyRisk: boolean,
): Promise<StaffFollowupRow[]> {
  return staffRpc(
    "staff_followups",
    { p_only_risk: onlyRisk, p_limit: 200 },
    parseStaffFollowups,
  );
}

export function getRetention(
  fromIso: string,
  toIso: string,
): Promise<Retention> {
  return staffRpc(
    "stats_followup_retention",
    { p_from: fromIso, p_to: toIso },
    parseRetention,
  );
}
