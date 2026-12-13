/**
 * 멘토링 화면 폼 → RPC 인자. 서버 액션이 먼저 검사하고, RPC가 같은 규칙으로 다시 검사한다.
 * 칸 오류 이름은 RPC의 invalid_input detail과 같다 (graduate.mentoring.errors.field.<이름>).
 */
import { JOB_CATEGORY } from "@/lib/codes";
import { kstLocalToUtc } from "@/lib/datetime";
import {
  INTRO_MAX,
  MENTOR_INDUSTRIES,
  MENTOR_REGIONS,
  MENTOR_TOPICS,
  QUESTION_MAX,
  QUESTION_MIN,
  REPORT_DETAIL_MAX,
  REPORT_REASONS,
  REPORT_SOURCES,
  REQUEST_QUESTIONS,
  REVIEW_COMMENT_MAX,
  REVIEW_QUESTIONS,
  oneOf,
  type MentorIndustry,
  type MentorRegion,
  type MentorTopic,
  type ReportReason,
  type ReportSource,
} from "./codes";

export type FormLike = {
  get(name: string): FormDataEntryValue | null;
  getAll(name: string): FormDataEntryValue[];
};

export type FieldName =
  | "job"
  | "industry"
  | "years"
  | "region"
  | "topics"
  | "monthly_limit"
  | "company_name"
  | "company_public"
  | "intro"
  | "agree_rules"
  | "topic"
  | "questions"
  | "slots"
  | "slot_range"
  | "slot"
  | "ratings"
  | "comment"
  | "reason"
  | "detail";

export const FIELD_NAMES: readonly FieldName[] = [
  "job",
  "industry",
  "years",
  "region",
  "topics",
  "monthly_limit",
  "company_name",
  "company_public",
  "intro",
  "agree_rules",
  "topic",
  "questions",
  "slots",
  "slot_range",
  "slot",
  "ratings",
  "comment",
  "reason",
  "detail",
];

export type Parsed<T> = { ok: true; data: T } | { ok: false; field: FieldName };

function text(form: FormLike, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}

function int(raw: string): number | null {
  if (!/^\d{1,3}$/.test(raw)) return null;
  return Number(raw);
}

export type MentorProfileInput = {
  job: string;
  industry: MentorIndustry;
  years: number;
  region: MentorRegion;
  topics: MentorTopic[];
  monthly_limit: number;
  company_name: string;
  company_public: boolean;
  intro: string | null;
  agree_rules: true;
};

/** 멘토 프로필. monthlyLimitMax는 settings mentoring.monthly_limit_max */
export function parseMentorProfileForm(
  form: FormLike,
  monthlyLimitMax: number,
): Parsed<MentorProfileInput> {
  const job = text(form, "job");
  if (!JOB_CATEGORY.isCode(job)) return { ok: false, field: "job" };
  const industry = oneOf(text(form, "industry"), MENTOR_INDUSTRIES);
  if (!industry) return { ok: false, field: "industry" };
  const years = int(text(form, "years"));
  if (years === null || years > 40) return { ok: false, field: "years" };
  const region = oneOf(text(form, "region"), MENTOR_REGIONS);
  if (!region) return { ok: false, field: "region" };
  const topics = [
    ...new Set(
      form
        .getAll("topics")
        .map((v) => (typeof v === "string" ? oneOf(v, MENTOR_TOPICS) : null))
        .filter((v): v is MentorTopic => v !== null),
    ),
  ].sort();
  if (topics.length === 0) return { ok: false, field: "topics" };
  const limit = int(text(form, "monthly_limit"));
  if (limit === null || limit < 1 || limit > monthlyLimitMax)
    return { ok: false, field: "monthly_limit" };
  const company = text(form, "company_name");
  if (company === "" || company.length > 100)
    return { ok: false, field: "company_name" };
  const pub = text(form, "company_public");
  if (pub !== "yes" && pub !== "no")
    return { ok: false, field: "company_public" };
  const intro = text(form, "intro");
  if (intro.length > INTRO_MAX) return { ok: false, field: "intro" };
  if (text(form, "agree_rules") !== "on")
    return { ok: false, field: "agree_rules" };
  return {
    ok: true,
    data: {
      job,
      industry,
      years,
      region,
      topics,
      monthly_limit: limit,
      company_name: company,
      company_public: pub === "yes",
      intro: intro === "" ? null : intro,
      agree_rules: true,
    },
  };
}

export function parseRequestForm(
  form: FormLike,
): Parsed<{ topic: MentorTopic; questions: string[] }> {
  const topic = oneOf(text(form, "topic"), MENTOR_TOPICS);
  if (!topic) return { ok: false, field: "topic" };
  const questions = Array.from({ length: REQUEST_QUESTIONS }, (_, i) =>
    text(form, `q${i + 1}`),
  );
  if (questions.some((q) => q.length < QUESTION_MIN || q.length > QUESTION_MAX))
    return { ok: false, field: "questions" };
  return { ok: true, data: { topic, questions } };
}

/**
 * 멘토가 제시하는 시간 (datetime-local, 한국 시간). count개 모두 있고 서로 달라야 한다.
 * 범위(지금 + lead시간 ~ window일)는 now를 받아 확인한다.
 */
export function parseSlotsForm(
  form: FormLike,
  opts: { count: number; leadHours: number; windowDays: number; now: Date },
): Parsed<string[]> {
  const out: Date[] = [];
  for (let i = 1; i <= opts.count; i += 1) {
    const raw = text(form, `slot${i}`);
    if (raw === "") return { ok: false, field: "slots" };
    try {
      out.push(kstLocalToUtc(raw));
    } catch {
      return { ok: false, field: "slots" };
    }
  }
  const keys = new Set(out.map((d) => d.getTime()));
  if (keys.size !== out.length) return { ok: false, field: "slots" };
  const min = opts.now.getTime() + opts.leadHours * 3600_000;
  const max = opts.now.getTime() + opts.windowDays * 86400_000;
  if (out.some((d) => d.getTime() < min || d.getTime() > max))
    return { ok: false, field: "slot_range" };
  return {
    ok: true,
    data: out
      .sort((a, b) => a.getTime() - b.getTime())
      .map((d) => d.toISOString()),
  };
}

export function parseReviewForm(
  form: FormLike,
): Parsed<{ ratings: number[]; comment: string | null }> {
  const ratings = Array.from({ length: REVIEW_QUESTIONS }, (_, i) =>
    int(text(form, `r${i + 1}`)),
  );
  if (ratings.some((r) => r === null || r < 1 || r > 5))
    return { ok: false, field: "ratings" };
  const comment = text(form, "comment");
  if (comment.length > REVIEW_COMMENT_MAX)
    return { ok: false, field: "comment" };
  return {
    ok: true,
    data: { ratings: ratings as number[], comment: comment || null },
  };
}

export function parseReportForm(form: FormLike): Parsed<{
  reason: ReportReason;
  detail: string | null;
  source: ReportSource;
}> {
  const reason = oneOf(text(form, "reason"), REPORT_REASONS);
  if (!reason) return { ok: false, field: "reason" };
  const detail = text(form, "detail");
  if (detail.length > REPORT_DETAIL_MAX) return { ok: false, field: "detail" };
  const source = oneOf(text(form, "source"), REPORT_SOURCES) ?? "conversation";
  return { ok: true, data: { reason, detail: detail || null, source } };
}
