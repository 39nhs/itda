/**
 * 프로그램 등록·수정 폼 ↔ upsert_program 인자.
 *
 * - 시각은 한국 시간(datetime-local)으로 받고 kstLocalToUtc로 UTC ISO 문자열로 바꾼다.
 * - 자격 조건(eligibility) 모양: {grad_years?: number[], grad_within_months?: number, depts?: string[], degrees?: string[]}
 *   비어 있는 조건은 넣지 않는다.
 * - 빈 칸은 null로 보낸다(수정 때 값을 지우려고). 확정 시간이 비면 등록 때 settings 기본값을 쓴다(DB).
 * - 여기서는 모양만 검사한다. 오픈 7일 전 등록·선발형 30분 간격 같은 운영 규칙은 DB가 검사한다.
 */
import {
  DEGREE,
  ITEM_EMPLOYMENT_TYPE,
  ITEM_REGION,
  JOB_CATEGORY,
  PROGRAM_TYPE,
  SELECTION_TYPE,
} from "@/lib/codes";
import { kstLocalToUtc, toKstParts } from "@/lib/datetime";
import { isResidenceStatus } from "@/lib/scoring/residence";

export type FormLike = {
  get(name: string): FormDataEntryValue | null;
  getAll(name: string): FormDataEntryValue[];
};

export type ProgramFieldError =
  "required" | "invalid" | "invalid_number" | "invalid_datetime" | "order";

export type Eligibility = {
  grad_years?: number[];
  grad_within_months?: number;
  depts?: string[];
  degrees?: string[];
  /** 확장 X15: 체류 자격 코드 목록 (lib/scoring/residence.ts) */
  residence_statuses?: string[];
};

export type ProgramPayload = {
  id?: string;
  type: string;
  title: string;
  org_name: string | null;
  description: string | null;
  location: string | null;
  region: string | null;
  employment_type: string | null;
  job_tags: string[];
  selection_type: string;
  capacity: number;
  waitlist_limit: number | null;
  confirm_hours?: number;
  wish_opens_at: string | null;
  apply_opens_at: string;
  apply_closes_at: string;
  cancel_deadline: string | null;
  starts_at: string | null;
  ends_at: string | null;
  eligibility: Eligibility;
};

export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: Record<string, ProgramFieldError> };

export const PROGRAM_DATE_FIELDS = [
  "wish_opens_at",
  "apply_opens_at",
  "apply_closes_at",
  "cancel_deadline",
  "starts_at",
  "ends_at",
] as const;
export type ProgramDateField = (typeof PROGRAM_DATE_FIELDS)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function str(form: FormLike, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}

function list(form: FormLike, name: string): string[] {
  return form
    .getAll(name)
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter(Boolean);
}

/** "경영학과, 회계학과" → ["경영학과", "회계학과"] (쉼표·줄바꿈 구분, 중복 제거) */
export function splitList(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

/** 0 이상 정수. 빈 칸이면 null, 형식이 틀리면 NaN */
function intOrNull(value: string): number | null {
  if (value === "") return null;
  if (!/^\d+$/.test(value)) return Number.NaN;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : Number.NaN;
}

/** KST datetime-local 값 → UTC ISO. 빈 칸이면 null, 틀리면 undefined */
export function kstInputToIso(value: string): string | null | undefined {
  if (value === "") return null;
  try {
    return kstLocalToUtc(value).toISOString();
  } catch {
    return undefined;
  }
}

/** UTC 시각 → datetime-local 기본값 (한국 시간) "2027-01-12T10:00" */
export function toKstLocalInput(
  value: string | Date | null | undefined,
): string {
  if (value === null || value === undefined || value === "") return "";
  const p = toKstParts(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

function parseDates(
  form: FormLike,
  fields: readonly ProgramDateField[],
  errors: Record<string, ProgramFieldError>,
): Partial<Record<ProgramDateField, string | null>> {
  const out: Partial<Record<ProgramDateField, string | null>> = {};
  for (const f of fields) {
    const iso = kstInputToIso(str(form, f));
    if (iso === undefined) errors[f] = "invalid_datetime";
    else out[f] = iso;
  }
  if (!errors.apply_opens_at && !out.apply_opens_at)
    errors.apply_opens_at = "required";
  if (!errors.apply_closes_at && !out.apply_closes_at)
    errors.apply_closes_at = "required";
  const before = (a?: string | null, b?: string | null) =>
    a && b ? Date.parse(a) < Date.parse(b) : true;
  const notAfter = (a?: string | null, b?: string | null) =>
    a && b ? Date.parse(a) <= Date.parse(b) : true;
  if (
    !errors.apply_closes_at &&
    !before(out.apply_opens_at, out.apply_closes_at)
  )
    errors.apply_closes_at = "order";
  if (!errors.wish_opens_at && !notAfter(out.wish_opens_at, out.apply_opens_at))
    errors.wish_opens_at = "order";
  if (!errors.ends_at && !notAfter(out.starts_at, out.ends_at))
    errors.ends_at = "order";
  return out;
}

export function parseEligibility(
  form: FormLike,
  errors: Record<string, ProgramFieldError>,
): Eligibility {
  const e: Eligibility = {};
  const years = splitList(str(form, "elig_grad_years"));
  if (years.length > 0) {
    if (years.some((y) => !/^\d{4}$/.test(y)))
      errors.elig_grad_years = "invalid";
    else e.grad_years = years.map(Number).sort((a, b) => a - b);
  }
  const within = intOrNull(str(form, "elig_grad_within_months"));
  if (within !== null) {
    if (Number.isNaN(within) || within <= 0)
      errors.elig_grad_within_months = "invalid_number";
    else e.grad_within_months = within;
  }
  const depts = splitList(str(form, "elig_depts"));
  if (depts.length > 0) e.depts = depts;
  const degrees = list(form, "elig_degrees").filter((d) => DEGREE.isCode(d));
  if (degrees.length > 0) e.degrees = degrees;
  const residence = list(form, "elig_residence").filter(isResidenceStatus);
  if (residence.length > 0) e.residence_statuses = residence;
  return e;
}

export function parseProgramForm(form: FormLike): ParseResult<ProgramPayload> {
  const errors: Record<string, ProgramFieldError> = {};

  const id = str(form, "id");
  if (id && !UUID.test(id)) errors.id = "invalid";

  const type = str(form, "type");
  if (!PROGRAM_TYPE.isCode(type)) errors.type = "required";
  const title = str(form, "title");
  if (!title) errors.title = "required";
  else if (title.length > 200) errors.title = "invalid";
  const selectionType = str(form, "selection_type");
  if (!SELECTION_TYPE.isCode(selectionType)) errors.selection_type = "required";

  const region = str(form, "region");
  if (region && !ITEM_REGION.isCode(region)) errors.region = "invalid";
  const employmentType = str(form, "employment_type");
  if (employmentType && !ITEM_EMPLOYMENT_TYPE.isCode(employmentType))
    errors.employment_type = "invalid";

  const capacity = intOrNull(str(form, "capacity"));
  if (capacity === null) errors.capacity = "required";
  else if (Number.isNaN(capacity) || capacity <= 0)
    errors.capacity = "invalid_number";
  const waitlist = intOrNull(str(form, "waitlist_limit"));
  if (waitlist !== null && Number.isNaN(waitlist))
    errors.waitlist_limit = "invalid_number";
  const confirmHours = intOrNull(str(form, "confirm_hours"));
  if (
    confirmHours !== null &&
    (Number.isNaN(confirmHours) || confirmHours <= 0)
  )
    errors.confirm_hours = "invalid_number";

  const dates = parseDates(form, PROGRAM_DATE_FIELDS, errors);
  const eligibility = parseEligibility(form, errors);
  const jobTags = list(form, "job_tags").filter((tag) =>
    JOB_CATEGORY.isCode(tag),
  );

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const data: ProgramPayload = {
    type,
    title,
    org_name: str(form, "org_name") || null,
    description: str(form, "description") || null,
    location: str(form, "location") || null,
    region: region || null,
    employment_type: employmentType || null,
    job_tags: jobTags,
    selection_type: selectionType,
    capacity: capacity as number,
    waitlist_limit: waitlist,
    wish_opens_at: dates.wish_opens_at ?? null,
    apply_opens_at: dates.apply_opens_at as string,
    apply_closes_at: dates.apply_closes_at as string,
    cancel_deadline: dates.cancel_deadline ?? null,
    starts_at: dates.starts_at ?? null,
    ends_at: dates.ends_at ?? null,
    eligibility,
  };
  if (confirmHours !== null) data.confirm_hours = confirmHours;
  if (id) data.id = id;
  return { ok: true, data };
}

export type ClonePayload = {
  title?: string;
} & Partial<Record<ProgramDateField, string | null>>;

/** 복제: 날짜만 바꿔 등록 (제목은 비우면 원래 제목) */
export function parseCloneForm(form: FormLike): ParseResult<ClonePayload> {
  const errors: Record<string, ProgramFieldError> = {};
  const dates = parseDates(form, PROGRAM_DATE_FIELDS, errors);
  const title = str(form, "title");
  if (title.length > 200) errors.title = "invalid";
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const data: ClonePayload = {};
  for (const f of PROGRAM_DATE_FIELDS) if (dates[f]) data[f] = dates[f];
  if (title) data.title = title;
  return { ok: true, data };
}

/** 프로그램 행 → 폼 기본값 (수정 화면) */
export type ProgramRowLike = {
  id: string;
  type: string;
  title: string;
  org_name: string | null;
  description: string | null;
  location: string | null;
  region: string | null;
  employment_type: string | null;
  job_tags: string[] | null;
  selection_type: string;
  capacity: number;
  waitlist_limit: number | null;
  confirm_hours: number;
  wish_opens_at: string | null;
  apply_opens_at: string;
  apply_closes_at: string;
  cancel_deadline: string | null;
  starts_at: string | null;
  ends_at: string | null;
  eligibility: Eligibility | null;
};

export type ProgramFormValues = Record<string, string> & {
  job_tags_list: string;
  elig_degrees_list: string;
};

export function programToFormValues(p: ProgramRowLike): ProgramFormValues {
  const e = p.eligibility ?? {};
  return {
    id: p.id,
    type: p.type,
    title: p.title,
    org_name: p.org_name ?? "",
    description: p.description ?? "",
    location: p.location ?? "",
    region: p.region ?? "",
    employment_type: p.employment_type ?? "",
    selection_type: p.selection_type,
    capacity: String(p.capacity),
    waitlist_limit: p.waitlist_limit === null ? "" : String(p.waitlist_limit),
    confirm_hours: String(p.confirm_hours),
    wish_opens_at: toKstLocalInput(p.wish_opens_at),
    apply_opens_at: toKstLocalInput(p.apply_opens_at),
    apply_closes_at: toKstLocalInput(p.apply_closes_at),
    cancel_deadline: toKstLocalInput(p.cancel_deadline),
    starts_at: toKstLocalInput(p.starts_at),
    ends_at: toKstLocalInput(p.ends_at),
    elig_grad_years: (e.grad_years ?? []).join(", "),
    elig_grad_within_months:
      e.grad_within_months === undefined ? "" : String(e.grad_within_months),
    elig_depts: (e.depts ?? []).join(", "),
    job_tags_list: (p.job_tags ?? []).join(","),
    elig_degrees_list: (e.degrees ?? []).join(","),
    elig_residence_list: (e.residence_statuses ?? []).join(","),
  };
}
