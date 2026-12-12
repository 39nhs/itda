import { describe, expect, it } from "vitest";
import {
  buildAuditedCsv,
  csvCell,
  exportFileName,
  recordExport,
} from "./export";
import type { RpcClient } from "./rpc";

const meta = {
  auditId: 42,
  exportedBy: "11111111-2222-4333-8444-555555555555",
  exportedByName: "관리자 가나",
  exportedAt: "2027-03-02T06:05:00.000Z", // KST 15:05
};

describe("buildAuditedCsv: 파일 머리에 내보낸 사람·시각", () => {
  const csv = buildAuditedCsv({
    title: "학과별 현황",
    columns: [
      { label: "학과", value: (r: { dept: string; n: number }) => r.dept },
      { label: "인원", value: (r) => r.n },
    ],
    rows: [
      { dept: "가상학과", n: 3 },
      { dept: "쉼표, 학과", n: 1 },
    ],
    meta,
  });

  it("UTF-8 BOM, CRLF, 머리 4줄 + 빈 줄 + 표", () => {
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual([
      "# 보고서: 학과별 현황",
      "# 내보낸 사람: 관리자 가나",
      "# 내보낸 시각: 2027년 3월 2일 (화) 15:05 KST",
      "# 감사 로그 번호: 42",
      "",
      "학과,인원",
      "가상학과,3",
      '"쉼표, 학과",1',
      "",
    ]);
  });

  it("이름이 없으면 사용자 id를 쓴다", () => {
    const c = buildAuditedCsv({
      title: "x",
      columns: [],
      rows: [],
      meta: { ...meta, exportedByName: null },
    });
    expect(c).toContain(`# 내보낸 사람: ${meta.exportedBy}`);
  });
});

describe("buildAuditedCsv: 사유·기간·안내 줄 (통계 보고서 내보내기도 이 형식)", () => {
  it("있는 것만 순서대로 넣고 감사 로그 번호가 없으면 뺀다", () => {
    const c = buildAuditedCsv({
      title: "학과별 현황",
      columns: [{ label: "학과", value: (r: { d: string }) => r.d }],
      rows: [{ d: "가상학과" }],
      meta: {
        ...meta,
        auditId: null,
        reason: "월간 보고",
        range: "2026-01-01 ~ 2026-01-31",
        notice: "내부 업무용",
      },
    });
    expect(c.slice(1).split("\r\n")).toEqual([
      "# 보고서: 학과별 현황",
      "# 기간 (KST): 2026-01-01 ~ 2026-01-31",
      "# 내보낸 사람: 관리자 가나",
      "# 내보낸 시각: 2027년 3월 2일 (화) 15:05 KST",
      "# 사유: 월간 보고",
      "# 내부 업무용",
      "",
      "학과",
      "가상학과",
      "",
    ]);
  });
});

describe("csvCell: 따옴표 처리와 수식 주입 방지", () => {
  it.each([
    ["보통", "보통"],
    ['따옴표"있음', '"따옴표""있음"'],
    ["줄\n바꿈", '"줄\n바꿈"'],
    ['=HYPERLINK("http://x")', '"\'=HYPERLINK(""http://x"")"'],
    ["+1234", "'+1234"],
    ["-cmd", "'-cmd"],
    ["@SUM(A1)", "'@SUM(A1)"],
  ])("%j → %j", (v, out) => {
    expect(csvCell(v)).toBe(out);
  });
  it("숫자 음수는 그대로, null은 빈 칸", () => {
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(null)).toBe("");
    expect(csvCell(true)).toBe("true");
    expect(csvCell("-10")).toBe("-10");
  });
});

describe("recordExport: 사유를 먼저 검사한다", () => {
  it("사유가 비면 RPC를 부르지 않는다", async () => {
    let called = false;
    const client: RpcClient = {
      rpc: async () => {
        called = true;
        return { data: null, error: null };
      },
    };
    expect(
      await recordExport(client, { kind: "dept_status", reason: "" }),
    ).toEqual({
      ok: false,
      code: "invalid_input",
      fields: { reason: "required" },
    });
    expect(called).toBe(false);
  });
});

describe("exportFileName", () => {
  it("한국 시간 기준 날짜·시각", () => {
    expect(exportFileName("dept_status", meta.exportedAt)).toBe(
      "itda-dept_status-20270302-1505.csv",
    );
    expect(exportFileName("../etc", meta.exportedAt)).toBe(
      "itda-etc-20270302-1505.csv",
    );
  });
});
