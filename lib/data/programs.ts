import "server-only";

/**
 * 졸업생 프로그램·신청 화면의 DB 읽기 (서버 전용).
 *
 * - 사용자 세션 클라이언트로 읽으므로 RLS가 그대로 적용된다: programs·program_stats는 로그인 사용자 모두,
 *   wishlists·applications·recommendations·penalties·appeals·graduates는 본인 것만.
 * - 상태 변경은 여기서 하지 않는다 (lib/actions/programs.ts의 서버 액션 → RPC).
 * - cookies()를 읽으므로 이 함수를 부르는 컴포넌트는 <Suspense> 안에 둔다.
 */
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { ScoreDetail } from "@/lib/scoring/selection";
import type { Eligibility } from "@/lib/scoring/types";
import type {
  AppealRow,
  GraduateProfile,
  MyApplication,
  PenaltyRow,
  ProgramCardData,
  ProgramRecommendation,
  ProgramRow,
  ProgramStatsRow,
  PublicRules,
  SelectionWeights,
} from "@/lib/programs/types";
import { getT } from "@/lib/i18n-server";
import { STATS_COLUMNS, toStats } from "@/lib/programs/stats";
import {
  eligibilityFailures,
  eligibilityReasonTexts,
} from "@/lib/programs/view";

const PROGRAM_COLUMNS =
  "id, type, title, org_name, job_tags, selection_type, capacity, waitlist_limit, wish_opens_at, apply_opens_at, apply_closes_at, confirm_hours, cancel_deadline, starts_at, ends_at, eligibility, description, location, region, employment_type, status, created_at, series_id";
const APPLICATION_COLUMNS =
  "id, program_id, status, waitlist_no, applied_at, decided_at, confirm_due_at, confirmed_at, late_cancel, score, score_detail";

/** 목록에 남겨 둘 마감된 프로그램의 기간 (임의 값: "마감된 것까지" 거르기용) */
const CLOSED_LOOKBACK_DAYS = 60;

type Row = Record<string, unknown>;

const num = (v: unknown): number | null =>
  v == null || v === "" ? null : Number(v);
const str = (v: unknown): string | null => (v == null ? null : String(v));

function toProgram(r: Row): ProgramRow {
  return {
    id: String(r.id),
    type: String(r.type),
    title: String(r.title),
    org_name: str(r.org_name),
    job_tags: Array.isArray(r.job_tags) ? (r.job_tags as string[]) : [],
    selection_type: String(r.selection_type),
    capacity: Number(r.capacity),
    waitlist_limit: num(r.waitlist_limit),
    wish_opens_at: str(r.wish_opens_at),
    apply_opens_at: String(r.apply_opens_at),
    apply_closes_at: String(r.apply_closes_at),
    confirm_hours: Number(r.confirm_hours ?? 0),
    cancel_deadline: str(r.cancel_deadline),
    starts_at: str(r.starts_at),
    ends_at: str(r.ends_at),
    eligibility: (r.eligibility as Eligibility | null) ?? null,
    description: str(r.description),
    location: str(r.location),
    region: str(r.region),
    employment_type: str(r.employment_type),
    status: String(r.status ?? "active"),
    created_at: str(r.created_at),
    series_id: str(r.series_id),
  };
}

function emptyStats(p: ProgramRow): ProgramStatsRow {
  return {
    program_id: p.id,
    wish_count: 0,
    applied_count: 0,
    confirmed_count: 0,
    waitlist_count: 0,
    capacity: p.capacity,
    ratio: 0,
    expected_ratio: 0,
    remaining: p.capacity,
    series_id: p.series_id ?? p.id,
    prev_program_id: null,
    prev_ratio: null,
    prev_cutoff_score: null,
    waitlist_remaining: p.waitlist_limit,
  };
}

function toApplication(r: Row): MyApplication {
  return {
    id: String(r.id),
    program_id: String(r.program_id),
    status: String(r.status),
    waitlist_no: num(r.waitlist_no),
    applied_at: String(r.applied_at),
    decided_at: str(r.decided_at),
    confirm_due_at: str(r.confirm_due_at),
    confirmed_at: str(r.confirmed_at),
    late_cancel: Boolean(r.late_cancel),
    score: num(r.score),
    score_detail: (r.score_detail as ScoreDetail | null) ?? null,
  };
}

function toRecommendation(r: Row): ProgramRecommendation {
  return {
    rank: num(r.rank),
    score: num(r.score),
    reason: str(r.reason),
    reason_source: r.reason_source === "ai" ? "ai" : "template",
  };
}

function toPenalty(r: Row): PenaltyRow {
  return {
    id: String(r.id),
    reason: String(r.reason),
    until: str(r.until),
    application_id: str(r.application_id),
    lifted_at: str(r.lifted_at),
    created_at: String(r.created_at),
  };
}

function toAppeal(r: Row): AppealRow {
  const status =
    r.status === "accepted" || r.status === "rejected" ? r.status : "pending";
  return {
    id: String(r.id),
    penalty_id: str(r.penalty_id),
    application_id: str(r.application_id),
    reason: String(r.reason ?? ""),
    file_url: str(r.file_url),
    status,
    answer_reason: str(r.answer_reason),
    answered_at: str(r.answered_at),
    created_at: String(r.created_at),
  };
}

/** 읽기 실패는 화면을 깨지 않도록 빈 값으로 두되 서버 로그에 남긴다 */
function rows(
  label: string,
  res: { data: unknown; error: { message: string } | null },
): Row[] {
  if (res.error) {
    console.error(`[programs] ${label} 읽기 실패: ${res.error.message}`);
    return [];
  }
  return Array.isArray(res.data) ? (res.data as Row[]) : [];
}

// ───────────────────────────── 공통 조각 ─────────────────────────────

async function readProfile(userId: string): Promise<GraduateProfile | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("graduates")
    .select("dept, degree, grad_date, approval_status, residence_status")
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return null;
  const r = data as Row;
  return {
    dept: str(r.dept),
    degree: str(r.degree),
    grad_date: str(r.grad_date),
    approval_status: String(r.approval_status ?? "approved"),
    residence_status: str(r.residence_status),
  };
}

async function readStats(
  programIds: string[],
): Promise<Map<string, ProgramStatsRow>> {
  const out = new Map<string, ProgramStatsRow>();
  if (programIds.length === 0) return out;
  const supabase = await createServerSupabaseClient();
  const res = await supabase
    .from("program_stats")
    .select(STATS_COLUMNS)
    .in("program_id", programIds);
  for (const r of rows("program_stats", res)) {
    const s = toStats(r);
    out.set(s.program_id, s);
  }
  return out;
}

async function readMine(userId: string, programIds?: string[]) {
  const supabase = await createServerSupabaseClient();
  let wishQ = supabase
    .from("wishlists")
    .select("program_id")
    .eq("graduate_id", userId);
  let appQ = supabase
    .from("applications")
    .select(APPLICATION_COLUMNS)
    .eq("graduate_id", userId);
  let recQ = supabase
    .from("recommendations")
    .select("item_id, rank, score, reason, reason_source")
    .eq("graduate_id", userId)
    .eq("item_type", "program")
    .is("dismissed_at", null);
  if (programIds) {
    wishQ = wishQ.in("program_id", programIds);
    appQ = appQ.in("program_id", programIds);
    recQ = recQ.in("item_id", programIds);
  }
  const [wishRes, appRes, recRes] = await Promise.all([wishQ, appQ, recQ]);
  const wished = new Set(
    rows("wishlists", wishRes).map((r) => String(r.program_id)),
  );
  const apps = new Map(
    rows("applications", appRes).map((r) => [
      String(r.program_id),
      toApplication(r),
    ]),
  );
  const recs = new Map(
    rows("recommendations", recRes).map((r) => [
      String(r.item_id),
      toRecommendation(r),
    ]),
  );
  return { wished, apps, recs };
}

function toCards(
  programs: ProgramRow[],
  stats: Map<string, ProgramStatsRow>,
  mine: Awaited<ReturnType<typeof readMine>>,
  profile: GraduateProfile | null,
  now: number,
  t?: Awaited<ReturnType<typeof getT>>,
): ProgramCardData[] {
  return programs.map((p) => ({
    program: p,
    stats: stats.get(p.id) ?? emptyStats(p),
    wished: mine.wished.has(p.id),
    application: mine.apps.get(p.id) ?? null,
    recommendation: mine.recs.get(p.id) ?? null,
    ineligibleReasons: eligibilityReasonTexts(
      eligibilityFailures(profile, p.eligibility, now),
      p.eligibility,
      t,
    ),
  }));
}

// ───────────────────────────── 규칙 숫자 ─────────────────────────────

/** 졸업생 화면에 보여 줄 규칙 설정값 키 (FAQ에도 나오는 공개 규칙만) */
const PUBLIC_RULE_KEYS = [
  "application.wishlist_limit",
  "application.selective_limit",
  "application.cancel_deadline_days",
  "application.late_cancel_limit",
  "selection.weights",
] as const;

/**
 * 규칙 숫자 (settings). settings는 RLS로 상담사·관리자만 읽으므로, 공개 규칙 키 몇 개만 서버에서
 * service role로 읽는다(임의 결정: 졸업생용 공개 설정 RPC가 생기면 그것으로 바꾼다).
 * 키가 없거나 읽지 못하면 null이고, 화면은 숫자 없는 문구를 쓴다.
 */
export async function getPublicRules(): Promise<PublicRules> {
  const empty: PublicRules = {
    wishlistLimit: null,
    selectiveLimit: null,
    cancelDeadlineDays: null,
    lateCancelLimit: null,
    selectionWeights: null,
  };
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return empty;
  try {
    const admin = createServiceRoleClient();
    const { data, error } = await admin
      .from("settings")
      .select("key, value")
      .in("key", [...PUBLIC_RULE_KEYS]);
    if (error || !Array.isArray(data)) return empty;
    const map = new Map((data as Row[]).map((r) => [String(r.key), r.value]));
    const n = (k: string) => {
      const v = num(map.get(k));
      return v != null && Number.isFinite(v) ? v : null;
    };
    const w = map.get("selection.weights");
    return {
      wishlistLimit: n("application.wishlist_limit"),
      selectiveLimit: n("application.selective_limit"),
      cancelDeadlineDays: n("application.cancel_deadline_days"),
      lateCancelLimit: n("application.late_cancel_limit"),
      selectionWeights:
        w && typeof w === "object" ? (w as SelectionWeights) : null,
    };
  } catch (e) {
    console.error("[programs] 규칙 설정값 읽기 실패", e);
    return empty;
  }
}

// ───────────────────────────── 화면별 읽기 ─────────────────────────────

export interface ProgramListData {
  /** 서버가 읽은 시각(ms). 화면의 첫 시각과 카운트다운 보정 기준 */
  serverNow: number;
  cards: ProgramCardData[];
  wishCount: number;
  rules: PublicRules;
}

/** /programs: 운영 취소가 아닌 프로그램 전부(최근에 마감된 것 포함) + 내 담기·신청·추천 */
export async function getProgramList(userId: string): Promise<ProgramListData> {
  const now = Date.now();
  const supabase = await createServerSupabaseClient();
  const since = new Date(
    now - CLOSED_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const [progRes, profile, mine, rules] = await Promise.all([
    supabase
      .from("programs")
      .select(PROGRAM_COLUMNS)
      .neq("status", "cancelled")
      .gte("apply_closes_at", since)
      .order("apply_opens_at", { ascending: true }),
    readProfile(userId),
    readMine(userId),
    getPublicRules(),
  ]);
  const programs = rows("programs", progRes).map(toProgram);
  const stats = await readStats(programs.map((p) => p.id));
  return {
    cards: toCards(programs, stats, mine, profile, now, await getT()),
    wishCount: countActiveWishes(programs, mine.wished, now),
    rules,
    serverNow: now,
  };
}

/** toggle_wishlist 한도와 같은 기준: 운영 중이고 마감 전인 프로그램만 센다 */
function countActiveWishes(
  programs: ProgramRow[],
  wished: Set<string>,
  now: number,
): number {
  return programs.filter(
    (p) =>
      wished.has(p.id) &&
      p.status !== "cancelled" &&
      new Date(p.apply_closes_at).getTime() > now,
  ).length;
}

export interface ProgramDetailData {
  serverNow: number;
  card: ProgramCardData;
  prevProgram: Pick<ProgramRow, "id" | "title" | "apply_opens_at"> | null;
  rules: PublicRules;
}

/** /programs/[id]. 없으면 null */
export async function getProgramDetail(
  userId: string,
  programId: string,
): Promise<ProgramDetailData | null> {
  const now = Date.now();
  const supabase = await createServerSupabaseClient();
  const [progRes, profile, mine, stats, rules] = await Promise.all([
    supabase
      .from("programs")
      .select(PROGRAM_COLUMNS)
      .eq("id", programId)
      .maybeSingle(),
    readProfile(userId),
    readMine(userId, [programId]),
    readStats([programId]),
    getPublicRules(),
  ]);
  if (progRes.error || !progRes.data) return null;
  const program = toProgram(progRes.data as Row);
  const card = toCards([program], stats, mine, profile, now, await getT())[0];
  let prevProgram: ProgramDetailData["prevProgram"] = null;
  if (card.stats.prev_program_id) {
    const { data } = await supabase
      .from("programs")
      .select("id, title, apply_opens_at")
      .eq("id", card.stats.prev_program_id)
      .maybeSingle();
    if (data) {
      const r = data as Row;
      prevProgram = {
        id: String(r.id),
        title: String(r.title),
        apply_opens_at: String(r.apply_opens_at),
      };
    }
  }
  return { card, prevProgram, rules, serverNow: now };
}

export interface ApplyPageData {
  serverNow: number;
  /** 담은 프로그램(마감 전) + 주소로 넘어온 프로그램 */
  cards: ProgramCardData[];
  /** 지금 진행 중인 선발형 신청 (한도 초과 안내용) */
  activeSelective: { application: MyApplication; program: ProgramRow }[];
  profile: GraduateProfile | null;
  penalties: PenaltyRow[];
  rules: PublicRules;
}

/** /apply: 담기 목록 + (선택) ?program=<id> */
export async function getApplyPage(
  userId: string,
  extraProgramId: string | null,
): Promise<ApplyPageData> {
  const now = Date.now();
  const supabase = await createServerSupabaseClient();
  const nowIso = new Date(now).toISOString();
  const [wishRes, profile, penRes, allAppsRes, rules] = await Promise.all([
    supabase
      .from("wishlists")
      .select("program_id, created_at")
      .eq("graduate_id", userId)
      .order("created_at"),
    readProfile(userId),
    supabase
      .from("penalties")
      .select("id, reason, until, application_id, lifted_at, created_at")
      .eq("graduate_id", userId),
    supabase
      .from("applications")
      .select(`${APPLICATION_COLUMNS}, program:programs(${PROGRAM_COLUMNS})`)
      .eq("graduate_id", userId)
      .in("status", ["submitted", "selected", "confirmed", "waitlisted"]),
    getPublicRules(),
  ]);
  const ids = rows("wishlists", wishRes).map((r) => String(r.program_id));
  if (extraProgramId && !ids.includes(extraProgramId)) ids.push(extraProgramId);

  let programs: ProgramRow[] = [];
  if (ids.length > 0) {
    const progRes = await supabase
      .from("programs")
      .select(PROGRAM_COLUMNS)
      .in("id", ids)
      .neq("status", "cancelled")
      .gt("apply_closes_at", nowIso);
    const byId = new Map(
      rows("programs", progRes).map((r) => [String(r.id), toProgram(r)]),
    );
    programs = ids
      .map((id) => byId.get(id))
      .filter((p): p is ProgramRow => p != null);
  }
  const [stats, mine] = await Promise.all([
    readStats(programs.map((p) => p.id)),
    readMine(
      userId,
      programs.map((p) => p.id),
    ),
  ]);

  const activeSelective = rows("applications", allAppsRes)
    .filter((r) => r.program && typeof r.program === "object")
    .map((r) => ({
      application: toApplication(r),
      program: toProgram(r.program as Row),
    }))
    .filter((i) => i.program.selection_type !== "first_come");

  return {
    cards: toCards(programs, stats, mine, profile, now, await getT()),
    activeSelective,
    profile,
    penalties: rows("penalties", penRes).map(toPenalty),
    rules,
    serverNow: now,
  };
}

export interface ApplicationsPageData {
  serverNow: number;
  items: { application: MyApplication; program: ProgramRow }[];
  penalties: PenaltyRow[];
  appeals: AppealRow[];
  /** 비슷한 프로그램 찾기용: 마감 전 프로그램 */
  openPrograms: Pick<
    ProgramRow,
    "id" | "type" | "job_tags" | "series_id" | "status" | "apply_closes_at"
  >[];
  rules: PublicRules;
}

/** /applications: 내 신청 전부(프로그램과 함께) + 신청 제한 + 이의 신청 */
export async function getMyApplications(
  userId: string,
): Promise<ApplicationsPageData> {
  const now = Date.now();
  const supabase = await createServerSupabaseClient();
  const nowIso = new Date(now).toISOString();
  const [appRes, penRes, appealRes, openRes, rules] = await Promise.all([
    supabase
      .from("applications")
      .select(`${APPLICATION_COLUMNS}, program:programs(${PROGRAM_COLUMNS})`)
      .eq("graduate_id", userId)
      .order("applied_at", { ascending: false }),
    supabase
      .from("penalties")
      .select("id, reason, until, application_id, lifted_at, created_at")
      .eq("graduate_id", userId)
      .order("created_at", { ascending: false }),
    supabase
      .from("appeals")
      .select(
        "id, penalty_id, application_id, reason, file_url, status, answer_reason, answered_at, created_at",
      )
      .eq("graduate_id", userId),
    supabase
      .from("programs")
      .select("id, type, job_tags, series_id, status, apply_closes_at")
      .neq("status", "cancelled")
      .gt("apply_closes_at", nowIso),
    getPublicRules(),
  ]);
  const items = rows("applications", appRes)
    .filter((r) => r.program && typeof r.program === "object")
    .map((r) => ({
      application: toApplication(r),
      program: toProgram(r.program as Row),
    }));
  const openPrograms = rows("programs", openRes).map((r) => ({
    id: String(r.id),
    type: String(r.type),
    job_tags: Array.isArray(r.job_tags) ? (r.job_tags as string[]) : [],
    series_id: str(r.series_id),
    status: String(r.status),
    apply_closes_at: String(r.apply_closes_at),
  }));
  return {
    items,
    penalties: rows("penalties", penRes).map(toPenalty),
    appeals: rows("appeals", appealRes).map(toAppeal),
    openPrograms,
    rules,
    serverNow: now,
  };
}
