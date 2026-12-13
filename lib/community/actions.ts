"use server";

/**
 * 스터디·동료 그룹, 동기부여 장치 서버 액션. 상태 변경은 모두 RPC로 하고, 같은 요청을 두 번 보내도 결과가 같다.
 * 입력 모양만 여기서 보고, 값 검사·권한은 RPC가 다시 한다.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  CHEER_OCCASIONS,
  GROUP_KINDS,
  GROUP_REGIONS,
  GROUP_VISIBILITIES,
  LIMITS,
  communityErrorCode,
  goalWeekSchema,
  normalizeGoalSelection,
  type GoalWeek,
} from "./index";
import { communityErrorMessage } from "./messages";

export type CommunityActionResult<T = null> =
  { ok: true; message: string; data: T } | { ok: false; message: string };

const invalid = (): { ok: false; message: string } => ({
  ok: false,
  message: t("graduate.community.errors.invalid_input"),
});

async function graduateClient() {
  await requireRole(["graduate"], "/groups");
  return createServerSupabaseClient();
}

const profileSchema = z.object({
  nickname: z.string().trim().max(LIMITS.nicknameMax).optional().default(""),
  showDept: z.boolean().optional().default(false),
  showGradYear: z.boolean().optional().default(false),
});
export type ProfileInput = z.input<typeof profileSchema>;

function profilePayload(p: z.output<typeof profileSchema>) {
  return {
    nickname: p.nickname === "" ? null : p.nickname,
    show_dept: p.showDept,
    show_grad_year: p.showGradYear,
  };
}

// ───────────── 그룹 ─────────────

const createSchema = z.object({
  requestId: z.uuid(),
  name: z.string().trim().min(LIMITS.groupNameMin).max(LIMITS.groupNameMax),
  kind: z.enum(GROUP_KINDS),
  visibility: z.enum(GROUP_VISIBILITIES),
  capacity: z.number().int().positive(),
  jobTag: z
    .string()
    .regex(/^[a-z_]{0,40}$/)
    .optional()
    .default(""),
  region: z
    .union([z.enum(GROUP_REGIONS), z.literal("")])
    .optional()
    .default(""),
  description: z
    .string()
    .trim()
    .max(LIMITS.descriptionMax)
    .optional()
    .default(""),
  messengerUrl: z
    .string()
    .trim()
    .max(LIMITS.messengerUrlMax)
    .optional()
    .default(""),
  profile: profileSchema
    .optional()
    .default({ nickname: "", showDept: false, showGradYear: false }),
});
export type CreateGroupInput = z.input<typeof createSchema>;

export async function createGroupAction(
  input: CreateGroupInput,
): Promise<CommunityActionResult<{ id: string }>> {
  const supabase = await graduateClient();
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    const map: Record<string, string> = {
      name: "name",
      capacity: "capacity",
      messengerUrl: "messenger_url",
      description: "description",
      profile: "nickname",
    };
    return {
      ok: false,
      message: communityErrorMessage({
        message: "invalid_input",
        details: map[field] ?? "",
      }),
    };
  }
  const d = parsed.data;
  const { data, error } = await supabase.rpc("create_study_group", {
    p_data: {
      id: d.requestId,
      name: d.name,
      kind: d.kind,
      visibility: d.visibility,
      capacity: d.capacity,
      job_tag: d.jobTag || null,
      region: d.region || null,
      description: d.description || null,
      messenger_url: d.messengerUrl || null,
      profile: profilePayload(d.profile),
    },
  });
  if (error) return { ok: false, message: communityErrorMessage(error) };
  return {
    ok: true,
    message: t("graduate.community.groups.create.done"),
    data: { id: String((data as { id: string }).id) },
  };
}

const groupIdSchema = z.uuid();

export async function joinGroupAction(
  groupId: string,
  profile: ProfileInput,
): Promise<CommunityActionResult<{ status: string }>> {
  const supabase = await graduateClient();
  const id = groupIdSchema.safeParse(groupId);
  const p = profileSchema.safeParse(profile);
  if (!id.success) return invalid();
  if (!p.success)
    return {
      ok: false,
      message: communityErrorMessage({
        message: "invalid_input",
        details: "nickname",
      }),
    };
  const { data, error } = await supabase.rpc("join_study_group", {
    p_group_id: id.data,
    p_profile: profilePayload(p.data),
  });
  if (error) return { ok: false, message: communityErrorMessage(error) };
  const status = String((data as { my_status: string }).my_status);
  refresh();
  return {
    ok: true,
    message:
      status === "pending"
        ? t("graduate.community.groups.join.requested")
        : t("graduate.community.groups.join.joined"),
    data: { status },
  };
}

export async function decideJoinAction(
  groupId: string,
  graduateId: string,
  approve: boolean,
): Promise<CommunityActionResult> {
  const supabase = await graduateClient();
  const g = groupIdSchema.safeParse(groupId);
  const m = groupIdSchema.safeParse(graduateId);
  if (!g.success || !m.success) return invalid();
  const { error } = await supabase.rpc("decide_study_join", {
    p_group_id: g.data,
    p_graduate_id: m.data,
    p_approve: approve === true,
  });
  if (error) return { ok: false, message: communityErrorMessage(error) };
  refresh();
  return {
    ok: true,
    message: approve
      ? t("graduate.community.groups.pending.approved")
      : t("graduate.community.groups.pending.declined"),
    data: null,
  };
}

export async function leaveGroupAction(
  groupId: string,
): Promise<CommunityActionResult> {
  const supabase = await graduateClient();
  const g = groupIdSchema.safeParse(groupId);
  if (!g.success) return invalid();
  const { error } = await supabase.rpc("leave_study_group", {
    p_group_id: g.data,
  });
  if (error) return { ok: false, message: communityErrorMessage(error) };
  refresh();
  return {
    ok: true,
    message: t("graduate.community.groups.leave.done"),
    data: null,
  };
}

export async function updateProfileAction(
  groupId: string,
  profile: ProfileInput,
): Promise<CommunityActionResult> {
  const supabase = await graduateClient();
  const g = groupIdSchema.safeParse(groupId);
  const p = profileSchema.safeParse(profile);
  if (!g.success) return invalid();
  if (!p.success)
    return {
      ok: false,
      message: communityErrorMessage({
        message: "invalid_input",
        details: "nickname",
      }),
    };
  const { error } = await supabase.rpc("update_study_profile", {
    p_group_id: g.data,
    p_profile: profilePayload(p.data),
  });
  if (error) return { ok: false, message: communityErrorMessage(error) };
  refresh();
  return {
    ok: true,
    message: t("graduate.community.groups.profile.saved"),
    data: null,
  };
}

export async function checkInGroupAction(
  groupId: string,
  progress: string,
): Promise<CommunityActionResult> {
  const supabase = await graduateClient();
  const g = groupIdSchema.safeParse(groupId);
  if (!g.success) return invalid();
  const text = typeof progress === "string" ? progress.trim() : "";
  if (text.length > LIMITS.progressMax)
    return {
      ok: false,
      message: communityErrorMessage({
        message: "invalid_input",
        details: "progress",
      }),
    };
  const { error } = await supabase.rpc("check_in_study_group", {
    p_group_id: g.data,
    p_progress: text === "" ? null : text,
  });
  if (error) return { ok: false, message: communityErrorMessage(error) };
  refresh();
  return {
    ok: true,
    message: t("graduate.community.groups.checkin.done"),
    data: null,
  };
}

export async function voteGroupAction(
  groupId: string,
  choice: "keep" | "disband",
): Promise<CommunityActionResult> {
  const supabase = await graduateClient();
  const g = groupIdSchema.safeParse(groupId);
  if (!g.success || (choice !== "keep" && choice !== "disband"))
    return invalid();
  const { error } = await supabase.rpc("vote_study_group", {
    p_group_id: g.data,
    p_choice: choice,
  });
  if (error) return { ok: false, message: communityErrorMessage(error) };
  refresh();
  return {
    ok: true,
    message:
      choice === "keep"
        ? t("graduate.community.groups.dormant.kept")
        : t("graduate.community.groups.dormant.voted"),
    data: null,
  };
}

// ───────────── 이번 주 할 일 ─────────────

/** 체크인 완료 화면이 이번 주 할 일과 최대 개수를 받는다. 실패하면 null (체크인 결과 화면은 그대로) */
export async function loadWeeklyGoalsAction(): Promise<{
  current: GoalWeek | null;
  max: number;
} | null> {
  if (!isSupabaseConfigured()) return null;
  await requireRole(["graduate"], "/checkin");
  const supabase = await createServerSupabaseClient();
  const [progress, limits] = await Promise.all([
    supabase.rpc("my_progress", { p_timeline_limit: 0 }),
    supabase.rpc("community_limits"),
  ]);
  if (progress.error) return null;
  const current = goalWeekSchema
    .nullable()
    .safeParse(
      (progress.data as { current_goals?: unknown })?.current_goals ?? null,
    );
  const max = Number(
    (limits.data as { weekly_goal_max?: unknown } | null)?.weekly_goal_max,
  );
  return {
    current: current.success ? current.data : null,
    max: Number.isInteger(max) && max > 0 ? max : 3,
  };
}

export async function setWeeklyGoalsAction(input: {
  codes: string[];
  custom: string;
  max: number;
}): Promise<CommunityActionResult<GoalWeek | null>> {
  await requireRole(["graduate"], "/checkin");
  const max = Number.isInteger(input.max) && input.max > 0 ? input.max : 3;
  const sel = normalizeGoalSelection(
    Array.isArray(input.codes) ? input.codes.map(String) : [],
    typeof input.custom === "string" ? input.custom : "",
    max,
  );
  if (!sel.ok)
    return {
      ok: false,
      message: communityErrorMessage(
        { message: "invalid_input", details: sel.field },
        max,
      ),
    };
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("set_weekly_goals", {
    p_codes: sel.value.codes,
    p_custom: sel.value.custom,
  });
  if (error) return { ok: false, message: communityErrorMessage(error, max) };
  const week = goalWeekSchema.nullable().safeParse(data);
  refresh();
  return {
    ok: true,
    message: t("graduate.community.goals.saved"),
    data: week.success ? week.data : null,
  };
}

export async function checkWeeklyGoalsAction(input: {
  weekStart: string;
  done: string[];
}): Promise<CommunityActionResult> {
  await requireRole(["graduate"], "/home");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.weekStart ?? "")) return invalid();
  const done = Array.isArray(input.done)
    ? input.done.map(String).slice(0, 10)
    : [];
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("check_weekly_goals", {
    p_week_start: input.weekStart,
    p_done: done,
  });
  if (error) return { ok: false, message: communityErrorMessage(error) };
  refresh();
  return {
    ok: true,
    message: t("graduate.community.goals.check.done"),
    data: null,
  };
}

// ───────────── 응원 메시지 (상담사) ─────────────

const cheerSchema = z.object({
  graduateId: z.uuid(),
  occasion: z.enum(CHEER_OCCASIONS),
  applicationId: z.uuid().nullable().optional().default(null),
  body: z.string().trim().min(1),
});

export async function sendCheerAction(input: {
  graduateId: string;
  occasion: string;
  applicationId?: string | null;
  body: string;
  max: number;
}): Promise<CommunityActionResult<{ duplicate: boolean }>> {
  await requireRole(["counselor", "admin"], "/staff/dashboard");
  const max = Number.isInteger(input.max) && input.max > 0 ? input.max : 200;
  const parsed = cheerSchema.safeParse(input);
  if (!parsed.success || parsed.data.body.length > max)
    return {
      ok: false,
      message: t("staff.community.cheer.errors.invalid_input", { max }),
    };
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("send_cheer_message", {
    p_graduate_id: parsed.data.graduateId,
    p_occasion: parsed.data.occasion,
    p_body: parsed.data.body,
    p_application_id: parsed.data.applicationId,
  });
  if (error) {
    const code = communityErrorCode(error);
    const message =
      code === "forbidden"
        ? t("staff.community.cheer.errors.forbidden")
        : code === "not_eligible"
          ? t("staff.community.cheer.errors.not_eligible")
          : code === "invalid_input"
            ? t("staff.community.cheer.errors.invalid_input", { max })
            : t("staff.community.cheer.errors.unknown");
    return { ok: false, message };
  }
  const duplicate = Boolean((data as { duplicate?: boolean }).duplicate);
  refresh();
  return {
    ok: true,
    message: duplicate
      ? t("staff.community.cheer.duplicate")
      : t("staff.community.cheer.sent"),
    data: { duplicate },
  };
}
