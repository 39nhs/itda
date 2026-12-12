import "server-only";

/**
 * 확장 X13 AI 기능의 DB 읽기와 호출 한도 (ai_ext_quota / ai_ext_reserve / ai_ext_finish).
 * 로그인한 사용자 세션으로 읽으므로 RLS가 그대로 적용된다. cookies()를 읽으므로 <Suspense> 안에서 부른다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ExtAiPurpose } from "@/lib/ai/ext-call";
import { reserveErrorCode, type ReservationRpc } from "@/lib/ai/ext-quota";
import { buildBriefingData, type BriefingData } from "@/lib/ai/briefing-input";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

type Row = Record<string, unknown>;

function one(v: unknown): Row | null {
  if (Array.isArray(v)) return (v[0] as Row | undefined) ?? null;
  return v && typeof v === "object" ? (v as Row) : null;
}
const str = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

export interface AiExtQuota {
  enabled: boolean;
  usedToday: number;
  limit: number;
  remaining: number;
}

/** 기능 스위치와 오늘(KST) 남은 횟수. 읽지 못하거나 역할이 맞지 않으면 null (버튼을 숨긴다) */
export async function loadAiExtQuota(
  purpose: ExtAiPurpose,
): Promise<AiExtQuota | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc("ai_ext_quota", {
      p_purpose: purpose,
    });
    if (error || !data || typeof data !== "object") return null;
    const q = data as Row;
    return {
      enabled: q.enabled === true,
      usedToday: num(q.used_today) ?? 0,
      limit: num(q.limit) ?? 0,
      remaining: num(q.remaining) ?? 0,
    };
  } catch {
    return null;
  }
}

/**
 * 로그인하지 않은 도움말 화면에서 "로그인하면 물어볼 수 있어요"를 보일지 정한다. anon에게 새 함수를 열지 않으려고
 * 도움말의 규칙 숫자(getRuleNumbers)처럼 service role로 정해 둔 기능 스위치 한 줄만 읽는다. 읽지 못하면 false.
 */
export async function isFaqAssistantOn(): Promise<boolean> {
  if (!isSupabaseConfigured() || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    return false;
  try {
    const { data, error } = await createServiceRoleClient()
      .from("feature_flags")
      .select("enabled")
      .eq("name", "ai_faq_assistant")
      .maybeSingle();
    if (error) return false;
    return (data as { enabled?: unknown } | null)?.enabled === true;
  } catch {
    return false;
  }
}

/** 로그인한 사용자 세션으로 ai_ext_reserve / ai_ext_finish를 부른다 */
export function reservationRpc(supabase: SupabaseClient): ReservationRpc {
  return {
    async reserve(purpose) {
      const { data, error } = await supabase.rpc("ai_ext_reserve", {
        p_purpose: purpose,
      });
      if (error) return { ok: false, code: reserveErrorCode(error.message) };
      const r = one(data);
      const callId = str(r?.call_id);
      if (!callId) return { ok: false, code: "unknown" };
      return { ok: true, callId, remaining: num(r?.remaining) ?? 0 };
    },
    async finish(callId, sent, tokensIn, tokensOut) {
      await supabase.rpc("ai_ext_finish", {
        p_call_id: callId,
        p_sent: sent,
        p_tokens_in: tokensIn,
        p_tokens_out: tokensOut,
      });
    },
  };
}

export interface CounselBriefingSource extends BriefingData {
  graduateId: string;
  graduateName: string | null;
  studentNo: string | null;
}

/**
 * 상담 한 건의 브리핑 자료. 담당이 아니면 null (RLS로 상담 행이 보이지 않음).
 * 체크인은 마음 상태·메모 칸을 읽지 않는다.
 */
export async function loadCounselBriefingSource(
  supabase: SupabaseClient,
  sessionId: string,
): Promise<CounselBriefingSource | null> {
  const { data: s, error } = await supabase
    .from("counseling_sessions")
    .select(
      "id, graduate_id, scheduled_at, created_at, graduate:graduates!counseling_sessions_graduate_id_fkey(student_no, user:users!graduates_user_id_fkey(name))",
    )
    .eq("id", sessionId)
    .maybeSingle();
  if (error || !s) return null;
  const session = s as Row;
  const graduateId = String(session.graduate_id);
  const before =
    str(session.scheduled_at) ??
    str(session.created_at) ??
    new Date().toISOString();
  const grad = one(session.graduate);

  const [lastRes, checkinsRes, appsRes] = await Promise.all([
    supabase
      .from("counseling_sessions")
      .select("scheduled_at, ai_summary")
      .eq("graduate_id", graduateId)
      .eq("status", "completed")
      .neq("id", sessionId)
      .lt("scheduled_at", before)
      .order("scheduled_at", { ascending: false })
      .limit(1),
    supabase
      .from("checkins")
      .select("id, created_at, status, stage, desired_jobs, needs")
      .eq("graduate_id", graduateId)
      .order("created_at", { ascending: false })
      .limit(3),
    supabase
      .from("applications")
      .select("id, applied_at, status, program:programs(title)")
      .eq("graduate_id", graduateId)
      .order("applied_at", { ascending: false })
      .limit(20),
  ]);

  const last = ((lastRes.data ?? []) as Row[])[0];
  const data = buildBriefingData({
    lastSession:
      last && str(last.scheduled_at)
        ? { scheduledAt: String(last.scheduled_at), aiSummary: last.ai_summary }
        : null,
    checkins: ((checkinsRes.data ?? []) as Row[]).map((c) => ({
      id: String(c.id),
      createdAt: String(c.created_at),
      status: String(c.status),
      stage: str(c.stage),
      desiredJobs: strArr(c.desired_jobs),
      needs: strArr(c.needs),
    })),
    applications: ((appsRes.data ?? []) as Row[]).map((a) => ({
      id: String(a.id),
      appliedAt: String(a.applied_at),
      status: String(a.status),
      programTitle: str(one(a.program)?.title) ?? "",
    })),
  });
  return {
    ...data,
    graduateId,
    graduateName: str(one(grad?.user)?.name),
    studentNo: str(grad?.student_no),
  };
}
