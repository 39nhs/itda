import "server-only";

export {
  callClaude,
  resolveModel,
  DEFAULT_MODEL,
  DEFAULT_TIMEOUT_MS,
  type AiCallLogger,
  type AiCallRecord,
  type AiDeps,
  type AiFailureReason,
  type AiPurpose,
  type CallResult,
  type CreateMessage,
} from "./client";
export {
  checkDailyLimit,
  kstDayRange,
  recommendationReasonCacheKey,
  type DailyLimitCheck,
  type DailyQuota,
  type ReasonCacheKeyInput,
} from "./limits";
export {
  buildReasonPrompt,
  buildSummaryPrompt,
  PROMPT_VERSION,
  type ReasonPromptInput,
} from "./prompts";
export {
  containsPii,
  findPii,
  previewPseudonymization,
  pseudonymize,
  restore,
  type PiiFinding,
  type PiiType,
  type PseudonymizeOptions,
  type PseudonymizePreview,
  type PseudonymizeResult,
} from "./pseudonymize";
export {
  writeRecommendationReason,
  type RecommendationReasonInput,
  type RecommendationReasonResult,
} from "./reason";
export {
  summarizeNote,
  type SummarizeNoteInput,
  type SummarizeNoteResult,
} from "./summarize";
export {
  parseNoteSummary,
  parseRecommendationReason,
  type NoteSummary,
} from "./validate";
