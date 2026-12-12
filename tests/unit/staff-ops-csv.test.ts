import { describe, expect, it } from "vitest";
import { CsvParseError, csvCell, parseCsv, toCsv } from "@/lib/staff-ops/csv";
import { normalizeDate, parseRosterCsv } from "@/lib/staff-ops/roster";

describe("parseCsv", () => {
  it("쉼표·따옴표·줄바꿈·CRLF·BOM을 읽는다", () => {
    const text = '﻿a,b,c\r\n1,"x, y","줄\n바꿈"\r\n2,"따옴표 ""안""",\r\n';
    expect(parseCsv(text)).toEqual([
      ["a", "b", "c"],
      ["1", "x, y", "줄\n바꿈"],
      ["2", '따옴표 "안"', ""],
    ]);
  });

  it("빈 줄은 건너뛰고 마지막 줄바꿈이 없어도 읽는다", () => {
    expect(parseCsv("a,b\n\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("닫히지 않은 따옴표는 오류", () => {
    expect(() => parseCsv('a,"b\n1,2')).toThrow(CsvParseError);
  });
});

describe("toCsv / csvCell", () => {
  it("특수 문자가 있는 칸만 감싸고 BOM·CRLF를 붙인다", () => {
    expect(
      toCsv([
        ["a", 'b"c', "d,e"],
        [1, null, true],
      ]),
    ).toBe('﻿a,"b""c","d,e"\r\n1,,true\r\n');
  });

  it("수식으로 읽힐 수 있는 칸 앞에 작은따옴표를 붙인다 (음수는 그대로)", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("+82")).toBe("'+82");
    expect(csvCell("-10")).toBe("-10");
    expect(csvCell("-1+1")).toBe("'-1+1");
  });

  it("쓴 것을 다시 읽으면 같다", () => {
    const rows = [
      ["학번", "이름"],
      ["S1", '가"나, 다'],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});

describe("명단 CSV (parseRosterCsv)", () => {
  it("한국어 머리글을 받고 순서와 상관없이 칸을 맞춘다", () => {
    const text =
      "이름,학번,학과,생년월일,졸업일,이메일,학위\n가상 하나,S001,가상학과,2001.3.4,2026/02/20,a@example.test,석사\n";
    const r = parseRosterCsv(text);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows).toEqual([
      {
        student_no: "S001",
        name: "가상 하나",
        birth: "2001-03-04",
        dept: "가상학과",
        degree: "석사",
        grad_date: "2026-02-20",
        email: "a@example.test",
      },
    ]);
    expect(r.lines).toEqual([2]);
  });

  it("영어 머리글, 빈 줄 건너뛰기, 줄 번호 유지", () => {
    const text =
      "student_no,name,birth,dept,grad_date\nS1,A,2000-01-01,D,2025-02-20\n,,,,\nS2,B,2000-01-02,D,2025-02-20\n";
    const r = parseRosterCsv(text);
    expect(r.ok && r.rows.map((x) => x.student_no)).toEqual(["S1", "S2"]);
    expect(r.ok && r.lines).toEqual([2, 4]);
    expect(r.ok && r.rows[0].degree).toBe("");
  });

  it("필수 머리글이 없으면 빠진 칸을 알려 준다", () => {
    const r = parseRosterCsv("학번,이름,학과\nS1,A,D\n");
    expect(r).toEqual({
      ok: false,
      error: "missing_columns",
      missing: ["birth", "grad_date"],
    });
  });

  it("내용이 없거나 따옴표가 깨지면 오류", () => {
    expect(parseRosterCsv("학번,이름,생년월일,학과,졸업일\n")).toEqual({
      ok: false,
      error: "empty",
    });
    expect(parseRosterCsv('학번,이름\n"S1,A')).toEqual({
      ok: false,
      error: "unclosed_quote",
    });
  });

  it("날짜 모양 맞추기", () => {
    expect(normalizeDate("20260220")).toBe("2026-02-20");
    expect(normalizeDate("2026. 2. 20.")).toBe("2026-02-20");
    expect(normalizeDate("2026.2.20.")).toBe("2026-02-20");
    expect(normalizeDate("모름")).toBe("모름");
  });
});
