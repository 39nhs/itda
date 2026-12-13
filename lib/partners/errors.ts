/**
 * 파트너 포털 RPC 오류 코드 → 화면 문구 (기업 담당자·졸업생 화면은 partner.errors.*, 관리자 화면은 staff.partners.errors.*).
 * DB 함수는 `raise exception '<코드>'`로 코드만 넣고 칸 이름·이유는 DETAIL에 둔다(20261218003000_partner_portal.sql).
 */
import { t, type MessageKey } from "@/lib/i18n";

const PARTNER_CODES = {
  not_authenticated: "partner.errors.not_authenticated",
  forbidden: "partner.errors.forbidden",
  not_found: "partner.errors.not_found",
  invalid_input: "partner.errors.invalid_input",
  invalid_state: "partner.errors.invalid_state",
  agreement_inactive: "partner.errors.agreement_inactive",
  not_closed: "partner.errors.not_closed",
  consent_required: "partner.errors.consent_required",
  contact_hidden: "partner.errors.contact_hidden",
  no_slots: "partner.errors.no_slots",
  slot_full: "partner.errors.slot_full",
  slot_booked: "partner.errors.slot_booked",
  not_registered: "partner.errors.forbidden",
  rate_limited: "partner.errors.rate_limited",
} as const satisfies Record<string, MessageKey>;

/** "코드:DETAIL" → 더 구체적인 문구 */
const PARTNER_DETAILS: Record<string, MessageKey> = {
  "invalid_state:documents_required": "partner.errors.documents_required",
  "invalid_state:interview_required": "partner.errors.interview_required",
  "invalid_state:final_result": "partner.errors.final_result_set",
  "invalid_state:interview_confirmed": "partner.errors.interview_confirmed",
  "invalid_state:not_passed": "partner.errors.not_passed",
  "invalid_state:completion": "partner.errors.completion_set",
  "invalid_state:approved": "partner.errors.posting_locked",
  "invalid_state:withdrawn": "partner.errors.posting_locked",
  "invalid_state:not_requested": "partner.errors.not_requested",
  "invalid_state:decided": "partner.errors.decided",
  "invalid_state:past": "partner.errors.slot_past",
  "invalid_state:not_interview_posting": "partner.errors.not_interview_posting",
};

const STAFF_CODES = {
  forbidden: "staff.partners.errors.forbidden",
  not_found: "staff.partners.errors.not_found",
  invalid_input: "staff.partners.errors.invalid_input",
  invalid_state: "staff.partners.errors.invalid_state",
  reason_required: "staff.partners.errors.reason_required",
  register_too_late: "staff.partners.errors.register_too_late",
  open_time_conflict: "staff.partners.errors.invalid_input",
} as const satisfies Record<string, MessageKey>;

const STAFF_DETAILS: Record<string, MessageKey> = {
  "invalid_input:name_taken": "staff.partners.errors.name_taken",
  "invalid_input:apply_opens_at": "staff.partners.errors.apply_opens_at",
  "invalid_state:graduate": "staff.partners.errors.account_role",
  "invalid_state:counselor": "staff.partners.errors.account_role",
  "invalid_state:admin": "staff.partners.errors.account_role",
  "invalid_state:professor": "staff.partners.errors.account_role",
};

type ErrorLike = { message?: unknown; details?: unknown } | null | undefined;

function parts(error: unknown): { code: string; detail: string } {
  const e = (error && typeof error === "object" ? error : null) as ErrorLike;
  const message = typeof e?.message === "string" ? e.message.trim() : "";
  const detail = typeof e?.details === "string" ? e.details.trim() : "";
  return { code: /^[a-z_]+$/.test(message) ? message : "unknown", detail };
}

/** 기업 담당자·졸업생 화면 문구 */
export function partnerErrorMessage(error: unknown): string {
  const { code, detail } = parts(error);
  const specific = PARTNER_DETAILS[`${code}:${detail}`];
  if (specific) return t(specific);
  if (Object.hasOwn(PARTNER_CODES, code))
    return t(PARTNER_CODES[code as keyof typeof PARTNER_CODES]);
  return t("partner.errors.unknown");
}

/** 관리자 화면 문구 */
export function staffPartnerErrorMessage(error: unknown): string {
  const { code, detail } = parts(error);
  const specific = STAFF_DETAILS[`${code}:${detail}`];
  if (specific) return t(specific, { days: detail || "7" });
  if (Object.hasOwn(STAFF_CODES, code))
    return t(STAFF_CODES[code as keyof typeof STAFF_CODES], {
      days: detail || "7",
    });
  return t("staff.partners.errors.unknown");
}

/** invalid_input의 DETAIL(칸 이름). 없으면 null */
export function errorField(error: unknown): string | null {
  const { code, detail } = parts(error);
  return code === "invalid_input" && /^[a-z_]+$/.test(detail) ? detail : null;
}
