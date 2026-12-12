"use server";

/**
 * 프로그램·공고 관리 서버 액션 (관리자). RPC: upsert_program, pause_program, cancel_program, clone_program,
 * set_program_operators, upsert_job_posting. 운영 규칙(오픈 7일 전 등록, 선발형 30분 간격)은 DB가 검사한다.
 */
import { refresh } from "next/cache";
import { ITEM_REGION, JOB_CATEGORY } from "@/lib/codes";
import { t, type MessageKey } from "@/lib/i18n";
import type { ActionResult } from "@/lib/staff-ops/errors";
import {
  field,
  guardAction,
  invalidInput,
  rpcFailure,
  uuidField,
} from "@/lib/staff-ops/guard";
import {
  kstInputToIso,
  parseCloneForm,
  parseProgramForm,
  type ProgramFieldError,
} from "@/lib/staff-ops/program-form";

function fieldErrorMessages(
  errors: Record<string, ProgramFieldError>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(errors).map(([k, code]) => [
      k,
      t(`staff.ops.fieldErrors.${code}` as MessageKey),
    ]),
  );
}

export async function saveProgramAction(form: FormData): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const parsed = parseProgramForm(form);
  if (!parsed.ok) {
    return {
      ok: false,
      message: t("staff.ops.errors.invalid_input"),
      fieldErrors: fieldErrorMessages(parsed.errors),
    };
  }
  const { error } = await g.supabase.rpc("upsert_program", {
    p_data: parsed.data,
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message: parsed.data.id
      ? t("staff.ops.programs.saved")
      : t("staff.ops.programs.created"),
  };
}

export async function pauseProgramAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const programId = uuidField(form, "program_id");
  const paused = field(form, "paused");
  if (!programId || (paused !== "true" && paused !== "false"))
    return invalidInput();
  const { error } = await g.supabase.rpc("pause_program", {
    p_program_id: programId,
    p_paused: paused === "true",
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message:
      paused === "true"
        ? t("staff.ops.programs.pauseDone")
        : t("staff.ops.programs.resumeDone"),
  };
}

export async function cancelProgramAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const programId = uuidField(form, "program_id");
  const reason = field(form, "reason");
  if (!programId) return invalidInput();
  if (!reason)
    return { ok: false, message: t("staff.ops.errors.reason_required") };
  if (reason.length > 500) return invalidInput();
  const { data, error } = await g.supabase.rpc("cancel_program", {
    p_program_id: programId,
    p_reason: reason,
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message: t("staff.ops.programs.cancelDone", {
      affected: (data as { affected?: number } | null)?.affected ?? 0,
    }),
  };
}

export async function cloneProgramAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const programId = uuidField(form, "program_id");
  if (!programId) return invalidInput();
  const parsed = parseCloneForm(form);
  if (!parsed.ok) {
    return {
      ok: false,
      message: t("staff.ops.errors.invalid_input"),
      fieldErrors: fieldErrorMessages(parsed.errors),
    };
  }
  const { error } = await g.supabase.rpc("clone_program", {
    p_program_id: programId,
    p_dates: parsed.data,
  });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.ops.programs.cloneDone") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function setOperatorsAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const programId = uuidField(form, "program_id");
  const ids = form
    .getAll("counselor_ids")
    .filter((v): v is string => typeof v === "string");
  if (!programId || ids.some((id) => !UUID.test(id))) return invalidInput();
  const { error } = await g.supabase.rpc("set_program_operators", {
    p_program_id: programId,
    p_counselor_ids: ids,
  });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.ops.programs.operatorsDone") };
}

export async function saveJobPostingAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const id = field(form, "id");
  const company = field(form, "company");
  const title = field(form, "title");
  const region = field(form, "region");
  const sourceUrl = field(form, "source_url");
  const deadline = kstInputToIso(field(form, "deadline"));
  const tags = form
    .getAll("tags")
    .filter(
      (v): v is string => typeof v === "string" && JOB_CATEGORY.isCode(v),
    );

  const fieldErrors: Record<string, string> = {};
  if (id && !UUID.test(id)) return invalidInput();
  if (!company) fieldErrors.company = t("staff.ops.fieldErrors.required");
  if (!title) fieldErrors.title = t("staff.ops.fieldErrors.required");
  if (region && !ITEM_REGION.isCode(region))
    fieldErrors.region = t("staff.ops.fieldErrors.invalid");
  if (deadline === undefined)
    fieldErrors.deadline = t("staff.ops.fieldErrors.invalid_datetime");
  if (sourceUrl && !/^https?:\/\/\S+$/.test(sourceUrl))
    fieldErrors.source_url = t("staff.ops.fieldErrors.invalid");
  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: t("staff.ops.errors.invalid_input"),
      fieldErrors,
    };
  }

  const { error } = await g.supabase.rpc("upsert_job_posting", {
    p_data: {
      ...(id ? { id } : {}),
      company,
      title,
      tags,
      region: region || null,
      deadline: deadline ?? null,
      source_url: sourceUrl || null,
    },
  });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.ops.programs.jobs.saved") };
}
