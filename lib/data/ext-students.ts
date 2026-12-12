import "server-only";

/**
 * 확장 X3 재학생 연계 · X8 외부 지원사업 연계의 DB 읽기.
 *
 * - 요청한 사용자의 세션으로 읽는다 (RLS와 RPC 안의 확인이 권한을 정한다). service role은 쓰지 않는다.
 * - cookies()를 읽으므로 이 함수를 쓰는 컴포넌트는 <Suspense> 안에 둔다 (cacheComponents).
 */
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { parsePreGraduateStatus, type PreGraduateStatus } from "@/lib/students";
import {
  defaultRegion,
  type PolicyRegion,
  type PolicyRow,
} from "@/lib/policies";

const POLICY_COLUMNS =
  "id, name, agency, questions, guide_mode, regions, details, last_checked_at, official_url, active, review_notified_at, updated_at";

export class ExtDataError extends Error {
  constructor(
    readonly code: string,
    readonly source: string,
  ) {
    super(`${source}: ${code}`);
    this.name = "ExtDataError";
  }
}

/** 졸업생 본인의 재학생 연계 상태 */
export async function getPreGraduateStatus(): Promise<PreGraduateStatus> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("my_pre_graduate_status");
  if (error) throw new ExtDataError(error.message, "my_pre_graduate_status");
  return parsePreGraduateStatus(data);
}

/** 제도 목록. 졸업생·상담사는 켜진 것만(RLS), 관리자는 모두 */
export async function listPolicies(): Promise<PolicyRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("policies")
    .select(POLICY_COLUMNS)
    .order("name");
  if (error) throw new ExtDataError(error.message, "policies");
  return (data ?? []) as PolicyRow[];
}

/** 제도 갱신 알림 기준일 (settings policies.review_days, 기본 90). 읽지 못하면 90 */
export async function getPolicyReviewDays(): Promise<number> {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("settings")
    .select("value")
    .eq("key", "policies.review_days")
    .maybeSingle();
  const n = Number((data as { value?: unknown } | null)?.value);
  return Number.isFinite(n) && n > 0 ? n : 90;
}

/** 졸업생 최근 체크인의 상태(쉬는 중 우선 안내)와 희망 지역(지역 필터 기본값) */
export async function getLatestCheckinBrief(
  userId: string,
): Promise<{ status: string | null; desiredRegion: string | null }> {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("checkins")
    .select("status, desired_region")
    .eq("graduate_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const row = data as {
    status?: string;
    desired_region?: string | null;
  } | null;
  return {
    status: row?.status ?? null,
    desiredRegion: row?.desired_region ?? null,
  };
}

export type HomeExtras = {
  preGraduate: PreGraduateStatus | null;
  /** 추천 카드 "훈련비 지원 가능" 판단용: 켜진 recommend_badge 제도 */
  badgePolicies: Pick<PolicyRow, "guide_mode" | "regions" | "active">[];
  region: PolicyRegion | null;
};

/** 홈에 더하는 확장 정보. 읽지 못해도 홈은 그대로 보이게 빈 값으로 돌려준다. */
export async function getHomeExtras(userId: string): Promise<HomeExtras> {
  const [pre, policies, brief] = await Promise.all([
    getPreGraduateStatus().catch(() => null),
    listPolicies().catch(() => [] as PolicyRow[]),
    getLatestCheckinBrief(userId).catch(() => ({
      status: null,
      desiredRegion: null,
    })),
  ]);
  return {
    preGraduate: pre,
    badgePolicies: policies.filter(
      (p) => p.active && p.guide_mode === "recommend_badge",
    ),
    region: defaultRegion(brief.desiredRegion),
  };
}
