"use server";

/**
 * 동문 멘토링 서버 액션 (졸업생: 멘티·멘토). 상태 변경은 모두 RPC로 하고, 같은 요청을 두 번 보내도 결과가 같다.
 * 여기서는 로그인·역할을 먼저 확인하고 폼 모양을 검사한다. 권한·한도·기한은 RPC가 다시 판단한다.
 * 결과 모양은 components/staff-ops/action-form.tsx(ActionForm)가 쓰는 ActionResult다.
 */
import { refresh } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getCurrentUser } from "@/lib/auth";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/security/validation";
import type { ActionResult } from "@/lib/staff-ops/errors";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fieldMessage, mentoringErrorMessage } from "./errors";
import {
  parseMentorProfileForm,
  parseReportForm,
  parseRequestForm,
  parseReviewForm,
  parseSlotsForm,
  type FieldName,
} from "./form";

type Guard =
  | { ok: true; supabase: SupabaseClient }
  | { ok: false; result: ActionResult<never> };

function fail(message: string): ActionResult<never> {
  return { ok: false, message };
}

function fieldFail(field: FieldName): ActionResult<never> {
  const message = fieldMessage(field);
  return { ok: false, message, fieldErrors: { [field]: message } };
}

async function guard(): Promise<Guard> {
  let user;
  try {
    user = await getCurrentUser();
  } catch {
    return { ok: false, result: fail(t("graduate.mentoring.errors.unknown")) };
  }
  if (!user || !user.isActive)
    return {
      ok: false,
      result: fail(t("graduate.mentoring.errors.not_authenticated")),
    };
  if (user.role !== "graduate")
    return {
      ok: false,
      result: fail(t("graduate.mentoring.errors.forbidden")),
    };
  return { ok: true, supabase: await createServerSupabaseClient() };
}

function idField(form: FormData, name: string): string | null {
  const v = form.get(name);
  return typeof v === "string" && isUuid(v.trim()) ? v.trim() : null;
}

function numField(form: FormData, name: string, d: number): number {
  const v = Number(form.get(name));
  return Number.isFinite(v) && v > 0 ? Math.min(v, 100) : d;
}

async function callRpc(
  g: { supabase: SupabaseClient },
  name: string,
  args: Record<string, unknown>,
  message: string | ((data: unknown) => string),
): Promise<ActionResult> {
  const { data, error } = await g.supabase.rpc(name, args);
  if (error) return fail(mentoringErrorMessage(error));
  refresh();
  return {
    ok: true,
    message: typeof message === "function" ? message(data) : message,
  };
}

const invalid = () => fail(t("graduate.mentoring.errors.invalid_input"));

// ───────── 멘토 등록 ─────────

export async function saveMentorProfileAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard();
  if (!g.ok) return g.result;
  const parsed = parseMentorProfileForm(form, numField(form, "limit_max", 10));
  if (!parsed.ok) return fieldFail(parsed.field);
  return callRpc(g, "register_mentor", { p_data: parsed.data }, (data) =>
    (data as { submitted?: boolean } | null)?.submitted
      ? t("graduate.mentoring.form.submitted")
      : t("graduate.mentoring.form.saved"),
  );
}

export async function setAcceptingAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard();
  if (!g.ok) return g.result;
  const v = form.get("accepting");
  if (v !== "on" && v !== "off") return invalid();
  return callRpc(
    g,
    "set_mentor_accepting",
    { p_accepting: v === "on" },
    t("graduate.mentoring.me.accepting.done"),
  );
}

// ───────── 멘티: 신청·시간 선택 ─────────

export async function requestMentorAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard();
  if (!g.ok) return g.result;
  const mentorId = idField(form, "mentor_id");
  if (!mentorId) return invalid();
  const parsed = parseRequestForm(form);
  if (!parsed.ok) return fieldFail(parsed.field);
  return callRpc(
    g,
    "request_mentor",
    {
      p_mentor_id: mentorId,
      p_topic: parsed.data.topic,
      p_questions: parsed.data.questions,
    },
    (data) =>
      (data as { created?: boolean } | null)?.created === false
        ? t("graduate.mentoring.request.already")
        : t("graduate.mentoring.request.done"),
  );
}

export async function chooseSlotAction(form: FormData): Promise<ActionResult> {
  const g = await guard();
  if (!g.ok) return g.result;
  const id = idField(form, "request_id");
  const slot = form.get("slot");
  if (!id) return invalid();
  if (typeof slot !== "string" || Number.isNaN(Date.parse(slot)))
    return fail(t("graduate.mentoring.slots.needOne"));
  return callRpc(
    g,
    "choose_mentor_slot",
    { p_request_id: id, p_slot: slot },
    t("graduate.mentoring.slots.chosen"),
  );
}

export async function cancelRequestAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard();
  if (!g.ok) return g.result;
  const id = idField(form, "request_id");
  if (!id) return invalid();
  return callRpc(
    g,
    "cancel_mentor_request",
    { p_request_id: id },
    t("graduate.mentoring.cancel.done"),
  );
}

// ───────── 멘토: 수락·시간 제시 ─────────

export async function respondRequestAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard();
  if (!g.ok) return g.result;
  const id = idField(form, "request_id");
  const accept = form.get("accept");
  if (!id || (accept !== "yes" && accept !== "no")) return invalid();
  const slotCount = numField(form, "slot_count", 3);
  return callRpc(
    g,
    "respond_mentor_request",
    { p_request_id: id, p_accept: accept === "yes" },
    accept === "yes"
      ? t("graduate.mentoring.respond.accepted", { count: slotCount })
      : t("graduate.mentoring.respond.declined"),
  );
}

export async function proposeSlotsAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guard();
  if (!g.ok) return g.result;
  const id = idField(form, "request_id");
  if (!id) return invalid();
  const parsed = parseSlotsForm(form, {
    count: numField(form, "slot_count", 3),
    leadHours: numField(form, "lead_hours", 24),
    windowDays: numField(form, "window_days", 30),
    now: new Date(),
  });
  if (!parsed.ok) return fieldFail(parsed.field);
  return callRpc(
    g,
    "propose_mentor_slots",
    { p_request_id: id, p_slots: parsed.data },
    t("graduate.mentoring.propose.done"),
  );
}

// ───────── 양쪽: 후기·신고 ─────────

export async function reviewAction(form: FormData): Promise<ActionResult> {
  const g = await guard();
  if (!g.ok) return g.result;
  const id = idField(form, "request_id");
  if (!id) return invalid();
  const parsed = parseReviewForm(form);
  if (!parsed.ok) return fieldFail(parsed.field);
  return callRpc(
    g,
    "submit_mentor_review",
    {
      p_request_id: id,
      p_ratings: parsed.data.ratings,
      p_comment: parsed.data.comment,
    },
    t("graduate.mentoring.review.done"),
  );
}

export async function reportAction(form: FormData): Promise<ActionResult> {
  const g = await guard();
  if (!g.ok) return g.result;
  const id = idField(form, "request_id");
  if (!id) return invalid();
  const parsed = parseReportForm(form);
  if (!parsed.ok) return fieldFail(parsed.field);
  return callRpc(
    g,
    "report_mentor_match",
    {
      p_request_id: id,
      p_reason: parsed.data.reason,
      p_detail: parsed.data.detail,
      p_source: parsed.data.source,
    },
    t("graduate.mentoring.report.done"),
  );
}
