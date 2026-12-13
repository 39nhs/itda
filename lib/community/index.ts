/**
 * 확장 X7 스터디·동료 그룹, 동기부여 장치 (설계서 "스터디·동료 그룹", "동기부여 장치").
 * 화면과 서버 액션이 함께 쓰는 코드표·순수 함수·RPC 결과 해석. DB 쪽은 supabase/migrations/20261218002000_ext_community.sql.
 *
 * 동기부여 장치는 작은 행동을 이어 가게 돕는 데만 쓴다. 다른 졸업생과 비교하는 값(순위, 학과별 비교, 평균)과
 * 미취업 기간은 여기서 만들지 않고, 연속 기록이 끊겼다는 안내도 하지 않는다 (tests/unit/ext-community.test.ts).
 *
 * TODO(설계서 검토 항목): 그룹 출석을 위험도 "최근 활동"으로 인정해 체크인 무응답 가점(+2)을 빼 줄지 정해지면
 * lib/scoring의 위험도 규칙과 DB compute_risk 계열을 함께 고친다. 지금은 반영하지 않는다.
 */
import { z } from "zod";

// ───────────── 코드표 (DB check 제약과 같다) ─────────────

/** 그룹 유형: 직무 스터디(예: 공기업 NCS), 면접 스터디, 자격증 스터디, 근황 나눔 */
export const GROUP_KINDS = [
  "job_study",
  "interview_study",
  "cert_study",
  "life_share",
] as const;
export type GroupKind = (typeof GROUP_KINDS)[number];

export const GROUP_VISIBILITIES = ["public", "private"] as const;
export type GroupVisibility = (typeof GROUP_VISIBILITIES)[number];

/** 그룹 지역 (임의): 체크인 희망 지역 코드 + 온라인 */
export const GROUP_REGIONS = [
  "daegu_gyeongbuk",
  "capital",
  "other",
  "online",
] as const;
export type GroupRegion = (typeof GROUP_REGIONS)[number];

export type GroupStatus = "active" | "dormant" | "disbanded";
export type MemberStatus = "pending" | "active" | "declined" | "left";

/** 이번 주 할 일 선택지 (설계서 예: 공고 3개 보기, 자소서 1개 쓰기. 나머지는 임의) */
export const GOAL_CODES = [
  "view_postings",
  "write_essay",
  "update_resume",
  "apply_one",
  "practice_interview",
  "browse_programs",
  "study_plan",
  "take_rest",
] as const;
export type GoalPresetCode = (typeof GOAL_CODES)[number];
export type GoalCode = GoalPresetCode | "custom";

/** 배지는 4개만 (설계서 "첫 체크인, 첫 신청, 첫 상담, 첫 수료 4개만") */
export const BADGE_CODES = [
  "first_checkin",
  "first_application",
  "first_counseling",
  "first_completion",
] as const;
export type BadgeCode = (typeof BADGE_CODES)[number];

export const CHEER_OCCASIONS = ["completion", "interview"] as const;
export type CheerOccasion = (typeof CHEER_OCCASIONS)[number];

/** 글자 수 한도 (DB check 제약과 같음. 이름 2~40·설명 300·닉네임 20·한 줄 100·직접 쓴 할 일 40은 임의) */
export const LIMITS = {
  groupNameMin: 2,
  groupNameMax: 40,
  descriptionMax: 300,
  messengerUrlMax: 300,
  nicknameMax: 20,
  progressMax: 100,
  customGoalMax: 40,
} as const;

/** 설정값을 못 읽었을 때 쓰는 기본값 (settings 행과 같음) */
export const DEFAULT_SIZE_RANGE = { min: 4, max: 6 } as const;
export const DEFAULT_GOAL_MAX = 3;
export const DEFAULT_CHEER_MAX = 200;

export function isGroupKind(v: unknown): v is GroupKind {
  return (
    typeof v === "string" && (GROUP_KINDS as readonly string[]).includes(v)
  );
}

export function isGoalPresetCode(v: unknown): v is GoalPresetCode {
  return typeof v === "string" && (GOAL_CODES as readonly string[]).includes(v);
}

/** 정원 선택지: 최소~최대 */
export function capacityOptions(range: { min: number; max: number }): number[] {
  const min = Math.max(1, Math.floor(range.min));
  const max = Math.max(min, Math.floor(range.max));
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

// ───────────── 연속 체크인 ─────────────

/** "2026-12" → 월 번호 (연*12 + 월-1) */
function monthIndex(key: string): number | null {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return Number(m[1]) * 12 + month - 1;
}

/** 한국 시간 기준 그 달의 "YYYY-MM" */
export function kstMonthKey(now: Date): string {
  const kst = new Date(now.getTime() + 9 * 3_600_000);
  return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * 체크인을 거르지 않은 달 수 (설계서 "연속 체크인").
 * 이번 달에 체크인이 있으면 이번 달부터, 아직 없으면 지난달부터 거꾸로 센다
 * (이번 달이 끝나기 전에는 "거른 달"로 보지 않는다). 끊겼다는 표시는 하지 않으므로 0이면 화면에 아무것도 보이지 않는다.
 */
export function checkinStreakMonths(
  months: readonly string[],
  now: Date,
): number {
  const have = new Set<number>();
  for (const key of months) {
    const i = monthIndex(key);
    if (i !== null) have.add(i);
  }
  const current = monthIndex(kstMonthKey(now));
  if (current === null) return 0;
  let cursor = have.has(current) ? current : current - 1;
  let n = 0;
  while (have.has(cursor)) {
    n += 1;
    cursor -= 1;
  }
  return n;
}

// ───────────── 주간 목표 입력 ─────────────

export type GoalSelection = { codes: GoalCode[]; custom: string | null };

export type GoalSelectionResult =
  | { ok: true; value: GoalSelection }
  | { ok: false; field: "count" | "code" | "custom" };

/** 이번 주 할 일 고르기 검사 (DB set_weekly_goals와 같은 규칙). 직접 쓴 할 일이 있으면 custom을 더한다. */
export function normalizeGoalSelection(
  codes: readonly string[],
  custom: string | null | undefined,
  max: number,
): GoalSelectionResult {
  const text = (custom ?? "").trim();
  const presets = [...new Set(codes.filter((c) => c !== "custom"))];
  if (presets.some((c) => !isGoalPresetCode(c)))
    return { ok: false, field: "code" };
  if (text.length > LIMITS.customGoalMax) return { ok: false, field: "custom" };
  const all: GoalCode[] = [...(presets as GoalPresetCode[])];
  if (text !== "") all.push("custom");
  if (all.length < 1 || all.length > max) return { ok: false, field: "count" };
  return { ok: true, value: { codes: all, custom: text === "" ? null : text } };
}

// ───────────── RPC 결과 해석 ─────────────

const nullableString = z
  .string()
  .nullable()
  .optional()
  .transform((v) => v ?? null);
const nullableNumber = z
  .number()
  .nullable()
  .optional()
  .transform((v) => v ?? null);

export const groupSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(GROUP_KINDS),
  visibility: z.enum(GROUP_VISIBILITIES),
  capacity: z.number(),
  member_count: z.number(),
  job_tag: nullableString,
  region: nullableString,
  description: nullableString,
  status: z.enum(["active", "dormant", "disbanded"]),
  is_owner: z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? false),
  my_status: z
    .enum(["pending", "active", "declined", "left"])
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  attended_this_week: z.boolean().optional().default(false),
  created_at: z.string(),
  reasons: z.array(z.enum(["job", "region"])).optional(),
});
export type GroupSummary = z.output<typeof groupSummarySchema>;

const memberCardSchema = z.object({
  display_name: z.string(),
  nickname: z.boolean().optional().default(false),
  dept: nullableString,
  grad_year: nullableNumber,
});

export const groupDetailSchema = groupSummarySchema.extend({
  week_start: z.string(),
  dormant_at: nullableString,
  can_manage: z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? false),
  my_profile: z
    .object({
      nickname: nullableString,
      show_dept: z.boolean(),
      show_grad_year: z.boolean(),
    })
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  my_vote: nullableString,
  messenger_url: nullableString,
  members: z
    .array(
      memberCardSchema.extend({
        is_owner: z.boolean(),
        is_me: z.boolean(),
        attended_this_week: z.boolean(),
      }),
    )
    .optional(),
  weeks: z
    .array(
      z.object({
        week_start: z.string(),
        entries: z.array(
          z.object({
            display_name: z.string(),
            is_me: z.boolean(),
            progress: nullableString,
          }),
        ),
      }),
    )
    .optional(),
  disband_votes: z.number().optional(),
  pending: z
    .array(
      memberCardSchema.extend({
        graduate_id: z.string(),
        requested_at: z.string(),
      }),
    )
    .nullable()
    .optional(),
});
export type GroupDetail = z.output<typeof groupDetailSchema>;

export const staffGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(GROUP_KINDS),
  visibility: z.enum(GROUP_VISIBILITIES),
  status: z.enum(["active", "dormant", "disbanded"]),
  capacity: z.number(),
  member_count: z.number(),
  pending_count: z.number(),
  attendance_4w: z.number(),
  attendance_total: z.number(),
  last_attendance_at: nullableString,
  created_at: z.string(),
  dormant_at: nullableString,
  disbanded_at: nullableString,
});
export type StaffGroup = z.output<typeof staffGroupSchema>;

const goalSchema = z.object({
  code: z.string(),
  custom_text: nullableString,
  done: z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? null),
});

export const goalWeekSchema = z.object({
  week_start: z.string(),
  checked_at: nullableString,
  goals: z.array(goalSchema),
});
export type GoalWeek = z.output<typeof goalWeekSchema>;

export const timelineItemSchema = z.object({
  kind: z.enum(["checkin", "application", "counseling", "review"]),
  at: z.string(),
  status: nullableString,
  title: nullableString,
});
export type TimelineItem = z.output<typeof timelineItemSchema>;

export const progressSchema = z.object({
  week_start: z.string(),
  checkin_months: z.array(z.string()),
  badges: z.array(
    z.object({ code: z.enum(BADGE_CODES), earned_at: nullableString }),
  ),
  current_goals: goalWeekSchema.nullable(),
  pending_check: goalWeekSchema.nullable(),
  timeline: z.array(timelineItemSchema),
  cheers: z.array(
    z.object({
      id: z.string(),
      occasion: z.enum(CHEER_OCCASIONS),
      body: z.string(),
      counselor_name: nullableString,
      created_at: z.string(),
    }),
  ),
});
export type Progress = z.output<typeof progressSchema>;

export const cheerContextSchema = z.object({
  max_length: z.number(),
  completions: z.array(
    z.object({
      application_id: z.string(),
      program_title: z.string(),
      cheered: z.boolean(),
    }),
  ),
  interviewing: z.boolean(),
  interview_cheered_today: z.boolean(),
  recent: z.array(
    z.object({
      occasion: z.enum(CHEER_OCCASIONS),
      body: z.string(),
      created_at: z.string(),
    }),
  ),
});
export type CheerContext = z.output<typeof cheerContextSchema>;

/** RPC 결과를 스키마로 읽는다. 모양이 다르면 오류 (화면은 불러오기 실패 안내) */
export function parseWith<T extends z.ZodType>(
  schema: T,
  data: unknown,
): z.output<T> {
  const r = schema.safeParse(data);
  if (!r.success)
    throw new Error(
      `community: unexpected rpc shape (${r.error.issues[0]?.path.join(".")})`,
    );
  return r.data;
}

/** 받은 배지 수 (화면 "배지 n개 중 m개") */
export function earnedBadges(p: Pick<Progress, "badges">): BadgeCode[] {
  return p.badges.filter((b) => b.earned_at !== null).map((b) => b.code);
}

/** 홈에 응원 메시지를 보여 줄지: 받은 지 14일 안의 가장 최근 것 (14일은 임의 값) */
export const CHEER_HOME_DAYS = 14;
export function recentCheer<T extends { created_at: string }>(
  cheers: readonly T[],
  now: Date,
): T | null {
  const limit = now.getTime() - CHEER_HOME_DAYS * 86_400_000;
  const latest = cheers[0];
  if (!latest) return null;
  return new Date(latest.created_at).getTime() >= limit ? latest : null;
}

// ───────────── 오류 코드 → 문구 키 ─────────────

export const COMMUNITY_ERROR_CODES = [
  "not_authenticated",
  "forbidden",
  "not_registered",
  "invalid_input",
  "not_found",
  "group_full",
  "group_closed",
  "group_limit",
  "not_member",
  "not_owner",
  "not_dormant",
  "not_eligible",
  "invalid_state",
] as const;
export type CommunityErrorCode =
  (typeof COMMUNITY_ERROR_CODES)[number] | "unknown";

/** PostgrestError 같은 값에서 오류 코드만 */
export function communityErrorCode(error: unknown): CommunityErrorCode {
  const message =
    error && typeof error === "object"
      ? (error as { message?: unknown }).message
      : undefined;
  if (typeof message !== "string") return "unknown";
  const code = message.trim();
  return (COMMUNITY_ERROR_CODES as readonly string[]).includes(code)
    ? (code as CommunityErrorCode)
    : "unknown";
}
