"use server";

/**
 * 시스템 메뉴(관리자) 서버 액션: 기능 스위치, 운영 탭(명단 업로드·초대 예약·가입 승인·상담사·학과·재배정·규칙 설정값).
 * 예약 작업 "다시 실행"은 ./actions.ts의 rerunJob을 쓴다.
 *
 * - 권한은 RPC 안에서 is_admin()으로 다시 확인한다. 여기서는 일찍 거절하고 문구를 맞춘다.
 * - service role은 Supabase Auth 관리 API(상담사 초대, 비활성화한 계정의 로그인 막기)에만 쓴다.
 */
import { refresh } from "next/cache";
import { DEGREE } from "@/lib/codes";
import { t, type MessageKey } from "@/lib/i18n";
import type { ActionResult } from "@/lib/staff-ops/errors";
import {
  field,
  guardAction,
  invalidInput,
  rpcFailure,
  uuidField,
} from "@/lib/staff-ops/guard";
import { splitList } from "@/lib/staff-ops/program-form";
import {
  ROSTER_MAX_ROWS,
  parseRosterCsv,
  type RosterColumn,
  type RosterRowError,
} from "@/lib/staff-ops/roster";
import { parseSettingInput } from "@/lib/staff-ops/settings";
import { createServiceRoleClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROSTER_MAX_BYTES = 5 * 1024 * 1024;
/** 비활성화한 계정의 로그인 막기 기간 (Supabase Auth ban_duration). 사실상 무기한 */
const BAN_DURATION = "876000h";

function serviceClientOrNull() {
  try {
    return createServiceRoleClient();
  } catch {
    return null;
  }
}

// ─────────────── 기능 스위치 ───────────────

export async function setFeatureFlagAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const name = field(form, "name");
  const enabled = field(form, "enabled");
  if (!name || name.length > 100 || (enabled !== "true" && enabled !== "false"))
    return invalidInput();
  const { error } = await g.supabase.rpc("set_feature_flag", {
    p_name: name,
    p_enabled: enabled === "true",
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message: t("staff.ops.system.flags.done", {
      name,
      state:
        enabled === "true"
          ? t("staff.ops.system.flags.on")
          : t("staff.ops.system.flags.off"),
    }),
  };
}

// ─────────────── 명단 업로드 ───────────────

export type RosterImportResult = {
  inserted: number;
  updated: number;
  errors: { line: number; studentNo: string; message: string }[];
};

function rowErrorMessage(code: string): string {
  // 구분 칸(재학생) 오류 코드는 확장 X3 문구 파일에 있다
  for (const key of [
    `staff.ops.system.roster.rowErrors.${code}`,
    `staff.students.roster.rowErrors.${code}`,
  ] as MessageKey[]) {
    const msg = t(key);
    if (msg !== key) return msg;
  }
  return code;
}

export async function importRosterAction(
  form: FormData,
): Promise<ActionResult<RosterImportResult>> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return {
      ok: false,
      message: t("staff.ops.system.roster.parseErrors.no_file"),
    };
  }
  if (file.size > ROSTER_MAX_BYTES) {
    return {
      ok: false,
      message: t("staff.ops.system.roster.parseErrors.too_large"),
    };
  }
  const parsed = parseRosterCsv(await file.text());
  if (!parsed.ok) {
    const columns = (parsed.missing ?? [])
      .map((c: RosterColumn) => t(`staff.ops.system.roster.columns.${c}`))
      .join(", ");
    return {
      ok: false,
      message: t(`staff.ops.system.roster.parseErrors.${parsed.error}`, {
        columns,
        max: ROSTER_MAX_ROWS,
      }),
    };
  }
  // import_roster_with_kind = import_roster_rows + 구분 칸(졸업생·재학생, 확장 X3)
  const { data, error } = await g.supabase.rpc("import_roster_with_kind", {
    p_rows: parsed.rows,
  });
  if (error) return rpcFailure(error);
  const result = data as {
    inserted: number;
    updated: number;
    errors: RosterRowError[];
  };
  const errors = (result.errors ?? []).map((e) => ({
    line: parsed.lines[e.row - 1] ?? e.row + 1,
    studentNo: e.student_no ?? t("staff.ops.common.dash"),
    message: rowErrorMessage(e.code),
  }));
  refresh();
  return {
    ok: true,
    message: t("staff.ops.system.roster.uploadDone", {
      inserted: result.inserted,
      updated: result.updated,
      errors: errors.length,
    }),
    data: { inserted: result.inserted, updated: result.updated, errors },
  };
}

// ─────────────── 초대 ───────────────

export type InviteTarget = {
  student_no: string;
  name: string;
  dept: string;
  invite_count: number;
  last_invited_at: string | null;
  round: number;
};

/** 오늘 보낼 차례인 초대 대상 (invite_targets: 열람은 감사 로그에 남는다). 이메일은 화면에 보내지 않는다. */
export async function loadInviteTargetsAction(): Promise<
  ActionResult<InviteTarget[]>
> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const { data, error } = await g.supabase.rpc("invite_targets", {
    p_student_nos: null,
  });
  if (error) return rpcFailure(error);
  const rows = ((data ?? []) as (InviteTarget & { email?: string })[]).map(
    (r) => ({
      student_no: r.student_no,
      name: r.name,
      dept: r.dept,
      invite_count: r.invite_count,
      last_invited_at: r.last_invited_at,
      round: r.round,
    }),
  );
  return { ok: true, data: rows };
}

export async function requestInvitesAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const nos = [
    ...new Set(
      form
        .getAll("student_nos")
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ];
  if (nos.length === 0 || nos.length > 5000) return invalidInput();
  const { data, error } = await g.supabase.rpc("request_invites", {
    p_student_nos: nos,
  });
  if (error) return rpcFailure(error);
  const r = data as { requested: number; skipped: string[] };
  refresh();
  const parts = [
    t("staff.ops.system.roster.scheduleDone", { count: r.requested }),
  ];
  if (r.skipped.length > 0)
    parts.push(
      t("staff.ops.system.roster.scheduleSkipped", { count: r.skipped.length }),
    );
  return { ok: true, message: parts.join(" ") };
}

// ─────────────── 가입 승인 ───────────────

export async function approveRegistrationAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const graduateId = uuidField(form, "graduate_id");
  const decision = field(form, "decision");
  if (!graduateId || (decision !== "approved" && decision !== "rejected"))
    return invalidInput();
  let profile: Record<string, string> | null = null;
  if (decision === "approved") {
    const dept = field(form, "dept");
    const degree = field(form, "degree");
    const gradDate = field(form, "grad_date");
    if (
      (degree && !DEGREE.isCode(degree)) ||
      (gradDate && !/^\d{4}-\d{2}-\d{2}$/.test(gradDate))
    )
      return invalidInput();
    profile = {};
    if (dept) profile.dept = dept;
    if (degree) profile.degree = degree;
    if (gradDate) profile.grad_date = gradDate;
  }
  const { error } = await g.supabase.rpc("approve_registration", {
    p_graduate_id: graduateId,
    p_decision: decision,
    p_profile: profile,
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message:
      decision === "approved"
        ? t("staff.ops.system.registrations.approved")
        : t("staff.ops.system.registrations.rejected"),
  };
}

// ─────────────── 상담사·학과 ───────────────

export async function inviteCounselorAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const email = field(form, "email").toLowerCase();
  const name = field(form, "name");
  const depts = splitList(field(form, "depts"));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || name.length > 100)
    return invalidInput();

  // 이미 가입한 계정이면 초대 메일 없이 상담사로 지정한다
  const { data: existing, error: findError } = await g.supabase
    .from("users")
    .select("id")
    .eq("email", email)
    .maybeSingle<{ id: string }>();
  if (findError) return rpcFailure(findError);

  let userId = existing?.id ?? null;
  if (!userId) {
    const admin = serviceClientOrNull();
    if (!admin)
      return {
        ok: false,
        message: t("staff.ops.system.counselors.inviteUnavailable"),
      };
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
      data: name ? { name } : undefined,
    });
    if (error || !data.user)
      return { ok: false, message: t("staff.ops.errors.unknown") };
    userId = data.user.id;
  }

  const { data: result, error } = await g.supabase.rpc("upsert_counselor", {
    p_user_id: userId,
    p_depts: depts,
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message: t("staff.ops.system.counselors.inviteDone", {
      assigned:
        (result as { assigned_graduates?: number } | null)
          ?.assigned_graduates ?? 0,
    }),
  };
}

/** 담당 학과 지정. 비활성 상담사에게 쓰면 다시 켜진다(upsert_counselor) — 로그인 막기도 푼다. */
export async function setCounselorDeptsAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const userId = uuidField(form, "user_id");
  if (!userId) return invalidInput();
  const depts = splitList(field(form, "depts"));
  const reactivate = field(form, "reactivate") === "true";
  const { data, error } = await g.supabase.rpc("upsert_counselor", {
    p_user_id: userId,
    p_depts: depts,
  });
  if (error) return rpcFailure(error);
  if (reactivate) {
    await serviceClientOrNull()?.auth.admin.updateUserById(userId, {
      ban_duration: "none",
    });
  }
  refresh();
  return {
    ok: true,
    message: t("staff.ops.system.counselors.deptsSaved", {
      assigned:
        (data as { assigned_graduates?: number } | null)?.assigned_graduates ??
        0,
    }),
  };
}

export async function deactivateUserAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const userId = uuidField(form, "user_id");
  if (!userId) return invalidInput();
  const { data, error } = await g.supabase.rpc("deactivate_user", {
    p_user_id: userId,
  });
  if (error) return rpcFailure(error);
  // 설계서: 비활성화하면 그 계정의 세션이 바로 끝난다. 로그인(토큰 갱신)을 막는다.
  // DB 권한 도우미는 이미 is_active = false로 모든 권한을 끊었다. 관리 키가 없으면 이 단계만 건너뛴다.
  await serviceClientOrNull()?.auth.admin.updateUserById(userId, {
    ban_duration: BAN_DURATION,
  });
  const r = data as {
    cancelled_sessions?: number;
    pending_reassignment?: number;
  } | null;
  refresh();
  return {
    ok: true,
    message: t("staff.ops.system.counselors.deactivated", {
      cancelled: r?.cancelled_sessions ?? 0,
      pending: r?.pending_reassignment ?? 0,
    }),
  };
}

export async function upsertDepartmentAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const dept = field(form, "dept");
  const counselor = field(form, "counselor_id");
  if (!dept || dept.length > 100 || (counselor && !UUID.test(counselor)))
    return invalidInput();
  const { data, error } = await g.supabase.rpc("upsert_department", {
    p_dept: dept,
    p_default_counselor_id: counselor || null,
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message: t("staff.ops.system.counselors.deptSaved", {
      assigned:
        (data as { assigned_graduates?: number } | null)?.assigned_graduates ??
        0,
    }),
  };
}

/** 재배정: 값은 "졸업생id|지금 담당id(없으면 빈칸)". 지금 담당별로 묶어 reassign_graduates를 부른다. */
export async function reassignGraduatesAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const toId = uuidField(form, "to_id");
  if (!toId) return invalidInput();
  const groups = new Map<string, string[]>();
  for (const v of form.getAll("pick")) {
    if (typeof v !== "string") continue;
    const [gid, from = ""] = v.split("|");
    if (!UUID.test(gid) || (from && !UUID.test(from))) return invalidInput();
    groups.set(from, [...(groups.get(from) ?? []), gid]);
  }
  if (groups.size === 0) return invalidInput();
  let moved = 0;
  for (const [from, ids] of groups) {
    if (from === toId) continue;
    const { data, error } = await g.supabase.rpc("reassign_graduates", {
      p_from_id: from || null,
      p_to_id: toId,
      p_graduate_ids: ids,
    });
    if (error) return rpcFailure(error);
    moved += (data as { moved?: number } | null)?.moved ?? 0;
  }
  refresh();
  return {
    ok: true,
    message: t("staff.ops.system.counselors.reassigned", { moved }),
  };
}

// ─────────────── 규칙 설정값 ───────────────

export async function updateSettingAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const key = field(form, "key");
  if (!key || key.length > 100) return invalidInput();
  const { data: row, error: readError } = await g.supabase
    .from("settings")
    .select("value")
    .eq("key", key)
    .maybeSingle<{ value: unknown }>();
  if (readError) return rpcFailure(readError);
  if (!row)
    return {
      ok: false,
      message: t("staff.ops.errors.invalid_input_unknown_key"),
    };

  const parsed = parseSettingInput(row.value, form, key);
  if (!parsed.ok) {
    const message = t(`staff.ops.system.settings.errors.${parsed.error}`);
    return {
      ok: false,
      message: parsed.field
        ? t("staff.ops.system.settings.fieldError", {
            field: parsed.field,
            message,
          })
        : message,
    };
  }
  const { data, error } = await g.supabase.rpc("update_setting", {
    p_key: key,
    p_value: parsed.value,
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message: (data as { changed?: boolean } | null)?.changed
      ? t("staff.ops.system.settings.saved")
      : t("staff.ops.common.noChange"),
  };
}
