"use server";

/**
 * 질문 은행 관리(관리자, 확장 X6): 등록·수정·끄기(upsert_interview_question).
 * 새 질문은 서버가 화면을 그릴 때 id를 미리 만든다 (같은 폼을 두 번 보내도 한 행 — 멱등).
 */
import { refresh } from "next/cache";
import { JOB_CATEGORY } from "@/lib/codes";
import { docErrorMessage } from "@/lib/documents/errors";
import { t } from "@/lib/i18n";
import type { ActionResult } from "@/lib/staff-ops/errors";
import { failure } from "@/lib/staff-ops/errors";
import {
  field,
  guardAction,
  invalidInput,
  uuidField,
} from "@/lib/staff-ops/guard";

const QUESTION_TEXT_MAX = 300;

export async function saveQuestionAction(
  form: FormData,
): Promise<ActionResult> {
  const g = await guardAction(["admin"]);
  if (!g.ok) return g.result;
  const id = uuidField(form, "id");
  const category = field(form, "category");
  const text = field(form, "text");
  const sort = Number(field(form, "sort") || "0");
  const active = form.get("active") === "on";
  if (!id || (category !== "common" && !JOB_CATEGORY.isCode(category)))
    return invalidInput();
  if (text.length < 5 || text.length > QUESTION_TEXT_MAX) {
    const message = t("staff.documents.errors.text");
    return failure(message, { text: message });
  }
  if (!Number.isInteger(sort) || sort < 0 || sort > 9999) return invalidInput();
  const { error } = await g.supabase.rpc("upsert_interview_question", {
    p_id: id,
    p_category: category,
    p_text: text,
    p_active: active,
    p_sort: sort,
  });
  if (error) return failure(docErrorMessage(error, "staff"));
  refresh();
  return { ok: true, message: t("staff.documents.bank.saved") };
}
