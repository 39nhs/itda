/**
 * 내보내기 통제 (설계서 "보안 기능 > 내보내기 통제"): CSV 내보내기는 관리자만, 사유 입력 필수,
 * 파일에 내보낸 사람과 시각 표시, 감사 로그 기록.
 *
 * 내보내기 서버 액션(export_report, 화면 작업자 몫)의 순서:
 *   1. `exportReasonSchema`로 사유를 검사한다(빈 값이면 화면에 오류).
 *   2. `recordExport(supabase, {kind, reason, rowCount, params})` — DB record_export가 관리자인지, 사유가 있는지
 *      다시 확인하고 감사 로그(action = 'export')를 남긴 뒤 내보낸 사람·시각을 돌려준다.
 *   3. `buildAuditedCsv({columns, rows, meta})` — 파일 머리에 내보낸 사람·시각·감사 로그 번호를 넣는다.
 * 행 데이터는 관리자 세션으로 읽으므로 RLS가 그대로 적용된다.
 */
import { formatKstDateTime } from "@/lib/datetime";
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
  value: (row: Row) => string | number | boolean | null | undefined | Date;
};

/** 스프레드시트가 수식으로 읽는 첫 글자 (CSV 수식 주입 방지) */
const FORMULA_START = /^[=+\-@\t\r]/;

/** CSV 칸 하나. 수식처럼 시작하면 앞에 '를 붙이고, 쉼표·따옴표·줄바꿈이 있으면 따옴표로 감싼다. */
export function csvCell(
  value: string | number | boolean | null | undefined | Date,
): string {
  if (value == null) return "";
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (typeof value === "string" && FORMULA_START.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function csvLine(
  cells: Array<string | number | boolean | null | undefined | Date>,
): string {
  return cells.map(csvCell).join(",");
}

/**
 * 내보낸 사람·시각이 머리에 들어간 CSV 문자열. 엑셀에서 한글이 깨지지 않게 UTF-8 BOM을 붙이고 줄은 CRLF로 끝낸다.
 *
 *   # 잇다 내보내기: 학과별 현황
 *   # 내보낸 사람: 관리자 가나
 *   # 내보낸 시각: 2026년 12월 13일 (일) 15:05 KST
 *   # 감사 로그 번호: 123
 *   (빈 줄)
 *   머리글,...
 */
export function buildAuditedCsv<Row>(input: {
  title: string;
  columns: CsvColumn<Row>[];
  rows: Row[];
  meta: ExportRecord;
}): string {
  const { title, columns, rows, meta } = input;
  const header = [
    `# 잇다 내보내기: ${title}`,
    `# 내보낸 사람: ${meta.exportedByName ?? meta.exportedBy}`,
    `# 내보낸 시각: ${formatKstDateTime(meta.exportedAt)}`,
    `# 감사 로그 번호: ${meta.auditId}`,
    "",
  ].map((line) => (line === "" ? "" : csvCell(line)));
  const body = [
    csvLine(columns.map((c) => c.label)),
    ...rows.map((row) => csvLine(columns.map((c) => c.value(row)))),
  ];
  return "﻿" + [...header, ...body].join("\r\n") + "\r\n";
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
