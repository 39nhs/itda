/**
 * 확장 X6 서류 첨삭 · 모의면접의 순수 함수와 타입 (서버·클라이언트 공용).
 *
 * - DB 모양은 supabase/migrations/20261218001000_ext_documents_interview.sql 주석과 같다.
 * - 규칙 숫자(이력서 3개, 2,000자, 하루 5회 등)는 DB settings가 기준이다. 여기 상수는 화면 입력 칸 길이
 *   같은 표시용이고, 한도 판단은 RPC가 한다.
 * - 문구는 messages/ko/ext-documents.json (graduate.documents.*, staff.documents.*).
 */
import { z } from "zod";
import { JOB_CATEGORY } from "@/lib/codes";

// ═════════════ 이력서 내용 ═════════════

/** 칸 길이 (임의 값, 화면 배치 기준). DB는 전체 40KB와 HTML만 막는다. */
export const RESUME_LIMITS = {
  title: 50,
  short: 100,
  summary: 1000,
  description: 1000,
  items: 10,
} as const;

const short = z.string().trim().max(RESUME_LIMITS.short).default("");

export const educationSchema = z.object({
  school: short,
  major: short,
  degree: short,
  period: short,
  status: short,
});
export const experienceSchema = z.object({
  org: short,
  role: short,
  period: short,
  description: z.string().trim().max(RESUME_LIMITS.description).default(""),
});
export const certificateSchema = z.object({
  name: short,
  issuer: short,
  date: short,
});
export const languageSchema = z.object({
  test: short,
  score: short,
  date: short,
});

export const resumeContentSchema = z.object({
  basic: z
    .object({
      name: short,
      email: short,
      phone: short,
      address: short,
    })
    .default({ name: "", email: "", phone: "", address: "" }),
  summary: z.string().trim().max(RESUME_LIMITS.summary).default(""),
  education: z.array(educationSchema).max(RESUME_LIMITS.items).default([]),
  experiences: z.array(experienceSchema).max(RESUME_LIMITS.items).default([]),
  certificates: z.array(certificateSchema).max(RESUME_LIMITS.items).default([]),
  languages: z.array(languageSchema).max(RESUME_LIMITS.items).default([]),
});

export type ResumeContent = z.infer<typeof resumeContentSchema>;
export type EducationItem = z.infer<typeof educationSchema>;
export type ExperienceItem = z.infer<typeof experienceSchema>;
export type CertificateItem = z.infer<typeof certificateSchema>;
export type LanguageItem = z.infer<typeof languageSchema>;

export type ResumeListKey =
  "education" | "experiences" | "certificates" | "languages";

export const RESUME_LIST_KEYS: readonly ResumeListKey[] = [
  "education",
  "experiences",
  "certificates",
  "languages",
];

/** 목록마다 칸 이름 (화면 입력 칸 순서) */
export const RESUME_LIST_FIELDS = {
  education: ["school", "major", "degree", "period", "status"],
  experiences: ["org", "role", "period", "description"],
  certificates: ["name", "issuer", "date"],
  languages: ["test", "score", "date"],
} as const satisfies Record<ResumeListKey, readonly string[]>;

export function emptyResumeContent(): ResumeContent {
  return resumeContentSchema.parse({});
}

/** DB에서 읽은 내용(모양이 틀릴 수 있음)을 화면용으로. 읽을 수 없는 칸은 비운다. */
export function normalizeResumeContent(raw: unknown): ResumeContent {
  const parsed = resumeContentSchema.safeParse(raw ?? {});
  if (parsed.success) return dropEmptyItems(parsed.data);
  // 한 칸만 틀려도 전체를 버리지 않게 칸별로 다시 읽는다
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const base = emptyResumeContent();
  const pick = <T>(schema: z.ZodType<T>, v: unknown, fallback: T): T => {
    const r = schema.safeParse(v);
    return r.success ? r.data : fallback;
  };
  return dropEmptyItems({
    basic: pick(resumeContentSchema.shape.basic, obj.basic, base.basic),
    summary: pick(resumeContentSchema.shape.summary, obj.summary, ""),
    education: pick(resumeContentSchema.shape.education, obj.education, []),
    experiences: pick(
      resumeContentSchema.shape.experiences,
      obj.experiences,
      [],
    ),
    certificates: pick(
      resumeContentSchema.shape.certificates,
      obj.certificates,
      [],
    ),
    languages: pick(resumeContentSchema.shape.languages, obj.languages, []),
  });
}

function isBlankItem(item: Record<string, string>): boolean {
  return Object.values(item).every((v) => v.trim() === "");
}

/** 모든 칸이 빈 목록 항목은 버린다 */
export function dropEmptyItems(c: ResumeContent): ResumeContent {
  return {
    ...c,
    education: c.education.filter((i) => !isBlankItem(i)),
    experiences: c.experiences.filter((i) => !isBlankItem(i)),
    certificates: c.certificates.filter((i) => !isBlankItem(i)),
    languages: c.languages.filter((i) => !isBlankItem(i)),
  };
}

/** HTML 태그 모양 (DB staff_text_has_html과 같은 기준) */
export function hasHtmlTag(text: string): boolean {
  return /<\s*\/?\s*[A-Za-z!]/.test(text);
}

export type ResumeFormError = "title" | "job_tag" | "content" | "html";

/** 이력서 저장 입력 검사. 통과하면 DB에 보낼 data */
export function parseResumeInput(input: {
  title: unknown;
  jobTag: unknown;
  content: unknown;
}):
  | {
      ok: true;
      data: { title: string; job_tag: string | null; content: ResumeContent };
    }
  | { ok: false; error: ResumeFormError } {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (title === "" || title.length > RESUME_LIMITS.title)
    return { ok: false, error: "title" };
  const jobRaw = typeof input.jobTag === "string" ? input.jobTag.trim() : "";
  const jobTag = jobRaw === "" ? null : jobRaw;
  if (jobTag !== null && !JOB_CATEGORY.isCode(jobTag))
    return { ok: false, error: "job_tag" };
  const parsed = resumeContentSchema.safeParse(input.content);
  if (!parsed.success) return { ok: false, error: "content" };
  const content = dropEmptyItems(parsed.data);
  if (hasHtmlTag(title) || hasHtmlTag(JSON.stringify(content)))
    return { ok: false, error: "html" };
  return { ok: true, data: { title, job_tag: jobTag, content } };
}

// ═════════════ 문단 (첨삭 코멘트·AI 점검의 단위) ═════════════

/** 문단 하나. 첨삭 회신의 paragraph 번호는 이 배열의 순서다. */
export interface Paragraph {
  /** 문단 구분 (이력서: summary·education·… / 자기소개서: answer) */
  section: "summary" | ResumeListKey | "answer";
  /** 같은 구분 안의 순서 (1부터) */
  order: number;
  text: string;
}

function joinParts(parts: string[], sep = " · "): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(sep);
}

/**
 * 이력서 문단. 기본 정보(이름·연락처)는 넣지 않는다 (첨삭·AI 점검 대상이 아니고, 개인정보라 AI로 보내지 않는다).
 * 순서: 요약 → 학력 → 경력·활동 → 자격증 → 어학. 빈 항목은 건너뛴다.
 */
export function resumeParagraphs(content: ResumeContent): Paragraph[] {
  const out: Paragraph[] = [];
  if (content.summary.trim())
    out.push({ section: "summary", order: 1, text: content.summary.trim() });
  content.education.forEach((e, i) => {
    const text = joinParts([e.school, e.major, e.degree, e.period, e.status]);
    if (text) out.push({ section: "education", order: i + 1, text });
  });
  content.experiences.forEach((e, i) => {
    const head = joinParts([e.org, e.role, e.period]);
    const text = joinParts([head, e.description], "\n");
    if (text) out.push({ section: "experiences", order: i + 1, text });
  });
  content.certificates.forEach((c, i) => {
    const text = joinParts([c.name, c.issuer, c.date]);
    if (text) out.push({ section: "certificates", order: i + 1, text });
  });
  content.languages.forEach((l, i) => {
    const text = joinParts([l.test, l.score, l.date]);
    if (text) out.push({ section: "languages", order: i + 1, text });
  });
  return out;
}

/** 자기소개서 답변 문단: 빈 줄 또는 줄바꿈으로 나눈다. 빈 문단은 버린다. */
export function essayParagraphs(answer: string): Paragraph[] {
  return answer
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((text, i) => ({ section: "answer" as const, order: i + 1, text }));
}

/** 첨삭 신청 사본(review_requests.snapshot) */
export type ReviewSnapshot =
  | {
      kind: "resume";
      title: string;
      job_tag: string | null;
      version: number;
      content: ResumeContent;
      file_path: string | null;
    }
  | {
      kind: "essay";
      title: string;
      company: string | null;
      question_type: string;
      question: string;
      answer: string;
      version: number;
    };

export function parseSnapshot(raw: unknown): ReviewSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  if (r.kind === "resume") {
    return {
      kind: "resume",
      title: str(r.title),
      job_tag: typeof r.job_tag === "string" ? r.job_tag : null,
      version: Number(r.version) || 1,
      content: normalizeResumeContent(r.content),
      file_path: typeof r.file_path === "string" ? r.file_path : null,
    };
  }
  if (r.kind === "essay") {
    return {
      kind: "essay",
      title: str(r.title),
      company: typeof r.company === "string" ? r.company : null,
      question_type: str(r.question_type) || "other",
      question: str(r.question),
      answer: str(r.answer),
      version: Number(r.version) || 1,
    };
  }
  return null;
}

export function snapshotParagraphs(s: ReviewSnapshot): Paragraph[] {
  return s.kind === "resume"
    ? resumeParagraphs(s.content)
    : essayParagraphs(s.answer);
}

// ═════════════ 자기소개서 ═════════════

/** 문항 유형 (essays.question_type, 임의) */
export const ESSAY_QUESTION_TYPES = [
  "motivation",
  "growth",
  "strength",
  "experience",
  "aspiration",
  "other",
] as const;
export type EssayQuestionType = (typeof ESSAY_QUESTION_TYPES)[number];

export function isEssayQuestionType(v: unknown): v is EssayQuestionType {
  return (
    typeof v === "string" &&
    (ESSAY_QUESTION_TYPES as readonly string[]).includes(v)
  );
}

export const ESSAY_LIMITS = { company: 100, question: 500 } as const;

// ═════════════ 규칙 점검 (AI 없이도 보여 주는 부분) ═════════════

/** 규칙 점검 항목. AI 1차 점검 결과 위에 늘 함께 보여 준다. */
export type RuleFinding =
  | { kind: "missing"; field: "summary" | "contact" | ResumeListKey | "answer" }
  | {
      kind: "length";
      field: "summary" | "description" | "answer";
      paragraph: number | null;
      chars: number;
      limit: number;
    }
  | { kind: "short"; field: "answer"; chars: number; min: number }
  | { kind: "vague"; paragraph: number; phrase: string };

/** 요약·활동 설명이 이보다 길면 "분량 초과"로 표시 (임의 값) */
export const RESUME_SUMMARY_SOFT_MAX = 500;
export const RESUME_DESCRIPTION_SOFT_MAX = 500;
/** 자기소개서 답변이 이보다 짧으면 "분량이 적어요" (임의 값) */
export const ESSAY_SOFT_MIN = 300;

/** 근거 없이 쓰면 모호해지는 표현 (임의 목록). 쓰지 말라는 것이 아니라 구체적인 사례를 붙이라는 표시다. */
export const VAGUE_PHRASES = [
  "열심히",
  "최선을 다",
  "다양한",
  "많은 경험",
  "여러 가지",
  "등등",
  "어느 정도",
  "나름대로",
  "성실한 사람",
  "적극적인 사람",
] as const;

function vagueFindings(paragraphs: Paragraph[]): RuleFinding[] {
  const out: RuleFinding[] = [];
  paragraphs.forEach((p, index) => {
    for (const phrase of VAGUE_PHRASES) {
      if (p.text.includes(phrase)) {
        out.push({ kind: "vague", paragraph: index, phrase });
      }
    }
  });
  return out;
}

export function checkResumeRules(content: ResumeContent): RuleFinding[] {
  const out: RuleFinding[] = [];
  if (!content.basic.email.trim() && !content.basic.phone.trim())
    out.push({ kind: "missing", field: "contact" });
  if (!content.summary.trim()) out.push({ kind: "missing", field: "summary" });
  if (content.education.length === 0)
    out.push({ kind: "missing", field: "education" });
  if (content.experiences.length === 0)
    out.push({ kind: "missing", field: "experiences" });
  if (content.certificates.length === 0 && content.languages.length === 0)
    out.push({ kind: "missing", field: "certificates" });

  const paragraphs = resumeParagraphs(content);
  const summaryLen = content.summary.trim().length;
  if (summaryLen > RESUME_SUMMARY_SOFT_MAX)
    out.push({
      kind: "length",
      field: "summary",
      paragraph: 0,
      chars: summaryLen,
      limit: RESUME_SUMMARY_SOFT_MAX,
    });
  paragraphs.forEach((p, index) => {
    if (p.section !== "experiences") return;
    const item = content.experiences[p.order - 1];
    const len = item?.description.trim().length ?? 0;
    if (len > RESUME_DESCRIPTION_SOFT_MAX)
      out.push({
        kind: "length",
        field: "description",
        paragraph: index,
        chars: len,
        limit: RESUME_DESCRIPTION_SOFT_MAX,
      });
  });
  return [...out, ...vagueFindings(paragraphs)];
}

export function checkEssayRules(
  answer: string,
  maxChars: number,
): RuleFinding[] {
  const out: RuleFinding[] = [];
  const len = answer.trim().length;
  if (len === 0) return [{ kind: "missing", field: "answer" }];
  if (len > maxChars)
    out.push({
      kind: "length",
      field: "answer",
      paragraph: null,
      chars: len,
      limit: maxChars,
    });
  else if (len < ESSAY_SOFT_MIN)
    out.push({
      kind: "short",
      field: "answer",
      chars: len,
      min: ESSAY_SOFT_MIN,
    });
  return [...out, ...vagueFindings(essayParagraphs(answer))];
}

// ═════════════ 첨삭 신청 ═════════════

export const REVIEW_STATUSES = [
  "pending",
  "assigned",
  "replied",
  "cancelled",
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export type ReviewDocType = "resume" | "essay";

export interface ReviewReply {
  summary: string;
  comments: { paragraph: number; comment: string }[];
}

export const REVIEW_LIMITS = {
  note: 300,
  summary: 2000,
  comment: 1000,
  comments: 50,
} as const;

export function parseReviewReply(raw: unknown): ReviewReply | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.summary !== "string") return null;
  const comments = Array.isArray(r.comments)
    ? r.comments.flatMap((c) => {
        if (!c || typeof c !== "object") return [];
        const o = c as Record<string, unknown>;
        return typeof o.paragraph === "number" && typeof o.comment === "string"
          ? [{ paragraph: o.paragraph, comment: o.comment }]
          : [];
      })
    : [];
  return { summary: r.summary, comments };
}

/** 문단 번호별 코멘트 묶음 (화면에서 문단 아래 보여 주기) */
export function commentsByParagraph(
  reply: ReviewReply | null,
): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const c of reply?.comments ?? []) {
    out.set(c.paragraph, [...(out.get(c.paragraph) ?? []), c.comment]);
  }
  return out;
}

/**
 * 첨삭 회신 폼 → DB reply. 빈 코멘트는 버리고, 문단 수를 넘는 번호는 거른다.
 * 오류: summary(총평 없음·너무 김), comment(코멘트 너무 김), html
 */
export function buildReviewReply(input: {
  summary: string;
  comments: { paragraph: number; comment: string }[];
  paragraphCount: number;
}):
  | { ok: true; reply: ReviewReply }
  | { ok: false; error: "summary" | "comment" | "html" } {
  const summary = input.summary.trim();
  if (!summary || summary.length > REVIEW_LIMITS.summary)
    return { ok: false, error: "summary" };
  const comments: ReviewReply["comments"] = [];
  for (const c of input.comments) {
    const text = c.comment.trim();
    if (!text) continue;
    if (
      !Number.isInteger(c.paragraph) ||
      c.paragraph < 0 ||
      c.paragraph >= Math.min(input.paragraphCount, 200)
    )
      continue;
    if (text.length > REVIEW_LIMITS.comment)
      return { ok: false, error: "comment" };
    comments.push({ paragraph: c.paragraph, comment: text });
  }
  if (comments.length > REVIEW_LIMITS.comments)
    return { ok: false, error: "comment" };
  if (hasHtmlTag(summary) || comments.some((c) => hasHtmlTag(c.comment)))
    return { ok: false, error: "html" };
  return { ok: true, reply: { summary, comments } };
}

// ═════════════ 날짜 (한국 날짜 문자열 YYYY-MM-DD) ═════════════

const DAY_MS = 86_400_000;
const KST_MS = 9 * 3_600_000;

/** 지금의 한국 날짜 */
export function kstToday(now: Date = new Date()): string {
  return new Date(now.getTime() + KST_MS).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`);
  return new Date(t + days * DAY_MS).toISOString().slice(0, 10);
}

/** 두 한국 날짜 사이 일 수 (to - from) */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS,
  );
}

/**
 * 영업일 더하기 (월~금에서 휴무일을 뺀다). 휴무일은 settings calendar.holidays (holiday_dates RPC).
 * 첨삭 회신 목표일 = 신청일 + 영업일 3일.
 */
export function addBusinessDays(
  date: string,
  days: number,
  holidays: readonly string[] = [],
): string {
  let cur = date;
  let left = days;
  while (left > 0) {
    cur = addDays(cur, 1);
    const dow = new Date(`${cur}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6 && !holidays.includes(cur)) left -= 1;
  }
  return cur;
}

/** 첨삭 마감일 입력 검사: 오늘부터 maxDays일 안 */
export function isValidDueDate(
  value: string,
  today: string,
  maxDays: number,
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)))
    return false;
  const d = daysBetween(today, value);
  return d >= 0 && d <= maxDays;
}

/** 대기열에서 마감이 가까운지 (미배정 관리자 알림 기준일 안) */
export function isDueSoon(
  dueDate: string,
  today: string,
  alertDays: number,
): boolean {
  return daysBetween(today, dueDate) <= alertDays;
}

// ═════════════ 모의면접 ═════════════

/** 회사 유형 (mock_interviews.company_type, 임의) */
export const COMPANY_TYPES = [
  "any",
  "large",
  "mid_small",
  "public",
  "startup",
  "foreign",
] as const;
export type CompanyType = (typeof COMPANY_TYPES)[number];

export function isCompanyType(v: unknown): v is CompanyType {
  return (
    typeof v === "string" && (COMPANY_TYPES as readonly string[]).includes(v)
  );
}

export type InterviewStatus = "in_progress" | "submitted" | "feedback_ready";

export interface InterviewQuestion {
  id: string;
  text: string;
  category: string;
}

/** 답변 길이 판단 (임의 값: 1분 답변 300자 안팎 기준) */
export const ANSWER_LENGTH = { short: 100, long: 700 } as const;

export type LengthVerdict = "empty" | "short" | "ok" | "long";

export function answerLength(answer: string): {
  chars: number;
  verdict: LengthVerdict;
} {
  const chars = answer.replace(/\s+/g, " ").trim().length;
  const verdict: LengthVerdict =
    chars === 0
      ? "empty"
      : chars < ANSWER_LENGTH.short
        ? "short"
        : chars > ANSWER_LENGTH.long
          ? "long"
          : "ok";
  return { chars, verdict };
}

/** 반복 표현에서 빼는 흔한 말 (임의 목록) */
const STOPWORDS = new Set([
  "그리고",
  "그래서",
  "하지만",
  "저는",
  "제가",
  "있습니다",
  "했습니다",
  "합니다",
  "입니다",
  "것을",
  "것이",
  "수",
  "더",
  "잘",
  "또한",
  "때문에",
]);

/** 한 답변에서 3번 이상 나온 낱말 (2글자 이상, 흔한 말 제외). 많이 나온 순으로 최대 5개 */
export function repeatedExpressions(answer: string, minCount = 3): string[] {
  const counts = new Map<string, number>();
  for (const raw of answer.split(/[^가-힣A-Za-z0-9]+/)) {
    // 끝 조사를 조금 떼어 같은 낱말로 센다
    const word = raw.replace(
      /(은|는|이|가|을|를|의|에|에서|으로|로|과|와|도)$/u,
      "",
    );
    if (word.length < 2 || STOPWORDS.has(word) || STOPWORDS.has(raw)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= minCount)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([w]) => w);
}

/** 저장된 질문별 피드백 (mock_interviews.feedback.items) */
export interface InterviewFeedbackItem {
  question: number;
  /** 결론 먼저 말했는지 */
  conclusion_first: string;
  /** 근거 */
  evidence: string;
  /** 사례 */
  example: string;
  /** 고칠 점 최대 3개 */
  fixes: string[];
  length: { chars: number; verdict: LengthVerdict };
  repetition: string[];
}

export interface InterviewFeedback {
  items: InterviewFeedbackItem[];
  model?: string;
}

export function parseInterviewFeedback(raw: unknown): InterviewFeedback | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.items)) return null;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const items = r.items.flatMap((it): InterviewFeedbackItem[] => {
    if (!it || typeof it !== "object") return [];
    const o = it as Record<string, unknown>;
    if (typeof o.question !== "number") return [];
    const len = (o.length ?? {}) as Record<string, unknown>;
    const verdict = ["empty", "short", "ok", "long"].includes(
      len.verdict as string,
    )
      ? (len.verdict as LengthVerdict)
      : "ok";
    return [
      {
        question: o.question,
        conclusion_first: str(o.conclusion_first),
        evidence: str(o.evidence),
        example: str(o.example),
        fixes: Array.isArray(o.fixes)
          ? o.fixes
              .filter((f): f is string => typeof f === "string")
              .slice(0, 3)
          : [],
        length: { chars: Number(len.chars) || 0, verdict },
        repetition: Array.isArray(o.repetition)
          ? o.repetition.filter((w): w is string => typeof w === "string")
          : [],
      },
    ];
  });
  return {
    items,
    model: typeof r.model === "string" ? r.model : undefined,
  };
}

/** 답변 배열 읽기 (DB answers jsonb). 질문 수에 맞춰 빈 문자열로 채운다 */
export function normalizeAnswers(raw: unknown, count: number): string[] {
  const arr = Array.isArray(raw) ? raw : [];
  return Array.from({ length: count }, (_, i) =>
    typeof arr[i] === "string" ? (arr[i] as string) : "",
  );
}

export function parseQuestions(raw: unknown): InterviewQuestion[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((q) => {
    if (!q || typeof q !== "object") return [];
    const o = q as Record<string, unknown>;
    return typeof o.text === "string"
      ? [
          {
            id: typeof o.id === "string" ? o.id : "",
            text: o.text,
            category: typeof o.category === "string" ? o.category : "common",
          },
        ]
      : [];
  });
}

/** 평가표 점수 (상담사 모의면접: 태도·내용·전달 각 1~5) */
export const EVAL_KEYS = ["attitude", "content", "delivery"] as const;
export type EvalKey = (typeof EVAL_KEYS)[number];

export interface InterviewEval {
  attitude: number;
  content: number;
  delivery: number;
  comment: string | null;
  saved_at?: string;
}

export function parseInterviewEval(raw: unknown): InterviewEval | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const score = (v: unknown) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
  };
  const a = score(r.attitude);
  const c = score(r.content);
  const d = score(r.delivery);
  if (a === null || c === null || d === null) return null;
  return {
    attitude: a,
    content: c,
    delivery: d,
    comment: typeof r.comment === "string" ? r.comment : null,
    saved_at: typeof r.saved_at === "string" ? r.saved_at : undefined,
  };
}

/** 이력서 PDF 경로 (proofs 버킷 <uid>/resumes/<id>.pdf). lib/security/evidence.ts의 resumes 규칙과 같다 */
export const RESUME_FILE_MAX_MB = 10;

export function isOwnResumePath(uid: string, path: string): boolean {
  return new RegExp(
    `^${uid.replace(/[^0-9a-f-]/gi, "")}/resumes/[A-Za-z0-9-]{1,64}\\.pdf$`,
  ).test(path);
}
