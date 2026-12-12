import "server-only";

/**
 * 예외 처리 확장(X15) 화면의 DB 읽기 (서버 전용).
 * 사용자 세션 클라이언트로 읽어 RLS·RPC 안의 역할 확인이 그대로 적용된다.
 * settings 숫자(이의 신청 기간 등)만 service role로 읽는다 (졸업생은 settings를 읽지 못함).
 * cookies()를 읽으므로 부르는 컴포넌트는 <Suspense> 안에 둔다.
 */
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";

type Row = Record<string, unknown>;

export class ExceptionsDataError extends Error {
  constructor(
    readonly code: string,
    readonly source: string,
  ) {
    super(`${source}: ${code}`);
    this.name = "ExceptionsDataError";
  }
}

function check<T>(
  source: string,
  res: { data: T | null; error: { message: string } | null },
): T {
  if (res.error) {
    const code = /^[a-z_]+$/.test(res.error.message.trim())
      ? res.error.message.trim()
      : "unknown";
    if (code === "unknown")
      console.error(`[exceptions] ${source} 읽기 실패: ${res.error.message}`);
    throw new ExceptionsDataError(code, source);
  }
  return res.data as T;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** settings 숫자 몇 개 (service role). 읽지 못하면 빈 값 → 화면은 숫자 없는 문구 */
export async function readSettingValues(
  keys: string[],
): Promise<Map<string, unknown>> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return new Map();
  try {
    const { data, error } = await createServiceRoleClient()
      .from("settings")
      .select("key, value")
      .in("key", keys);
    if (error || !Array.isArray(data)) return new Map();
    return new Map((data as Row[]).map((r) => [String(r.key), r.value]));
  } catch {
    return new Map();
  }
}

export function settingNumber(
  map: Map<string, unknown>,
  key: string,
): number | null {
  return num(map.get(key));
}

// ───────────────────────────── 졸업생: 선발 결과 이의 신청 ─────────────────────────────

export interface ResultAppealCandidate {
  applicationId: string;
  programTitle: string;
  status: string;
  decidedAt: string | null;
}

export interface MyResultAppeal {
  id: string;
  applicationId: string;
  programTitle: string;
  reason: string;
  status: "pending" | "accepted" | "rejected";
  answerReason: string | null;
  answeredAt: string | null;
  dueAt: string | null;
  createdAt: string;
}

export interface MyCorrection {
  id: string;
  programTitle: string;
  fromStatus: string;
  toStatus: string;
  reason: string;
  createdAt: string;
}

export interface MyResultAppealData {
  candidates: ResultAppealCandidate[];
  appeals: MyResultAppeal[];
  corrections: MyCorrection[];
  windowDays: number | null;
  answerDays: number | null;
}

const APPEALABLE = new Set(["rejected", "waitlisted"]);

function title(r: Row): string {
  const p = r.program as Row | null | undefined;
  return p && typeof p === "object" ? String(p.title ?? "") : "";
}

export async function getMyResultAppealData(
  userId: string,
): Promise<MyResultAppealData> {
  const supabase = await createServerSupabaseClient();
  const [appRes, appealRes, corrRes, settings] = await Promise.all([
    supabase
      .from("applications")
      .select("id, status, decided_at, program:programs(title, selection_type)")
      .eq("graduate_id", userId)
      .not("decided_at", "is", null)
      .order("decided_at", { ascending: false }),
    supabase
      .from("appeals")
      .select(
        "id, application_id, reason, status, answer_reason, answered_at, due_at, created_at, application:applications(program:programs(title))",
      )
      .eq("graduate_id", userId)
      .not("application_id", "is", null)
      .order("created_at", { ascending: false }),
    supabase
      .from("result_corrections")
      .select(
        "id, from_status, to_status, reason, created_at, program:programs(title)",
      )
      .eq("graduate_id", userId)
      .order("created_at", { ascending: false }),
    readSettingValues([
      "appeal.result_window_days",
      "appeal.result_answer_days",
    ]),
  ]);
  const apps = check<Row[]>("applications", appRes) ?? [];
  const appeals = (
    check<Row[]>("appeals", appealRes) ?? []
  ).map<MyResultAppeal>((r) => ({
    id: String(r.id),
    applicationId: String(r.application_id),
    programTitle: title((r.application as Row | null) ?? {}),
    reason: String(r.reason ?? ""),
    status: (String(r.status) as MyResultAppeal["status"]) ?? "pending",
    answerReason: str(r.answer_reason),
    answeredAt: str(r.answered_at),
    dueAt: str(r.due_at),
    createdAt: String(r.created_at),
  }));
  const appealed = new Set(appeals.map((a) => a.applicationId));
  const candidates = apps
    .filter((r) => {
      const p = r.program as Row | null;
      return (
        APPEALABLE.has(String(r.status)) &&
        !appealed.has(String(r.id)) &&
        p != null &&
        (p.selection_type === "selective" || p.selection_type === "referral")
      );
    })
    .map<ResultAppealCandidate>((r) => ({
      applicationId: String(r.id),
      programTitle: title(r),
      status: String(r.status),
      decidedAt: str(r.decided_at),
    }));
  const corrections = (
    check<Row[]>("result_corrections", corrRes) ?? []
  ).map<MyCorrection>((r) => ({
    id: String(r.id),
    programTitle: title(r),
    fromStatus: String(r.from_status),
    toStatus: String(r.to_status),
    reason: String(r.reason ?? ""),
    createdAt: String(r.created_at),
  }));
  return {
    candidates,
    appeals,
    corrections,
    windowDays: settingNumber(settings, "appeal.result_window_days"),
    answerDays: settingNumber(settings, "appeal.result_answer_days"),
  };
}

// ───────────────────────────── 상담사·관리자 ─────────────────────────────

export interface StaffResultAppeal {
  appealId: string;
  applicationId: string;
  programId: string;
  programTitle: string;
  graduateName: string | null;
  applicationStatus: string;
  reason: string;
  status: "pending" | "accepted" | "rejected";
  answerReason: string | null;
  answeredAt: string | null;
  createdAt: string;
  dueAt: string | null;
  overdue: boolean;
}

export async function listResultAppeals(
  programId: string | null,
  status: "pending" | null,
): Promise<StaffResultAppeal[]> {
  const supabase = await createServerSupabaseClient();
  const res = await supabase.rpc("result_appeals", {
    p_program_id: programId,
    p_status: status,
  });
  return (check<Row[]>("result_appeals", res) ?? []).map((r) => ({
    appealId: String(r.appeal_id),
    applicationId: String(r.application_id),
    programId: String(r.program_id),
    programTitle: String(r.program_title ?? ""),
    graduateName: str(r.graduate_name),
    applicationStatus: String(r.application_status),
    reason: String(r.reason ?? ""),
    status: String(r.status) as StaffResultAppeal["status"],
    answerReason: str(r.answer_reason),
    answeredAt: str(r.answered_at),
    createdAt: String(r.created_at),
    dueAt: str(r.due_at),
    overdue: Boolean(r.overdue),
  }));
}

export interface CorrectionRow {
  id: string;
  applicationId: string;
  graduateName: string | null;
  fromStatus: string;
  toStatus: string;
  reason: string;
  appealId: string | null;
  correctedByName: string | null;
  createdAt: string;
}

export async function listProgramCorrections(
  programId: string,
): Promise<CorrectionRow[]> {
  const supabase = await createServerSupabaseClient();
  const res = await supabase.rpc("program_result_corrections", {
    p_program_id: programId,
  });
  return (check<Row[]>("program_result_corrections", res) ?? []).map((r) => ({
    id: String(r.correction_id),
    applicationId: String(r.application_id),
    graduateName: str(r.graduate_name),
    fromStatus: String(r.from_status),
    toStatus: String(r.to_status),
    reason: String(r.reason ?? ""),
    appealId: str(r.appeal_id),
    correctedByName: str(r.corrected_by_name),
    createdAt: String(r.created_at),
  }));
}

export interface GraduateLookup {
  graduateId: string;
  name: string | null;
  studentNo: string;
  dept: string | null;
  degree: string | null;
  gradDate: string | null;
  status: string;
  residenceStatus: string | null;
  beforeGraduation: boolean;
  canDelete: boolean;
}

export async function lookupGraduate(
  studentNo: string,
): Promise<GraduateLookup | null> {
  const supabase = await createServerSupabaseClient();
  const res = await supabase.rpc("exception_graduate_lookup", {
    p_student_no: studentNo,
  });
  const r = check<Row | null>("exception_graduate_lookup", res);
  if (!r || typeof r !== "object") return null;
  return {
    graduateId: String(r.graduate_id),
    name: str(r.name),
    studentNo: String(r.student_no),
    dept: str(r.dept),
    degree: str(r.degree),
    gradDate: str(r.grad_date),
    status: String(r.status),
    residenceStatus: str(r.residence_status),
    beforeGraduation: Boolean(r.before_graduation),
    canDelete: Boolean(r.can_delete),
  };
}

export interface RiskPreview {
  current: { caution: number; urgent: number };
  proposed: { caution: number; urgent: number };
  total: number;
  countsNow: Record<"watch" | "caution" | "urgent", number>;
  countsNew: Record<"watch" | "caution" | "urgent", number>;
  scores: { score: number; count: number }[];
}

function counts(v: unknown): RiskPreview["countsNow"] {
  const o = (v ?? {}) as Row;
  return {
    watch: num(o.watch) ?? 0,
    caution: num(o.caution) ?? 0,
    urgent: num(o.urgent) ?? 0,
  };
}

export async function previewRiskThresholds(
  caution: number | null,
  urgent: number | null,
): Promise<RiskPreview> {
  const supabase = await createServerSupabaseClient();
  let c = caution;
  let u = urgent;
  if (c == null || u == null) {
    // 지금 기준으로 미리 보기 (관리자만 settings를 읽는다)
    const { data } = await supabase
      .from("settings")
      .select("value")
      .eq("key", "risk.thresholds")
      .maybeSingle();
    const v = ((data as Row | null)?.value ?? {}) as Row;
    c = c ?? num(v.caution) ?? 3;
    u = u ?? num(v.urgent) ?? 6;
  }
  const res = await supabase.rpc("risk_threshold_preview", {
    p_caution: c,
    p_urgent: u,
  });
  const r = check<Row>("risk_threshold_preview", res);
  const cur = (r.current ?? {}) as Row;
  const pro = (r.proposed ?? {}) as Row;
  return {
    current: { caution: num(cur.caution) ?? 3, urgent: num(cur.urgent) ?? 6 },
    proposed: { caution: num(pro.caution) ?? c, urgent: num(pro.urgent) ?? u },
    total: num(r.total) ?? 0,
    countsNow: counts(r.counts_now),
    countsNew: counts(r.counts_new),
    scores: Array.isArray(r.scores)
      ? (r.scores as Row[]).map((s) => ({
          score: num(s.score) ?? 0,
          count: num(s.count) ?? 0,
        }))
      : [],
  };
}

export interface BlockRow {
  id: string;
  userName: string | null;
  studentNo: string | null;
  eventCount: number;
  blockedFrom: string;
  blockedUntil: string;
  liftedAt: string | null;
  liftReason: string | null;
  active: boolean;
}

export async function listApplicationBlocks(
  activeOnly: boolean,
): Promise<BlockRow[]> {
  const supabase = await createServerSupabaseClient();
  const res = await supabase.rpc("list_application_blocks", {
    p_active_only: activeOnly,
  });
  return (check<Row[]>("list_application_blocks", res) ?? []).map((r) => ({
    id: String(r.block_id),
    userName: str(r.user_name),
    studentNo: str(r.student_no),
    eventCount: num(r.event_count) ?? 0,
    blockedFrom: String(r.blocked_from),
    blockedUntil: String(r.blocked_until),
    liftedAt: str(r.lifted_at),
    liftReason: str(r.lift_reason),
    active: Boolean(r.active),
  }));
}

export interface AutoBlockConfig {
  windowMinutes: number;
  minEvents: number;
  blockMinutes: number;
}

export async function readAutoBlockConfig(): Promise<AutoBlockConfig | null> {
  const map = await readSettingValues(["security.auto_block"]);
  const v = map.get("security.auto_block") as Row | undefined;
  if (!v || typeof v !== "object") return null;
  const w = num(v.window_minutes);
  const m = num(v.min_events);
  const b = num(v.block_minutes);
  return w != null && m != null && b != null
    ? { windowMinutes: w, minEvents: m, blockMinutes: b }
    : null;
}
