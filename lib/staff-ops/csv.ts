/**
 * 작은 CSV 읽기·쓰기 (외부 패키지 없이).
 *
 * - 읽기: RFC 4180 모양. 쉼표 구분, 큰따옴표로 감싼 칸(안의 쉼표·줄바꿈·"" 허용), CRLF/LF, 앞의 BOM 제거.
 *   완전히 빈 줄은 건너뛴다.
 * - 쓰기: 쉼표·따옴표·줄바꿈이 있는 칸은 감싸고, 엑셀 수식으로 읽힐 수 있는 칸(=, +, -, @, 탭, CR로 시작)은
 *   앞에 작은따옴표를 붙여 수식 실행을 막는다(CSV 주입 방지). 엑셀이 한글을 읽도록 BOM을 붙인다.
 */

export class CsvParseError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
    this.name = "CsvParseError";
  }
}

/** CSV 글을 행(칸 배열) 목록으로. 닫히지 않은 따옴표면 CsvParseError. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let quoteStartLine = 1;
  let fieldStarted = false;

  const endField = () => {
    row.push(field);
    field = "";
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    if (!(row.length === 1 && row[0] === "")) rows.push(row);
    row = [];
  };

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n") line += 1;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      quoteStartLine = line;
    } else if (ch === ",") {
      endField();
    } else if (ch === "\r") {
      // CRLF의 CR은 버린다. 홀로 있는 CR도 줄바꿈으로 본다.
      if (src[i + 1] !== "\n") {
        endRow();
        line += 1;
      }
    } else if (ch === "\n") {
      endRow();
      line += 1;
    } else {
      field += ch;
      fieldStarted = true;
    }
  }
  if (inQuotes) {
    throw new CsvParseError("unclosed_quote", quoteStartLine);
  }
  if (field !== "" || fieldStarted || row.length > 0) endRow();
  return rows;
}

const FORMULA_START = /^[=+\-@\t\r]/;

/** 칸 하나를 CSV 표기로 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = typeof value === "string" ? value : String(value);
  if (FORMULA_START.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 행 목록을 CSV 글로 (BOM + CRLF) */
export function toCsv(rows: readonly (readonly unknown[])[]): string {
  return `﻿${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
