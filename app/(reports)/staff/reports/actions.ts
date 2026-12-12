"use server";

/**
 * 학과 리포트 화면 서버 액션 (확장 X5).
 * RPC: submit_job_recommendation(교수), review_job_recommendation·upsert_professor·generate_dept_reports·
 * employment_stats_rows(관리자). 권한은 DB 함수가 다시 확인한다.
 */
import { refresh } from "next/cache";
import { t } from "@/lib/i18n";
import {
  EMPLOYMENT_EXPORT_KIND,
  employmentCsvColumns,
  recommendFieldError,
  splitList,
  type EmploymentStatRow,
} from "@/lib/reports/dept-report";
import {
  buildAuditedCsv,
  exportFileName,
  recordExport,
} from "@/lib/security/export";
import { asRpcClient, SecurityRpcError } from "@/lib/security/rpc";
import { exportReasonSchema, parseInput } from "@/lib/security/validation";
import { rpcErrorCode, type ActionResult } from "@/lib/staff-ops/errors";
import {
  field,
  guardAction,
  invalidInput,
  rpcFailure,
  uuidField,
} from "@/lib/staff-ops/guard";
import { kstInputToIso } from "@/lib/staff-ops/program-form";
import { resolveStatsRange } from "@/lib/staff-ops/stats";

/** 추천 요청 입력 (학과 교수) */
export async function submitRecommendationAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["professor"]);
  if (!g.ok) return g.result;
  const dept = field(form, "dept");
  if (!dept) return invalidInput();
  const deadlineDate = field(form, "deadline");
  let deadline: string | null = null;
  if (deadlineDate) {
    const iso = kstInputToIso(`${deadlineDate}T23:59`);
    if (!iso)
      return {
        ok: false,
        message: t("staff.reports.recommend.errors.deadline"),
      };
    deadline = iso;
  }
  const { data, error } = await g.supabase.rpc("submit_job_recommendation", {
    p_dept: dept,
    p_data: {
      company: field(form, "company"),
      title: field(form, "title"),
      tags: splitList(field(form, "tags")),
      region: field(form, "region") || null,
      deadline,
      source_url: field(form, "source_url") || null,
      note: field(form, "note") || null,
    },
  });
  if (error) {
    const specific =
      rpcErrorCode(error) === "invalid_input"
        ? recommendFieldError((error as { details?: unknown }).details)
        : null;
    return specific ? { ok: false, message: specific } : rpcFailure(error);
  }
  refresh();
  return {
    ok: true,
    message: (data as { duplicate?: boolean } | null)?.duplicate
      ? t("staff.reports.recommend.duplicate")
      : t("staff.reports.recommend.done"),
  };
}

/** 추천 요청 검토 (관리자): 승인하면 채용공고 등록, 반려는 사유 필수 */
export async function reviewRecommendationAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "id");
  const decision = field(form, "decision");
  if (!id || (decision !== "approved" && decision !== "rejected"))
    return invalidInput();
  const { error } = await g.supabase.rpc("review_job_recommendation", {
    p_id: id,
    p_decision: decision,
    p_reason: field(form, "reason") || null,
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message:
      decision === "approved"
        ? t("staff.reports.recommend.approved")
        : t("staff.reports.recommend.rejected"),
  };
}

/** 교수 계정·학과 지정 (관리자). 이메일로 이미 있는 계정을 찾는다. */
export async function upsertProfessorAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const typed = field(form, "email");
  const email = typed.toLowerCase();
  if (!email || email.length > 254 || !email.includes("@"))
    return invalidInput();
  const { data: users, error: findError } = await g.supabase
    .from("users")
    .select("id, email")
    .in("email", [...new Set([email, typed])])
    .limit(2);
  if (findError) return rpcFailure(findError);
  const user = (users as { id: string; email: string | null }[] | null)?.find(
    (u) => u.email?.toLowerCase() === email,
  );
  if (!user)
    return { ok: false, message: t("staff.reports.professors.userNotFound") };
  const { data, error } = await g.supabase.rpc("upsert_professor", {
    p_user_id: user.id,
    p_depts: splitList(field(form, "depts")),
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message: (data as { changed?: boolean } | null)?.changed
      ? t("staff.reports.professors.done")
      : t("staff.reports.professors.unchanged"),
  };
}

/** 지난달 리포트 다시 만들기 (관리자, 알림 없음) */
export async function regenerateReportsAction(): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const { data, error } = await g.supabase.rpc("generate_dept_reports", {
    p_now: new Date().toISOString(),
    p_notify: false,
  });
  if (error) return rpcFailure(error);
  refresh();
  const r = (data ?? {}) as { month?: string; reports?: number };
  return {
    ok: true,
    message: t("staff.reports.regenerate.done", {
      month: r.month ?? "",
      n: r.reports ?? 0,
    }),
  };
}

export type EmploymentExport = { fileName: string; csv: string; rows: number };

/**
 * 취업통계 대응 CSV (관리자만, 사유 필수). 행을 읽은 뒤 record_export로 감사 로그를 남기고,
 * 파일 머리에 내보낸 사람·시각·감사 로그 번호를 넣는다 (lib/security/export.ts 형식).
 */
export async function exportEmploymentStatsAction(
  form: FormData,
): Promise<ActionResult<EmploymentExport>> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const reason = parseInput(exportReasonSchema, field(form, "reason"));
  if (!reason.ok)
    return { ok: false, message: t("staff.ops.errors.reason_required") };
  const range = resolveStatsRange(field(form, "from"), field(form, "to"));

  const { data, error } = await g.supabase.rpc("employment_stats_rows", {
    p_from: range.fromIso,
    p_to: range.toIso,
  });
  if (error) return rpcFailure(error);
  const rows = (data ?? []) as EmploymentStatRow[];

  try {
    const recorded = await recordExport(asRpcClient(g.supabase), {
      kind: EMPLOYMENT_EXPORT_KIND,
      reason: reason.data,
      rowCount: rows.length,
      params: { from: range.fromDate, to: range.toDate },
    });
    if (!recorded.ok)
      return { ok: false, message: t("staff.ops.errors.reason_required") };
    const csv = buildAuditedCsv({
      title: `${t("staff.reports.employmentExport.fileTitle")} (${range.fromDate} ~ ${range.toDate})`,
      columns: employmentCsvColumns(),
      rows,
      meta: recorded.record,
    });
    return {
      ok: true,
      message: t("staff.reports.employmentExport.done", { n: rows.length }),
      data: {
        fileName: exportFileName(
          EMPLOYMENT_EXPORT_KIND,
          recorded.record.exportedAt,
        ),
        csv,
        rows: rows.length,
      },
    };
  } catch (e) {
    if (e instanceof SecurityRpcError)
      return rpcFailure({ message: e.code, details: e.detail });
    throw e;
  }
}
