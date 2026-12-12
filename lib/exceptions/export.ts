/**
 * 내 정보 내려받기 (설계서 "예외 상황 > 내 정보 열람·다운로드 요청": 내 프로필·체크인·신청 기록을 JSON/CSV로, 확장 X15).
 *
 * DB 함수 export_my_data()가 돌려준 묶음을 파일 글로 바꾸는 순수 함수만 둔다 (라우트: /settings/export/download).
 * - JSON: 받은 묶음 그대로 (코드 값). 시각은 UTC ISO 그대로 둔다.
 * - CSV: 항목마다 파일 하나. 머리글과 코드 값은 한국어 라벨로, 시각은 한국 시간(KST)으로 바꾼다.
 *   CSV 주입 방지와 BOM은 lib/staff-ops/csv.ts toCsv가 맡는다.
 */
import {
  APPLICATION_STATUS,
  APPROVAL_STATUS,
  CHECKIN_NEED,
  CHECKIN_STAGE,
  CHECKIN_STATUS,
  DEGREE,
  DESIRED_EMPLOYMENT_TYPE,
  DESIRED_REGION,
  GRADUATE_STATUS,
  JOB_CATEGORY,
  PROGRAM_TYPE,
  SELECTION_TYPE,
} from "@/lib/codes";
import { formatKstDate, formatKstDateTime } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/i18n";
import { residenceLabel } from "@/lib/scoring/residence";
import { toCsv } from "@/lib/staff-ops/csv";

export type ExportPart = "all" | "profile" | "checkins" | "applications";
export type ExportFormat = "json" | "csv";

export const EXPORT_PARTS: readonly ExportPart[] = [
  "all",
  "profile",
  "checkins",
  "applications",
];

type Row = Record<string, unknown>;

export interface MyDataExport {
  generated_at: string;
  profile: Row;
  checkins: Row[];
  applications: Row[];
}

/** 쿼리 값 → 형식·항목. 모르는 값이면 null */
export function parseExportRequest(
  format: string | null,
  part: string | null,
): { format: ExportFormat; part: ExportPart } | null {
  const f = format ?? "json";
  const p = part ?? "all";
  if (f !== "json" && f !== "csv") return null;
  if (!(EXPORT_PARTS as readonly string[]).includes(p)) return null;
  // CSV는 표 하나씩만
  if (f === "csv" && p === "all") return null;
  return { format: f, part: p as ExportPart };
}

/** 파일 이름 (예: itda-my-data-checkins-20261213.csv). 날짜는 한국 날짜 */
export function exportFileName(
  part: ExportPart,
  format: ExportFormat,
  at: Date | string,
): string {
  const d = formatKstDate(at).replace(/\D/g, "").slice(0, 8);
  return `itda-my-data-${part}-${d}.${format}`;
}

function time(v: unknown): string {
  if (typeof v !== "string" || v === "") return "";
  try {
    return formatKstDateTime(v);
  } catch {
    return v;
  }
}

function list(v: unknown, label: (c: string) => string | undefined): string {
  return Array.isArray(v)
    ? v.map((x) => label(String(x)) ?? String(x)).join(", ")
    : "";
}

function code(v: unknown, label: (c: string) => string | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  return label(String(v)) ?? String(v);
}

const C = "graduate.exceptions.export.csv";
const head = (k: string) => t(`${C}.${k}` as MessageKey);

const PROFILE_FIELDS = [
  "name",
  "email",
  "student_no",
  "dept",
  "degree",
  "grad_date",
  "residence_status",
  "phone",
  "status",
  "approval_status",
  "consent_at",
  "created_at",
] as const;

function profileValue(field: (typeof PROFILE_FIELDS)[number], p: Row): string {
  const v = p[field];
  switch (field) {
    case "degree":
      return code(v, DEGREE.label);
    case "residence_status":
      return code(v ?? "citizen", residenceLabel);
    case "status":
      return code(v, GRADUATE_STATUS.label);
    case "approval_status":
      return code(v, APPROVAL_STATUS.label);
    case "consent_at":
    case "created_at":
      return time(v);
    default:
      return v === null || v === undefined ? "" : String(v);
  }
}

const CHECKIN_FIELDS = [
  "created_at",
  "status",
  "desired_jobs",
  "desired_region",
  "desired_employment_type",
  "stage",
  "needs",
  "mood",
  "memo",
] as const;

function checkinValue(field: (typeof CHECKIN_FIELDS)[number], c: Row): string {
  const v = c[field];
  switch (field) {
    case "created_at":
      return time(v);
    case "status":
      return code(v, CHECKIN_STATUS.label);
    case "desired_jobs":
      return list(v, JOB_CATEGORY.label);
    case "desired_region":
      return code(v, DESIRED_REGION.label);
    case "desired_employment_type":
      return code(v, DESIRED_EMPLOYMENT_TYPE.label);
    case "stage":
      return code(v, CHECKIN_STAGE.label);
    case "needs":
      return list(v, CHECKIN_NEED.label);
    default:
      return v === null || v === undefined ? "" : String(v);
  }
}

const APPLICATION_FIELDS = [
  "applied_at",
  "program_title",
  "program_type",
  "selection_type",
  "status",
  "decided_at",
  "confirmed_at",
  "waitlist_no",
  "score",
  "late_cancel",
] as const;

function applicationValue(
  field: (typeof APPLICATION_FIELDS)[number],
  a: Row,
): string {
  const v = a[field];
  switch (field) {
    case "applied_at":
    case "decided_at":
    case "confirmed_at":
      return time(v);
    case "program_type":
      return code(v, PROGRAM_TYPE.label);
    case "selection_type":
      return code(v, SELECTION_TYPE.label);
    case "status":
      return code(v, APPLICATION_STATUS.label);
    case "late_cancel":
      return v === true ? head("yes") : "";
    default:
      return v === null || v === undefined ? "" : String(v);
  }
}

/** 표 하나를 CSV 글로 */
export function exportCsv(
  data: MyDataExport,
  part: Exclude<ExportPart, "all">,
): string {
  if (part === "profile") {
    return toCsv([
      [head("field"), head("value")],
      ...PROFILE_FIELDS.map((f) => [
        head(`profile.${f}`),
        profileValue(f, data.profile ?? {}),
      ]),
    ]);
  }
  if (part === "checkins") {
    return toCsv([
      CHECKIN_FIELDS.map((f) => head(`checkins.${f}`)),
      ...(data.checkins ?? []).map((c) =>
        CHECKIN_FIELDS.map((f) => checkinValue(f, c)),
      ),
    ]);
  }
  return toCsv([
    APPLICATION_FIELDS.map((f) => head(`applications.${f}`)),
    ...(data.applications ?? []).map((a) =>
      APPLICATION_FIELDS.map((f) => applicationValue(f, a)),
    ),
  ]);
}

/** JSON 글 (전체 또는 한 항목) */
export function exportJson(data: MyDataExport, part: ExportPart): string {
  const body =
    part === "all"
      ? data
      : { generated_at: data.generated_at, [part]: data[part] };
  return JSON.stringify(body, null, 2);
}
