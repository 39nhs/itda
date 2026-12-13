import "server-only";

/**
 * 확장 X12 동문 멘토링의 DB 읽기. 요청한 사용자의 세션으로 RPC를 부른다(service role 쓰지 않음).
 * 권한·기능 스위치는 RPC 안에서 확인한다. cookies()를 읽으므로 <Suspense> 안에서 쓴다 (cacheComponents).
 */
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  parseCertificate,
  parseMentorProfile,
  parseMentoringStatus,
  parseMyRequests,
  parseRecommendations,
  parseStaffOverview,
  type Certificate,
  type MentorProfileView,
  type MentoringStatus,
  type Recommendation,
  type RequestView,
  type StaffOverview,
} from "@/lib/mentoring/parse";

export class MentoringDataError extends Error {
  constructor(
    readonly code: string,
    readonly source: string,
  ) {
    super(`${source}: ${code}`);
    this.name = "MentoringDataError";
  }
}

async function rpc(name: string, args?: Record<string, unknown>) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new MentoringDataError(error.message, name);
  return data as unknown;
}

export async function getMentoringStatus(): Promise<MentoringStatus> {
  return parseMentoringStatus(await rpc("mentoring_status"));
}

export async function getRecommendations(): Promise<Recommendation[]> {
  return parseRecommendations(await rpc("mentor_recommendations"));
}

/** 멘토 상세. 없거나 승인되지 않은 멘토면 null */
export async function getMentorProfile(
  mentorId: string,
): Promise<MentorProfileView | null> {
  try {
    return parseMentorProfile(
      await rpc("mentor_profile", { p_mentor_id: mentorId }),
    );
  } catch (e) {
    if (e instanceof MentoringDataError && e.code === "not_found") return null;
    throw e;
  }
}

export async function getMyRequests(): Promise<{
  asMentee: RequestView[];
  asMentor: RequestView[];
}> {
  return parseMyRequests(await rpc("my_mentor_requests"));
}

export async function getCertificate(
  year: number,
  quarter: number,
): Promise<Certificate | null> {
  try {
    return parseCertificate(
      await rpc("mentor_activity_certificate", {
        p_year: year,
        p_quarter: quarter,
      }),
    );
  } catch (e) {
    if (
      e instanceof MentoringDataError &&
      (e.code === "not_found" || e.code === "invalid_input")
    )
      return null;
    throw e;
  }
}

export async function getStaffMentoringOverview(): Promise<StaffOverview> {
  return parseStaffOverview(await rpc("staff_mentoring_overview"));
}
