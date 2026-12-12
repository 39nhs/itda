import "server-only";

/**
 * 확장 X7 스터디·동료 그룹, 동기부여 장치의 DB 읽기.
 *
 * - 요청한 사용자의 세션으로 RPC를 부른다. 권한과 공개 범위(닉네임·학과·졸업연도)는 RPC 안에서 정한다. service role은 쓰지 않는다.
 * - cookies()를 읽으므로 부르는 컴포넌트는 <Suspense> 안에 둔다 (cacheComponents).
 */
import { z } from "zod";
import {
  DEFAULT_CHEER_MAX,
  DEFAULT_GOAL_MAX,
  DEFAULT_SIZE_RANGE,
  cheerContextSchema,
  communityErrorCode,
  groupDetailSchema,
  groupSummarySchema,
  parseWith,
  progressSchema,
  staffGroupSchema,
  type CheerContext,
  type CommunityErrorCode,
  type GoalWeek,
  type GroupDetail,
  type GroupKind,
  type GroupSummary,
  type Progress,
  type StaffGroup,
} from "@/lib/community";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export class CommunityDataError extends Error {
  constructor(
    readonly code: CommunityErrorCode,
    readonly source: string,
  ) {
    super(`${source}: ${code}`);
    this.name = "CommunityDataError";
  }
}

async function call<T>(
  fn: string,
  args: Record<string, unknown> | undefined,
  parse: (raw: unknown) => T,
): Promise<T> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new CommunityDataError(communityErrorCode(error), fn);
  return parse(data);
}

const summaries = z.array(groupSummarySchema);

export function getMyGroups(): Promise<GroupSummary[]> {
  return call("my_study_groups", undefined, (d) => parseWith(summaries, d));
}

export function listGroups(kind: GroupKind | null): Promise<GroupSummary[]> {
  return call("list_study_groups", { p_kind: kind }, (d) =>
    parseWith(summaries, d),
  );
}

export function suggestGroups(): Promise<GroupSummary[]> {
  return call("suggest_study_groups", {}, (d) => parseWith(summaries, d));
}

export function getGroupDetail(id: string): Promise<GroupDetail> {
  return call("study_group_detail", { p_group_id: id }, (d) =>
    parseWith(groupDetailSchema, d),
  );
}

export function getStaffGroups(): Promise<StaffGroup[]> {
  return call("staff_study_groups", undefined, (d) =>
    parseWith(z.array(staffGroupSchema), d),
  );
}

/** 내 진행. 홈은 타임라인 없이(0) 부른다 */
export function getMyProgress(timelineLimit = 50): Promise<Progress> {
  return call("my_progress", { p_timeline_limit: timelineLimit }, (d) =>
    parseWith(progressSchema, d),
  );
}

export function getCurrentGoals(): Promise<GoalWeek | null> {
  return getMyProgress(0).then((p) => p.current_goals);
}

export function getCheerContext(graduateId: string): Promise<CheerContext> {
  return call("staff_cheer_context", { p_graduate_id: graduateId }, (d) =>
    parseWith(cheerContextSchema, d),
  );
}

export type CommunityLimits = {
  groupMinSize: number;
  groupMaxSize: number;
  maxGroups: number;
  dormantWeeks: number;
  weeklyGoalMax: number;
  cheerMaxLength: number;
};

const DEFAULT_LIMITS: CommunityLimits = {
  groupMinSize: DEFAULT_SIZE_RANGE.min,
  groupMaxSize: DEFAULT_SIZE_RANGE.max,
  maxGroups: 3,
  dormantWeeks: 4,
  weeklyGoalMax: DEFAULT_GOAL_MAX,
  cheerMaxLength: DEFAULT_CHEER_MAX,
};

const positive = (v: unknown, fallback: number) =>
  typeof v === "number" && Number.isInteger(v) && v > 0 ? v : fallback;

/** 규칙 숫자 (settings, community_limits RPC). 읽지 못하면 settings 기본값과 같은 값 */
export async function getCommunityLimits(): Promise<CommunityLimits> {
  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc("community_limits");
    if (error || !data || typeof data !== "object") return DEFAULT_LIMITS;
    const d = data as Record<string, unknown>;
    const limits: CommunityLimits = {
      groupMinSize: positive(d.group_min_size, DEFAULT_LIMITS.groupMinSize),
      groupMaxSize: positive(d.group_max_size, DEFAULT_LIMITS.groupMaxSize),
      maxGroups: positive(d.max_groups_per_graduate, DEFAULT_LIMITS.maxGroups),
      dormantWeeks: positive(d.dormant_weeks, DEFAULT_LIMITS.dormantWeeks),
      weeklyGoalMax: positive(d.weekly_goal_max, DEFAULT_LIMITS.weeklyGoalMax),
      cheerMaxLength: positive(
        d.cheer_max_length,
        DEFAULT_LIMITS.cheerMaxLength,
      ),
    };
    if (limits.groupMinSize > limits.groupMaxSize) {
      limits.groupMinSize = DEFAULT_LIMITS.groupMinSize;
      limits.groupMaxSize = DEFAULT_LIMITS.groupMaxSize;
    }
    return limits;
  } catch {
    return DEFAULT_LIMITS;
  }
}
