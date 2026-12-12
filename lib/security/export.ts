/**
 * 내보내기 통제 (설계서 "보안 기능 > 내보내기 통제"): CSV 내보내기는 관리자만, 사유 입력 필수,
 * 파일에 내보낸 사람과 시각 표시, 감사 로그 기록.
 *
 * 내보내기 서버 액션(export_report, 화면 작업자 몫)의 순서:
 *   1. `exportReasonSchema`로 사유를 검사한다(빈 값이면 화면에 오류).
 *   2. `recordExport(supabase, {kind, reason, rowCount, params})` — DB record_export가 관리자인지, 사유가 있는지
 *      다시 확인하고 감사 로그(action = 'export')를 남긴 뒤 내보낸 사람·시각을 돌려준다.
 *   3. `buildAuditedCsv({columns, rows, meta})` — 파일 머리에 내보낸 사람·시각·사유·감사 로그 번호를 넣는다.
 *
 * 통계 화면의 보고서 내보내기(app/(staff)/staff/stats/actions.ts)는 행과 감사 로그를 한 트랜잭션에서 만드는
 * export_report_rows를 쓰므로 recordExport는 부르지 않고(감사 로그 두 번 방지) 사유 검사와 파일 형식만 여기 것을 쓴다.
 * 행 데이터는 관리자 세션으로 읽으므로 RLS가 그대로 적용된다.
 */
import { formatKstDateTime } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/i18n";
import { callRpc, type RpcClient } from "./rpc";
import { exportReasonSchema, parseInput } from "./validation";

export type ExportRecord = {
  auditId: number;
  exportedBy: string;
  exportedByName: string | null;
  /** UTC ISO */
  exportedAt: string;
};

export type RecordExportInput = {
  /** 보고서 종류 (영문 소문자·숫자·밑줄, 예: dept_status, program_applications, employment_verified) */
  kind: string;
  reason: unknown;
  rowCount?: number | null;
  /** 기간·학과 같은 조건 (감사 로그에 남는다) */
  params?: Record<string, unknown>;
};

export type RecordExportResult =
  | { ok: true; record: ExportRecord }
  | { ok: false; code: "invalid_input"; fields: Record<string, string> };

/**
 * 사유를 검사하고 DB에 내보내기를 기록한다. 관리자가 아니면 SecurityRpcError(forbidden)를 던진다.
 */
export async function recordExport(
  client: RpcClient,
  input: RecordExportInput,
): Promise<RecordExportResult> {
  const parsed = parseInput(exportReasonSchema, input.reason);
  if (!parsed.ok)
    return {
      ok: false,
      code: "invalid_input",
      fields: { reason: parsed.fields._ ?? "required" },
    };
  const r = await callRpc<{
    audit_id: number;
    exported_by: string;
    exported_by_name: string | null;
    exported_at: string;
  }>(client, "record_export", {
    p_kind: input.kind,
    p_reason: parsed.data,
    p_row_count: input.rowCount ?? null,
    p_params: input.params ?? {},
  });
  return {
    ok: true,
    record: {
      auditId: Number(r.audit_id),
      exportedBy: r.exported_by,
      exportedByName: r.exported_by_name,
      exportedAt: new Date(r.exported_at).toISOString(),
    },
  };
}

export type CsvColumn<Row> = {
  /** 머리글 */
  label: string;
  /** 값 꺼내기 */
  value: (row: Row) => unknown;
};

/** 스프레드시트가 수식으로 읽는 첫 글자 (CSV 수식 주입 방지) */
const FORMULA_START = /^[=+\-@\t\r]/;
/** 숫자 모양(-10, 3.5)은 수식이 아니므로 그대로 둔다 */
const NUMERIC = /^-?\d+(\.\d+)?$/;

/**
 * CSV 칸 하나 (모든 CSV 내보내기가 이 함수를 쓴다: 보고서, 명단 오류 파일 등).
 * 수식처럼 시작하면 앞에 '를 붙이고(숫자 모양은 그대로), 쉼표·따옴표·줄바꿈이 있으면 따옴표로 감싼다.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_START.test(s) && !NUMERIC.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function csvLine(cells: readonly unknown[]): string {
  return cells.map(csvCell).join(",");
}

/** 행 목록을 CSV 글로. 엑셀에서 한글이 깨지지 않게 UTF-8 BOM을 붙이고 줄은 CRLF로 끝낸다. */
export function toCsv(rows: readonly (readonly unknown[])[]): string {
  return "\uFEFF" + rows.map(csvLine).join("\r\n") + "\r\n";
}

/** 파일 머리에 넣을 내보내기 정보. auditId가 없는 경로(export_report_rows)는 null */
export type AuditedCsvMeta = Omit<ExportRecord, "auditId"> & {
  auditId: number | null;
  /** 내보내기 사유 */
  reason?: string | null;
  /** 조건(기간 등) 한 줄 */
  range?: string | null;
  /** 맨 끝 안내 한 줄 (내부 업무용 등) */
  notice?: string | null;
};

/**
 * 내보낸 사람·시각·사유가 머리에 들어간 CSV 문자열 (설계서 "내보내기 통제"의 파일 형식은 이것 하나다).
 *
 *   # 보고서: 학과별 현황
 *   # 기간 (KST): 2026-01-01 ~ 2026-01-31      (range가 있을 때)
 *   # 내보낸 사람: 관리자 가나
 *   # 내보낸 시각: 2026년 12월 13일 (일) 15:05 KST
 *   # 사유: 월간 보고                          (reason이 있을 때)
 *   # 감사 로그 번호: 123                      (auditId가 있을 때)
 *   # 내부 업무용 ...                          (notice가 있을 때)
 *   (빈 줄)
 *   머리글,...
 */
export function buildAuditedCsv<Row>(input: {
  title: string;
  columns: CsvColumn<Row>[];
  rows: Row[];
  meta: AuditedCsvMeta;
}): string {
  const { title, columns, rows, meta } = input;
  const line = (key: MessageKey, value: string) => [`# ${t(key)}: ${value}`];
  const header: string[][] = [
    line("staff.ops.report.meta.title", title),
    ...(meta.range ? [line("staff.ops.report.meta.range", meta.range)] : []),
    line(
      "staff.ops.report.meta.exportedBy",
      meta.exportedByName ?? meta.exportedBy,
    ),
    line(
      "staff.ops.report.meta.exportedAt",
      formatKstDateTime(meta.exportedAt),
    ),
    ...(meta.reason ? [line("staff.ops.report.meta.reason", meta.reason)] : []),
    ...(meta.auditId != null
      ? [line("staff.ops.report.meta.auditId", String(meta.auditId))]
      : []),
    ...(meta.notice ? [[`# ${meta.notice}`]] : []),
    [],
  ];
  return toCsv([
    ...header,
    columns.map((c) => c.label),
    ...rows.map((row) => columns.map((c) => c.value(row))),
  ]);
}

/** 내려받을 파일 이름: itda-<kind>-<YYYYMMDD-HHmm(KST)>.csv */
export function exportFileName(
  kind: string,
  exportedAt: string | Date,
): string {
  const d = new Date(new Date(exportedAt).getTime() + 9 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
  return `itda-${kind.replace(/[^a-z0-9_]/g, "")}-${stamp}.csv`;
}
