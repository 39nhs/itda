"use server";

/**
 * 시스템 메뉴 > 운영 고도화(X14) 서버 액션. 모두 관리자 전용이고, 권한은 RPC 안에서 다시 확인한다.
 * 졸업생에게 보이는 문구(점검 안내, 졸업생 대상 공지, 졸업생 메일 템플릿)는 저장 전에 금지어를 검사한다.
 */
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { kstLocalToUtc } from "@/lib/datetime";
import {
  CALENDAR_KEYS,
  parsePeriods,
  type CalendarItem,
} from "@/lib/ext-ops/calendar";
import {
  validateTemplate,
  type TemplateIssue,
} from "@/lib/ext-ops/template-vars";
import { findBannedTerms, t, type Audience } from "@/lib/i18n";
import { TEMPLATES } from "@/lib/notify/templates";
import type { ActionResult } from "@/lib/staff-ops/errors";
import {
  field,
  guardAction,
  invalidInput,
  rpcFailure,
  uuidField,
} from "@/lib/staff-ops/guard";

function kstOrNull(v: string): string | null | "bad" {
  if (!v) return null;
  try {
    return kstLocalToUtc(v).toISOString();
  } catch {
    return "bad";
  }
}

function bannedMessage(text: string, audience: Audience): string | null {
  const terms = findBannedTerms(text, audience);
  if (terms.length === 0) return null;
  return audience === "graduate"
    ? t("staff.extops.common.bannedTerm", { terms: terms.join(", ") })
    : t("staff.extops.common.staffBannedTerm", { terms: terms.join(", ") });
}

// ─────────────── 점검 모드·대기열 ───────────────

export async function setMaintenanceAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const scope = field(form, "scope");
  const message = field(form, "message");
  const endsAt = kstOrNull(field(form, "ends_at"));
  if (!["off", "apply", "all"].includes(scope) || message.length > 500)
    return invalidInput();
  if (endsAt === "bad")
    return { ok: false, message: t("staff.extops.common.badTime") };
  if (scope !== "off" && message === "")
    return {
      ok: false,
      message: t("staff.extops.maintenance.messageRequired"),
    };
  const banned = bannedMessage(message, "graduate");
  if (banned) return { ok: false, message: banned };
  const { error } = await g.supabase.rpc("set_maintenance_mode", {
    p_scope: scope,
    p_message: message,
    p_ends_at: endsAt,
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message: t("staff.extops.maintenance.done", {
      scope: t(
        `staff.extops.maintenance.scope.${scope as "off" | "apply" | "all"}`,
      ),
    }),
  };
}

export async function setQueueAction(form: FormData): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const enabled = field(form, "enabled");
  if (enabled !== "true" && enabled !== "false") return invalidInput();
  const { error } = await g.supabase.rpc("set_feature_flag", {
    p_name: "apply_queue",
    p_enabled: enabled === "true",
  });
  if (error) return rpcFailure(error);
  refresh();
  return {
    ok: true,
    message: t("staff.extops.queue.done", {
      state:
        enabled === "true"
          ? t("staff.extops.queue.on")
          : t("staff.extops.queue.off"),
    }),
  };
}

// ─────────────── 메일 발송 큐 ───────────────

export async function requeueMailAction(form: FormData): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "id");
  if (!id) return invalidInput();
  const { data, error } = await g.supabase.rpc("requeue_notification", {
    p_id: id,
  });
  if (error) return rpcFailure(error);
  refresh();
  const changed = (data as { changed?: boolean } | null)?.changed !== false;
  return {
    ok: true,
    message: changed
      ? t("staff.extops.mail.requeueDone")
      : t("staff.extops.mail.requeueAlready"),
  };
}

// ─────────────── 공지 배너 ───────────────

export async function saveNoticeAction(form: FormData): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "id");
  const body = field(form, "body");
  const audience = field(form, "audience");
  const tone = field(form, "tone");
  const startsAt = kstOrNull(field(form, "starts_at"));
  const endsAt = kstOrNull(field(form, "ends_at"));
  if (
    !id ||
    body === "" ||
    body.length > 300 ||
    !["graduate", "staff", "all"].includes(audience) ||
    !["info", "warning"].includes(tone)
  )
    return invalidInput();
  if (!startsAt || !endsAt || startsAt === "bad" || endsAt === "bad")
    return { ok: false, message: t("staff.extops.common.badTime") };
  if (Date.parse(endsAt) <= Date.parse(startsAt))
    return { ok: false, message: t("staff.extops.notices.invalidPeriod") };
  const banned = bannedMessage(
    body,
    audience === "staff" ? "staff" : "graduate",
  );
  if (banned) return { ok: false, message: banned };
  const { error } = await g.supabase.rpc("upsert_notice_banner", {
    p_id: id,
    p_body: body,
    p_audience: audience,
    p_tone: tone,
    p_starts_at: startsAt,
    p_ends_at: endsAt,
  });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.extops.notices.saved") };
}

export async function deleteNoticeAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "id");
  if (!id) return invalidInput();
  const { error } = await g.supabase.rpc("delete_notice_banner", { p_id: id });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.extops.notices.deleted") };
}

// ─────────────── 알림 문구 템플릿 ───────────────

function issueMessage(issue: TemplateIssue): string {
  switch (issue.code) {
    case "subject_too_long":
    case "body_too_long":
      return t(`staff.extops.templates.issues.${issue.code}`, {
        max: issue.max,
      });
    case "unknown_var":
      return t("staff.extops.templates.issues.unknown_var", {
        name: issue.name,
      });
    case "banned_term":
      return t("staff.extops.templates.issues.banned_term", {
        term: issue.term,
      });
    default:
      return t(`staff.extops.templates.issues.${issue.code}`);
  }
}

export async function saveTemplateAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const type = field(form, "type");
  const subject = field(form, "subject");
  const body =
    (form.get("body") as string | null)?.replace(/\r\n/g, "\n").trim() ?? "";
  if (!Object.hasOwn(TEMPLATES, type))
    return { ok: false, message: t("staff.extops.templates.unknownType") };
  const issues = validateTemplate(subject, body, TEMPLATES[type].audience);
  if (issues.length > 0)
    return { ok: false, message: issues.map(issueMessage).join(" ") };
  const { error } = await g.supabase.rpc("upsert_notification_template", {
    p_type: type,
    p_subject: subject,
    p_body: body,
  });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.extops.templates.saved") };
}

export async function resetTemplateAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const type = field(form, "type");
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(type)) return invalidInput();
  const { error } = await g.supabase.rpc("delete_notification_template", {
    p_type: type,
  });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.extops.templates.resetDone") };
}

// ─────────────── 연간 운영 캘린더 ───────────────

export async function saveCalendarAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const items: CalendarItem[] = [];
  for (const key of CALENDAR_KEYS) {
    const parsed = parsePeriods(field(form, `periods_${key}`));
    if (!parsed.ok)
      return {
        ok: false,
        message: t("staff.extops.calendar.invalid", {
          item: t(`staff.extops.calendar.items.${key}.when`),
          value: parsed.bad,
        }),
      };
    const note = field(form, `note_${key}`).slice(0, 200);
    const item: CalendarItem = { key, periods: parsed.periods, note };
    if (key === "monthly") {
      const day = Number(field(form, "day_monthly") || "1");
      if (!Number.isInteger(day) || day < 1 || day > 28)
        return { ok: false, message: t("staff.extops.calendar.invalidDay") };
      item.day_of_month = day;
    }
    items.push(item);
  }
  const { error } = await g.supabase.rpc("set_annual_calendar", {
    p_value: { items },
  });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.extops.calendar.saved") };
}

// ─────────────── 변경 내역 ───────────────

export async function saveChangelogAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const version = field(form, "version");
  const releasedOn = field(form, "released_on");
  const title = field(form, "title");
  const body = field(form, "body");
  if (
    !version ||
    version.length > 40 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(releasedOn) ||
    !title ||
    title.length > 120 ||
    body.length > 4000
  )
    return invalidInput();
  const banned = bannedMessage(`${title}\n${body}`, "staff");
  if (banned) return { ok: false, message: banned };
  const { error } = await g.supabase.rpc("upsert_changelog_entry", {
    p_version: version,
    p_released_on: releasedOn,
    p_title: title,
    p_body: body,
  });
  if (error) return rpcFailure(error);
  refresh();
  return { ok: true, message: t("staff.extops.changelog.saved") };
}

// ─────────────── 졸업생 화면 보기 ───────────────

/** 사유를 남기고 시작한 뒤 읽기 전용 화면으로 보낸다 */
export async function startViewAsAction(form: FormData): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const studentNo = field(form, "student_no");
  const reason = field(form, "reason");
  if (!studentNo || studentNo.length > 40 || reason.length > 200)
    return invalidInput();
  const { data, error } = await g.supabase.rpc("start_graduate_view", {
    p_student_no: studentNo,
    p_reason: reason,
  });
  if (error) return rpcFailure(error);
  const r = data as { graduate_id: string; view_id: number };
  redirect(`/staff/system/view-as/${r.graduate_id}?v=${r.view_id}`);
}
