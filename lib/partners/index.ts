/**
 * 기업·기관 파트너 포털 (확장 X11) 공용 코드·폼 해석·단계 판단. 순수 함수만 둔다 (단위 테스트: tests/unit/partners.test.ts).
 *
 * DB 쪽 정의는 supabase/migrations/20261218003000_partner_portal.sql. 코드 값은 그 파일의 check 제약과 같다.
 */
import { z } from "zod";
import { kstLocalToUtc } from "@/lib/datetime";
import { hasHtml } from "@/lib/security/validation";

// ───────────────────────────── 코드 ─────────────────────────────

export const POSTING_STATUSES = [
  "pending",
  "changes_requested",
  "approved",
  "withdrawn",
] as const;
export type PostingStatus = (typeof POSTING_STATUSES)[number];

export const EMPLOYMENT_TYPES = ["intern", "contract", "full_time"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const SELECTION_METHODS = ["documents", "documents_interview"] as const;
export type SelectionMethod = (typeof SELECTION_METHODS)[number];

export const POSTING_REGIONS = [
  "daegu_gyeongbuk",
  "capital",
  "other",
  "online",
] as const;

/** 불합격 사유 (정해진 항목, 목록은 임의) */
export const REJECT_REASONS = [
  "job_fit",
  "experience",
  "documents",
  "interview",
  "headcount",
  "schedule",
  "other",
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export const COMPLETIONS = ["completed", "not_completed"] as const;
export type Completion = (typeof COMPLETIONS)[number];

export function isRejectReason(v: unknown): v is RejectReason {
  return (
    typeof v === "string" && (REJECT_REASONS as readonly string[]).includes(v)
  );
}

// ───────────────────────────── RPC 반환 모양 ─────────────────────────────

export type PostingStats = {
  applied: number;
  capacity: number;
  ratio: number;
  consented: number;
  doc_pending: number;
  doc_pass: number;
  interview_confirmed: number;
  results_missing: number;
  final_pass: number;
  final_fail: number;
  completed: number;
  converted: number;
};

export type PostingSummary = {
  id: string;
  partner_id: string;
  status: PostingStatus;
  job_title: string;
  headcount: number;
  employment_type: EmploymentType;
  starts_on: string | null;
  ends_on: string | null;
  location: string;
  region: string | null;
  qualifications: string | null;
  description: string | null;
  job_tags: string[];
  deadline: string;
  selection_method: SelectionMethod;
  review_reason: string | null;
  reviewed_at: string | null;
  program_id: string | null;
  submitted_at: string;
  created_at: string;
  program: {
    id: string;
    status: string;
    apply_opens_at: string;
    apply_closes_at: string;
    closed: boolean;
    result_due_at: string;
  } | null;
  stats: PostingStats | null;
  /** 관리자 목록에만 */
  partner_name?: string;
};

export type PartnerInfo = {
  id: string;
  name: string;
  agreement_starts_on: string;
  agreement_ends_on: string;
  agreement_active: boolean;
};

export type PartnerOverview = {
  partner: PartnerInfo;
  postings: PostingSummary[];
};

export type ResumeVersion = {
  id?: string;
  version?: number | string;
  title?: string;
  updated_at?: string;
};

export type Applicant = {
  application_id: string;
  status: string;
  applied_at: string;
  name: string | null;
  dept: string | null;
  resumes: ResumeVersion[];
  doc_result: "pass" | "fail" | null;
  interview_requested_at: string | null;
  interview: {
    slot_id: string;
    starts_at: string;
    ends_at: string;
    place: string;
  } | null;
  interview_confirmed_at: string | null;
  final_result: "pass" | "fail" | null;
  reject_reason: RejectReason | null;
  result_at: string | null;
  completion: Completion | null;
  converted: boolean | null;
  contact_available: boolean;
};

export type InterviewSlot = {
  id: string;
  starts_at: string;
  ends_at: string;
  place: string;
  capacity: number;
  booked: number;
};

export type PostingApplicants = {
  posting: PostingSummary;
  closed: boolean;
  applicants: Applicant[];
  slots: InterviewSlot[];
};

/** 졸업생 프로그램 상세의 기업 공고 정보 (my_partner_application) */
export type MyPartnerApplication = {
  program_id: string;
  partner_name: string;
  job_title: string;
  employment_type: EmploymentType;
  selection_method: SelectionMethod;
  qualifications: string | null;
  consent: {
    active: boolean;
    consented_at: string;
    withdrawn_at: string | null;
  } | null;
  application: { id: string; status: string } | null;
  interview: {
    requested: boolean;
    confirmed_at: string | null;
    slot: {
      id: string;
      starts_at: string;
      ends_at: string;
      place: string;
    } | null;
    options: {
      id: string;
      starts_at: string;
      ends_at: string;
      place: string;
    }[];
  };
  result: {
    final_result: "pass" | "fail";
    reject_reason: RejectReason | null;
    result_at: string;
  } | null;
};

export type PartnerUserRow = {
  user_id: string;
  name: string | null;
  email: string | null;
  is_active: boolean;
  last_login_at: string | null;
  locked_at: string | null;
  invited_at: string;
};

export type PartnerRow = PartnerInfo & {
  note: string | null;
  users: PartnerUserRow[];
  postings: { pending: number; approved: number; total: number };
};

// ───────────────────────────── 단계 판단 ─────────────────────────────

/**
 * 지원자 한 명이 지금 어느 단계인지 (기업 화면의 "다음 할 일" 표시용).
 * - doc_pending: 서류 결과를 넣어야 함
 * - doc_fail: 서류 불통과, 최종 결과(불합격)만 남음
 * - interview_slots: 면접 시간 선택 요청 전
 * - interview_requested: 졸업생이 시간을 고르는 중
 * - result_pending: 최종 결과를 넣어야 함
 * - outcome_pending: 합격, 종료 보고 전
 * - done: 끝 (불합격 확정 또는 종료 보고까지 마침)
 */
export type ApplicantStage =
  | "doc_pending"
  | "doc_fail"
  | "interview_slots"
  | "interview_requested"
  | "result_pending"
  | "outcome_pending"
  | "done";

export function applicantStage(
  a: Pick<
    Applicant,
    | "doc_result"
    | "interview_requested_at"
    | "interview_confirmed_at"
    | "final_result"
    | "completion"
  >,
  method: SelectionMethod,
): ApplicantStage {
  if (a.final_result === "fail") return "done";
  if (a.final_result === "pass")
    return a.completion ? "done" : "outcome_pending";
  if (a.doc_result == null) return "doc_pending";
  if (a.doc_result === "fail") return "doc_fail";
  if (method === "documents") return "result_pending";
  if (a.interview_confirmed_at) return "result_pending";
  if (a.interview_requested_at) return "interview_requested";
  return "interview_slots";
}

/** 최종 합격을 넣을 수 있는가 (DB partner_set_final_result와 같은 규칙) */
export function canPass(
  a: Pick<Applicant, "doc_result" | "interview_confirmed_at" | "final_result">,
  method: SelectionMethod,
): boolean {
  if (a.final_result != null || a.doc_result !== "pass") return false;
  return method === "documents" || a.interview_confirmed_at != null;
}

/** 서류 결과를 바꿀 수 있는가 (최종 결과 전, 면접 확정 전) */
export function canChangeDoc(
  a: Pick<Applicant, "final_result" | "interview_confirmed_at" | "status">,
): boolean {
  return (
    a.status === "submitted" &&
    a.final_result == null &&
    a.interview_confirmed_at == null
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 잠금까지 남은 날 (0 이하이면 잠금 대상). 마지막 로그인이 없으면 초대 시각 기준 */
export function daysUntilLock(
  lastLoginAt: string | null,
  invitedAt: string,
  now: Date,
  lockDays: number,
): number {
  const base = new Date(lastLoginAt ?? invitedAt).getTime();
  return Math.ceil((base + lockDays * DAY_MS - now.getTime()) / DAY_MS);
}

/** 결과 회신 기한이 지났고 아직 넣지 않은 결과가 있는가 */
export function isResultOverdue(
  posting: Pick<PostingSummary, "program" | "stats">,
  now: Date,
): boolean {
  if (!posting.program || !posting.stats) return false;
  return (
    posting.stats.results_missing > 0 &&
    new Date(posting.program.result_due_at).getTime() <= now.getTime()
  );
}

/** 졸업생이 아직 고를 수 있는 면접 시간 (앞으로의 시간, 자리 남음) — DB partner_request_interview_choice와 같은 기준 */
export function choosableSlots<
  T extends Pick<InterviewSlot, "starts_at" | "booked" | "capacity">,
>(slots: T[], now: Date): T[] {
  return slots.filter(
    (s) =>
      new Date(s.starts_at).getTime() > now.getTime() && s.booked < s.capacity,
  );
}

/** 경쟁률 "1.33 : 1" 표기용 숫자 (정원 0은 없다) */
export function ratioText(ratio: number | null | undefined): string {
  if (ratio == null || !Number.isFinite(ratio)) return "0";
  return (Math.round(ratio * 100) / 100).toString();
}

// ───────────────────────────── 폼 해석 ─────────────────────────────

export type ParseResult<T, F extends string> =
  { ok: true; data: T } | { ok: false; field: F };

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !hasHtml(v));
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !hasHtml(v))
    .transform((v) => (v === "" ? null : v));
const dateOnly = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v == null || /^\d{4}-\d{2}-\d{2}$/.test(v));

function kstLocal(v: string): string | null {
  try {
    return kstLocalToUtc(v).toISOString();
  } catch {
    return null;
  }
}

export type PostingFormField =
  | "id"
  | "job_title"
  | "headcount"
  | "employment_type"
  | "period"
  | "location"
  | "region"
  | "qualifications"
  | "description"
  | "job_tags"
  | "deadline"
  | "selection_method";

export type PostingInput = {
  id: string;
  job_title: string;
  headcount: number;
  employment_type: EmploymentType;
  starts_on: string | null;
  ends_on: string | null;
  location: string;
  region: string | null;
  qualifications: string | null;
  description: string | null;
  job_tags: string[];
  deadline: string;
  selection_method: SelectionMethod;
};

/**
 * 공고 등록 폼 → partner_save_posting 인자. 마감일은 한국 시간 datetime-local 값.
 * DB가 같은 검사를 다시 하지만, 칸별 오류 문구를 먼저 보여 주려고 여기서도 본다.
 */
export function parsePostingForm(
  input: Record<string, string>,
  now: Date,
): ParseResult<PostingInput, PostingFormField> {
  const fail = (field: PostingFormField) => ({ ok: false as const, field });
  const id = z.uuid().safeParse(input.id ?? "");
  if (!id.success) return fail("id");
  const title = text(100).safeParse(input.job_title ?? "");
  if (!title.success) return fail("job_title");
  const headcount = Number(input.headcount);
  if (!Number.isInteger(headcount) || headcount < 1 || headcount > 1000)
    return fail("headcount");
  const type = z.enum(EMPLOYMENT_TYPES).safeParse(input.employment_type);
  if (!type.success) return fail("employment_type");
  const starts = dateOnly.safeParse(input.starts_on ?? "");
  const ends = dateOnly.safeParse(input.ends_on ?? "");
  if (!starts.success || !ends.success) return fail("period");
  if (starts.data && ends.data && starts.data > ends.data)
    return fail("period");
  const location = text(200).safeParse(input.location ?? "");
  if (!location.success) return fail("location");
  const region = (input.region ?? "").trim();
  if (region !== "" && !(POSTING_REGIONS as readonly string[]).includes(region))
    return fail("region");
  const quals = optionalText(1000).safeParse(input.qualifications ?? "");
  if (!quals.success) return fail("qualifications");
  const desc = optionalText(2000).safeParse(input.description ?? "");
  if (!desc.success) return fail("description");
  const tags = [
    ...new Set(
      (input.job_tags ?? "")
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  if (tags.length > 5 || tags.some((s) => s.length > 30 || hasHtml(s)))
    return fail("job_tags");
  const deadline = kstLocal(input.deadline ?? "");
  if (!deadline || new Date(deadline).getTime() <= now.getTime())
    return fail("deadline");
  const method = z.enum(SELECTION_METHODS).safeParse(input.selection_method);
  if (!method.success) return fail("selection_method");
  return {
    ok: true,
    data: {
      id: id.data,
      job_title: title.data,
      headcount,
      employment_type: type.data,
      starts_on: starts.data,
      ends_on: ends.data,
      location: location.data,
      region: region === "" ? null : region,
      qualifications: quals.data,
      description: desc.data,
      job_tags: tags,
      deadline,
      selection_method: method.data,
    },
  };
}

export type SlotInput = {
  starts_at: string;
  ends_at: string;
  place: string;
  capacity: number;
};

/** 면접 가능 시간 폼: 날짜·시작 시각(KST)·길이(분)·장소·인원 */
export function parseSlotForm(
  input: Record<string, string>,
  now: Date,
): ParseResult<SlotInput, "starts_at" | "minutes" | "place" | "capacity"> {
  const starts = kstLocal(input.starts_at ?? "");
  if (!starts || new Date(starts).getTime() <= now.getTime())
    return { ok: false, field: "starts_at" };
  const minutes = Number(input.minutes);
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 480)
    return { ok: false, field: "minutes" };
  const place = text(200).safeParse(input.place ?? "");
  if (!place.success) return { ok: false, field: "place" };
  const capacity = Number(input.capacity || "1");
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 20)
    return { ok: false, field: "capacity" };
  return {
    ok: true,
    data: {
      starts_at: starts,
      ends_at: new Date(
        new Date(starts).getTime() + minutes * 60_000,
      ).toISOString(),
      place: place.data,
      capacity,
    },
  };
}

export type PartnerFormField = "id" | "name" | "agreement" | "note";

/** 협약 기업 폼 (관리자) */
export function parsePartnerForm(input: Record<string, string>): ParseResult<
  {
    id: string;
    name: string;
    agreement_starts_on: string;
    agreement_ends_on: string;
    note: string | null;
  },
  PartnerFormField
> {
  const id = z.uuid().safeParse(input.id ?? "");
  if (!id.success) return { ok: false, field: "id" };
  const name = text(100).safeParse(input.name ?? "");
  if (!name.success) return { ok: false, field: "name" };
  const s = (input.agreement_starts_on ?? "").trim();
  const e = (input.agreement_ends_on ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e) || s > e)
    return { ok: false, field: "agreement" };
  const note = optionalText(500).safeParse(input.note ?? "");
  if (!note.success) return { ok: false, field: "note" };
  return {
    ok: true,
    data: {
      id: id.data,
      name: name.data,
      agreement_starts_on: s,
      agreement_ends_on: e,
      note: note.data,
    },
  };
}

/** 폼 값을 문자열 맵으로 (파일 칸은 버린다) */
export function formInput(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") out[k] = v;
  return out;
}
