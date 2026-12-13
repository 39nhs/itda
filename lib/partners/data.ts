import "server-only";

/**
 * 파트너 포털(확장 X11) DB 읽기. 요청한 사용자의 세션으로 RPC를 부른다(권한은 RPC 안에서 다시 확인).
 * cookies()를 읽으므로 이 함수를 쓰는 컴포넌트는 <Suspense> 안에 둔다 (cacheComponents).
 */
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  MyPartnerApplication,
  PartnerInfo,
  PartnerOverview,
  PartnerRow,
  PostingApplicants,
  PostingSummary,
} from "@/lib/partners";

export class PartnerDataError extends Error {
  constructor(
    readonly code: string,
    readonly source: string,
  ) {
    super(`${source}: ${code}`);
    this.name = "PartnerDataError";
  }
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new PartnerDataError(error.message, fn);
  return data as T;
}

/** 포털에 들어올 때: 마지막 로그인 시각을 남기고 기업 정보를 읽는다 */
export async function touchPartnerLogin(): Promise<{
  partner: PartnerInfo;
  last_login_at: string | null;
}> {
  return rpc("partner_touch_login");
}

export async function getPartnerOverview(): Promise<PartnerOverview> {
  return rpc("partner_overview");
}

export async function getPostingApplicants(
  postingId: string,
): Promise<PostingApplicants> {
  return rpc("partner_posting_applicants", { p_posting_id: postingId });
}

/** 졸업생 프로그램 상세: 기업 공고가 아니면 null */
export async function getMyPartnerApplication(
  programId: string,
): Promise<MyPartnerApplication | null> {
  return rpc("my_partner_application", { p_program_id: programId });
}

export async function listPartners(): Promise<PartnerRow[]> {
  return rpc("list_partners");
}

export async function listAdminPostings(
  status: string | null = null,
): Promise<PostingSummary[]> {
  return rpc("admin_partner_postings", { p_status: status });
}

/** 결과 회신 기한·잠금 기준 일수 (settings partner.*). 읽지 못하면 설계서 값 */
export async function getPartnerRuleDays(): Promise<{
  resultDueDays: number;
  lockDays: number;
}> {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("settings")
    .select("key, value")
    .in("key", ["partner.result_due_days", "partner.inactive_lock_days"]);
  const map = new Map(
    ((data ?? []) as { key: string; value: unknown }[]).map((r) => [
      r.key,
      Number(r.value),
    ]),
  );
  const pick = (k: string, d: number) => {
    const n = map.get(k);
    return n != null && Number.isFinite(n) && n > 0 ? n : d;
  };
  return {
    resultDueDays: pick("partner.result_due_days", 14),
    lockDays: pick("partner.inactive_lock_days", 90),
  };
}
