/**
 * X6 화면 라벨 (messages/ko/ext-documents.json 키를 고른다). 서버·클라이언트 공용.
 */
import { t, type MessageKey } from "@/lib/i18n";
import type {
  CompanyType,
  EssayQuestionType,
  LengthVerdict,
  Paragraph,
  ReviewStatus,
  RuleFinding,
} from "./index";

const SECTION: Record<Paragraph["section"], MessageKey> = {
  summary: "graduate.documents.sections.summary",
  education: "graduate.documents.sections.education",
  experiences: "graduate.documents.sections.experiences",
  certificates: "graduate.documents.sections.certificates",
  languages: "graduate.documents.sections.languages",
  answer: "graduate.documents.sections.answer",
};

/** "학력 1", "요약", "문단 2" */
export function paragraphLabel(p: Paragraph): string {
  const name = t(SECTION[p.section]);
  return p.section === "summary" ? name : `${name} ${p.order}`;
}

const MISSING: Record<string, MessageKey> = {
  summary: "graduate.documents.check.rules.missingSummary",
  contact: "graduate.documents.check.rules.missingContact",
  education: "graduate.documents.check.rules.missingEducation",
  experiences: "graduate.documents.check.rules.missingExperiences",
  certificates: "graduate.documents.check.rules.missingCertificates",
  languages: "graduate.documents.check.rules.missingCertificates",
  answer: "graduate.documents.check.rules.missingAnswer",
};

export function ruleFindingText(
  f: RuleFinding,
  paragraphs: Paragraph[],
): string {
  switch (f.kind) {
    case "missing":
      return t(MISSING[f.field]);
    case "length":
      return t("graduate.documents.check.rules.tooLong", {
        where:
          f.paragraph !== null && paragraphs[f.paragraph]
            ? paragraphLabel(paragraphs[f.paragraph])
            : t("graduate.documents.sections.answer"),
        chars: f.chars,
        limit: f.limit,
      });
    case "short":
      return t("graduate.documents.check.rules.tooShort", {
        chars: f.chars,
        min: f.min,
      });
    case "vague":
      return t("graduate.documents.check.rules.vague", {
        where: paragraphs[f.paragraph]
          ? paragraphLabel(paragraphs[f.paragraph])
          : "-",
        phrase: f.phrase,
      });
  }
}

const AI_CATEGORY: Record<string, MessageKey> = {
  missing: "graduate.documents.check.categories.missing",
  vague: "graduate.documents.check.categories.vague",
  length: "graduate.documents.check.categories.length",
  other: "graduate.documents.check.categories.other",
};

export function aiCategoryLabel(c: string): string {
  return t(AI_CATEGORY[c] ?? AI_CATEGORY.other);
}

const REVIEW_STATUS_GRADUATE: Record<ReviewStatus, MessageKey> = {
  pending: "graduate.documents.review.status.pending",
  assigned: "graduate.documents.review.status.assigned",
  replied: "graduate.documents.review.status.replied",
  cancelled: "graduate.documents.review.status.cancelled",
};
const REVIEW_STATUS_STAFF: Record<ReviewStatus, MessageKey> = {
  pending: "staff.documents.status.pending",
  assigned: "staff.documents.status.assigned",
  replied: "staff.documents.status.replied",
  cancelled: "staff.documents.status.cancelled",
};

export function reviewStatusLabel(
  s: ReviewStatus,
  audience: "graduate" | "staff" = "graduate",
): string {
  return t(
    (audience === "staff" ? REVIEW_STATUS_STAFF : REVIEW_STATUS_GRADUATE)[s],
  );
}

const COMPANY: Record<CompanyType, MessageKey> = {
  any: "graduate.documents.interview.companyTypes.any",
  large: "graduate.documents.interview.companyTypes.large",
  mid_small: "graduate.documents.interview.companyTypes.mid_small",
  public: "graduate.documents.interview.companyTypes.public",
  startup: "graduate.documents.interview.companyTypes.startup",
  foreign: "graduate.documents.interview.companyTypes.foreign",
};

export function companyTypeLabel(c: string): string {
  return t(COMPANY[c as CompanyType] ?? COMPANY.any);
}

const QUESTION_TYPE: Record<EssayQuestionType, MessageKey> = {
  motivation: "graduate.documents.essays.types.motivation",
  growth: "graduate.documents.essays.types.growth",
  strength: "graduate.documents.essays.types.strength",
  experience: "graduate.documents.essays.types.experience",
  aspiration: "graduate.documents.essays.types.aspiration",
  other: "graduate.documents.essays.types.other",
};

export function questionTypeLabel(q: string): string {
  return t(QUESTION_TYPE[q as EssayQuestionType] ?? QUESTION_TYPE.other);
}

const LENGTH: Record<LengthVerdict, MessageKey> = {
  empty: "graduate.documents.interview.length.empty",
  short: "graduate.documents.interview.length.short",
  ok: "graduate.documents.interview.length.ok",
  long: "graduate.documents.interview.length.long",
};

export function lengthVerdictLabel(v: LengthVerdict, chars: number): string {
  return t(LENGTH[v], { chars });
}
