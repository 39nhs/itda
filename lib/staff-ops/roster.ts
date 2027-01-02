/**
 * 졸업생 명단 CSV → import_roster_rows 인자.
 *
 * 첫 줄은 머리글이다. 한국어·영어 이름을 모두 받는다 (순서는 상관없음).
 *   학번(student_no), 이름(name), 생년월일(birth), 학과(dept), 학위(degree), 졸업일(grad_date), 이메일(email)
 *   선택: 구분(roster_kind) — 졸업생·재학생 (확장 X3 재학생 연계, 비우면 졸업생. DB import_roster_with_kind가 검사)
 * 생년월일은 가입할 때 본인 확인에 쓰므로 import_roster_rows가 필수로 받는다(설계서 기능 표에는 빠져 있음).
 * 칸 값 검사는 DB(import_roster_rows)가 하고 오류 행을 번호로 돌려준다. 여기서는 모양만 맞춘다.
 */
import { parseCsv } from "./csv";

export const ROSTER_COLUMNS = [
  "student_no",
  "name",
  "birth",
  "dept",
  "degree",
  "grad_date",
  "email",
] as const;
export type RosterColumn = (typeof ROSTER_COLUMNS)[number];

export const REQUIRED_ROSTER_COLUMNS: readonly RosterColumn[] = [
  "student_no",
  "name",
  "birth",
  "dept",
  "grad_date",
];

/** 한 번에 올릴 수 있는 최대 행 수 (임의 값) */
export const ROSTER_MAX_ROWS = 10_000;
/**
 * 명단 파일 최대 크기. 서버 액션이 받는 크기(next.config.ts serverActions.bodySizeLimit)보다 작아야 안내 문구가 나온다.
 * Vercel 함수가 기본으로 받는 요청이 4.5MB까지라 그 안에 둔다.
 */
export const ROSTER_MAX_BYTES = 4 * 1024 * 1024;

const HEADER_ALIASES: Record<string, RosterColumn> = {
  학번: "student_no",
  student_no: "student_no",
  이름: "name",
  성명: "name",
  name: "name",
  생년월일: "birth",
  birth: "birth",
  학과: "dept",
  전공: "dept",
  dept: "dept",
  학위: "degree",
  degree: "degree",
  졸업일: "grad_date",
  졸업일자: "grad_date",
  grad_date: "grad_date",
  이메일: "email",
  email: "email",
};

export type RosterRow = Record<RosterColumn, string> & {
  /** 구분 칸 (졸업생·재학생). 머리글에 구분 칸이 있을 때만 */
  roster_kind?: string;
};

/** 구분 칸 머리글 (확장 X3 재학생 연계) */
const KIND_HEADERS = new Set(["구분", "roster_kind", "kind"]);

export type RosterParseResult =
  | {
      ok: true;
      rows: RosterRow[];
      /** rows[i]가 파일의 몇 번째 줄인지 (머리글이 1번째 줄) */
      lines: number[];
    }
  | {
      ok: false;
      error: "empty" | "missing_columns" | "too_many_rows" | "unclosed_quote";
      missing?: RosterColumn[];
    };

/** "2001.3.4", "2001. 3. 4.", "2001/03/04", "20010304" → "2001-03-04". 못 읽으면 그대로 둔다(DB가 오류 행으로 돌려준다). */
export function normalizeDate(value: string): string {
  const v = value.trim();
  let m = /^(\d{4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})\s*\.?$/.exec(v);
  if (!m) m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (!m) return v;
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

function headerKey(raw: string): RosterColumn | undefined {
  const k = raw.trim().replace(/\s+/g, "").toLowerCase();
  return HEADER_ALIASES[k];
}

export function parseRosterCsv(text: string): RosterParseResult {
  let table: string[][];
  try {
    table = parseCsv(text);
  } catch {
    return { ok: false, error: "unclosed_quote" };
  }
  if (table.length < 2) return { ok: false, error: "empty" };

  const header = table[0].map(headerKey);
  const kindIdx = table[0].findIndex((h) =>
    KIND_HEADERS.has(h.trim().replace(/\s+/g, "").toLowerCase()),
  );
  const missing = REQUIRED_ROSTER_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0)
    return { ok: false, error: "missing_columns", missing };

  const rows: RosterRow[] = [];
  const lines: number[] = [];
  for (let i = 1; i < table.length; i += 1) {
    const cells = table[i];
    if (cells.every((c) => c.trim() === "")) continue;
    const row = Object.fromEntries(
      ROSTER_COLUMNS.map((c) => [c, ""]),
    ) as RosterRow;
    header.forEach((col, idx) => {
      if (col) row[col] = (cells[idx] ?? "").trim();
    });
    // 가입 본인 확인(lib/security/validation.ts studentNoSchema)이 학번 영문을 대문자로 맞춰 보내므로 명단도 같게
    row.student_no = row.student_no.toUpperCase();
    if (kindIdx >= 0) row.roster_kind = (cells[kindIdx] ?? "").trim();
    row.birth = normalizeDate(row.birth);
    row.grad_date = normalizeDate(row.grad_date);
    rows.push(row);
    lines.push(i + 1);
  }
  if (rows.length === 0) return { ok: false, error: "empty" };
  if (rows.length > ROSTER_MAX_ROWS)
    return { ok: false, error: "too_many_rows" };
  return { ok: true, rows, lines };
}

/** import_roster_rows가 돌려주는 오류 행 */
export type RosterRowError = {
  row: number;
  student_no: string | null;
  code: string;
};
