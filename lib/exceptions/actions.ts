"use server";

/**
 * 예외 처리 확장(X15) 서버 액션. 권한의 최종 판단은 RPC 안의 역할 확인이 한다.
 * 모두 멱등이다: 같은 요청을 다시 보내면 DB 함수가 같은 결과(changed: false, already_* 등)를 돌려준다.
 */
import { refresh } from "next/cache";
import { getCurrentUser, STAFF_ROLES } from "@/lib/auth";
import { formatKstDateTime } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { enforceRateLimit, RateLimitError } from "@/lib/security/rate-limit";
import { asRpcClient } from "@/lib/security/rpc";
import { isResidenceStatus } from "@/lib/scoring/residence";
import { failure, type ActionResult } from "@/lib/staff-ops/errors";
import {
  field,
  guardAction,
  invalidInput,
  uuidField,
} from "@/lib/staff-ops/guard";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { PROOF_BUCKET } from "@/lib/support/files";
import { exceptionsErrorMessage, resultAppealErrorMessage } from "./errors";
import {
  deleteGraduateByExternalRequest,
  isExternalDeleteReasonCode,
} from "./external-delete";

const REASON_MAX = 500;

function staffFailure(error: unknown): ActionResult<never> {
  return failure(exceptionsErrorMessage(error));
}

// ───────────────────────────── 졸업생 ─────────────────────────────

/** 선발 결과 이의 신청 (졸업생 본인) */
export async function submitResultAppealAction(
  form: FormData,
): Promise<ActionResult> {
  // 졸업생 화면 언어(확장 X13)
  const t = await getT();
  const user = await getCurrentUser().catch(() => null);
  if (!user || user.role !== "graduate")
    return failure(t("graduate.exceptions.resultAppeal.errors.unknown"));
  const applicationId = uuidField(form, "application_id");
  const reason = field(form, "reason");
  if (!applicationId)
    return failure(t("graduate.exceptions.resultAppeal.errors.notFound"));
  if (!reason)
    return failure(t("graduate.exceptions.resultAppeal.errors.reasonRequired"));
  if (reason.length > 1000)
    return failure(t("graduate.exceptions.resultAppeal.errors.reasonTooLong"));
  const supabase = await createServerSupabaseClient();
  try {
    await enforceRateLimit(asRpcClient(supabase), "default", applicationId);
  } catch (e) {
    if (e instanceof RateLimitError)
      return failure(resultAppealErrorMessage({ message: "rate_limited" }, t));
    return failure(resultAppealErrorMessage(e, t));
  }
  const { data, error } = await supabase.rpc("submit_result_appeal", {
    p_application_id: applicationId,
    p_reason: reason,
  });
  if (error) return failure(resultAppealErrorMessage(error, t));
  const due = (data as { due_at?: string | null } | null)?.due_at;
  refresh();
  return {
    ok: true,
    message: t("graduate.exceptions.resultAppeal.submitted", {
      due: due ? formatKstDateTime(due, t.locale) : "",
    }),
  };
}

// ───────────────────────────── 상담사·관리자: 선발 결과 ─────────────────────────────

const RESULT_STATUSES = new Set(["selected", "waitlisted", "rejected"]);

export async function correctResultAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(STAFF_ROLES);
  if (!g.ok) return g.result;
  const applicationId = uuidField(form, "application_id");
  const status = field(form, "status");
  const reason = field(form, "reason");
  const appealRaw = field(form, "appeal_id");
  const appealId = appealRaw ? uuidField(form, "appeal_id") : null;
  if (
    !applicationId ||
    !RESULT_STATUSES.has(status) ||
    (appealRaw && !appealId)
  )
    return invalidInput();
  if (!reason) return failure(t("staff.ops.errors.reason_required"));
  if (reason.length > REASON_MAX) return invalidInput();
  const { error } = await g.supabase.rpc("correct_result", {
    p_application_id: applicationId,
    p_status: status,
    p_reason: reason,
    p_appeal_id: appealId,
  });
  if (error) return staffFailure(error);
  refresh();
  return { ok: true, message: t("staff.exceptions.selection.corrected") };
}

export async function cancelByCompanyAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(STAFF_ROLES);
  if (!g.ok) return g.result;
  const applicationId = uuidField(form, "application_id");
  const reason = field(form, "reason");
  if (!applicationId) return invalidInput();
  if (!reason) return failure(t("staff.ops.errors.reason_required"));
  if (reason.length > REASON_MAX) return invalidInput();
  const { error } = await g.supabase.rpc("cancel_by_company", {
    p_application_id: applicationId,
    p_reason: reason,
  });
  if (error) return staffFailure(error);
  refresh();
  return {
    ok: true,
    message: t("staff.exceptions.selection.companyCancelled"),
  };
}

export async function answerResultAppealAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(STAFF_ROLES);
  if (!g.ok) return g.result;
  const appealId = uuidField(form, "appeal_id");
  const decision = field(form, "decision");
  const reason = field(form, "reason");
  if (!appealId || (decision !== "accepted" && decision !== "rejected"))
    return invalidInput();
  if (!reason) return failure(t("staff.ops.errors.reason_required"));
  if (reason.length > REASON_MAX) return invalidInput();
  const { error } = await g.supabase.rpc("answer_appeal", {
    p_appeal_id: appealId,
    p_decision: decision,
    p_reason: reason,
  });
  if (error) return staffFailure(error);
  refresh();
  return { ok: true, message: t("staff.exceptions.appeals.answered") };
}

// ───────────────────────────── 졸업생 찾기: 체류 자격·외부 요청 삭제 ─────────────────────────────

export async function setResidenceAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(STAFF_ROLES);
  if (!g.ok) return g.result;
  const graduateId = uuidField(form, "graduate_id");
  const raw = field(form, "residence_status");
  if (!graduateId || (raw !== "" && !isResidenceStatus(raw)))
    return invalidInput();
  const { error } = await g.supabase.rpc("set_residence_status", {
    p_graduate_id: graduateId,
    p_status: raw === "" ? null : raw,
  });
  if (error) return staffFailure(error);
  refresh();
  return { ok: true, message: t("staff.exceptions.graduates.residence.saved") };
}

export async function deleteGraduateAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const graduateId = uuidField(form, "graduate_id");
  const reasonCode = field(form, "reason_code");
  const reason = field(form, "reason");
  if (!graduateId) return invalidInput();
  if (!isExternalDeleteReasonCode(reasonCode))
    return failure(t("staff.exceptions.errors.invalid_reason_code"));
  if (reason.length < 2)
    return failure(t("staff.exceptions.errors.reason_too_short"));
  if (reason.length > REASON_MAX)
    return failure(t("staff.exceptions.errors.reason_too_long"));

  const service = createServiceRoleClient();
  const bucket = service.storage.from(PROOF_BUCKET);
  const r = await deleteGraduateByExternalRequest(
    {
      admin: asRpcClient(g.supabase),
      listFolder: async (prefix) => {
        const entries: Array<{ name: string; isFolder: boolean }> = [];
        for (let offset = 0; ; offset += 100) {
          const { data: page, error } = await bucket.list(prefix, {
            limit: 100,
            offset,
          });
          if (error || !page?.length) break;
          entries.push(
            ...page.map((f) => ({ name: f.name, isFolder: f.id == null })),
          );
          if (page.length < 100) break;
        }
        return entries;
      },
      removeFiles: async (paths) => {
        const { error } = await bucket.remove(paths);
        return { error: error ? error.message : null };
      },
      deleteAuthUser: async (userId) => {
        const { error } = await service.auth.admin.deleteUser(userId, true);
        if (error && error.status !== 404) return { error: error.message };
        return { error: null };
      },
    },
    { graduateId, reasonCode, reason },
  );
  if (!r.ok) {
    if (r.step === "rpc")
      return staffFailure({ message: r.code, details: r.detail ?? null });
    return failure(t("staff.exceptions.graduates.delete.partial"));
  }
  refresh();
  return {
    ok: true,
    message: r.alreadyDeleted
      ? t("staff.exceptions.graduates.delete.already")
      : t("staff.exceptions.graduates.delete.done", {
          apps: r.cancelledApplications,
          sessions: r.cancelledSessions,
        }),
  };
}

// ───────────────────────────── 위험도 기준점·자동 차단 (관리자) ─────────────────────────────

function intField(form: FormData, name: string): number | null {
  const v = field(form, name);
  if (!/^\d{1,3}$/.test(v)) return null;
  return Number(v);
}

export async function applyRiskThresholdsAction(
  form: FormData,
): Promise<ActionResult<{ recomputed: number }>> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const caution = intField(form, "caution");
  const urgent = intField(form, "urgent");
  if (
    caution == null ||
    urgent == null ||
    caution < 1 ||
    urgent <= caution ||
    urgent > 100
  )
    return failure(t("staff.exceptions.risk.invalid"));
  const { data, error } = await g.supabase.rpc("apply_risk_thresholds", {
    p_caution: caution,
    p_urgent: urgent,
  });
  if (error) return staffFailure(error);
  const recomputed = Number(
    (data as { recomputed?: number } | null)?.recomputed ?? 0,
  );
  refresh();
  return {
    ok: true,
    message: t("staff.exceptions.risk.applied", { count: recomputed }),
    data: { recomputed },
  };
}

export async function liftBlockAction(form: FormData): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const blockId = uuidField(form, "block_id");
  const reason = field(form, "reason");
  if (!blockId) return invalidInput();
  if (!reason) return failure(t("staff.ops.errors.reason_required"));
  if (reason.length > REASON_MAX) return invalidInput();
  const { error } = await g.supabase.rpc("lift_application_block", {
    p_block_id: blockId,
    p_reason: reason,
  });
  if (error) return staffFailure(error);
  refresh();
  return { ok: true, message: t("staff.exceptions.blocks.liftDone") };
}
