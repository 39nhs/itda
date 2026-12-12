import { describe, expect, it } from "vitest";
import { findBannedTerms, listMessages } from "@/lib/i18n";
import { renderEmail } from "@/lib/notify/templates";
import { buildAuditedCsv } from "@/lib/security/export";
import {
  casesText,
  cellText,
  changeText,
  employmentCsvColumns,
  formatMonth,
  isMonth,
  pickReport,
  rateText,
  recommendFieldError,
  splitList,
  type EmploymentStatRow,
} from "./dept-report";

describe("학과 리포트 표시 (5명 미만 가리기)", () => {
  it('"<5"는 "5명 미만"으로, 숫자는 단위를 붙여, 없으면 -', () => {
    expect(cellText("<5")).toBe("5명 미만");
    expect(cellText(12)).toBe("12명");
    expect(cellText(0)).toBe("0명");
    expect(cellText(null)).toBe("-");
    expect(casesText(1234)).toBe("1,234건");
    expect(rateText(83.3)).toBe("83.3%");
    expect(rateText("<5")).toBe("5명 미만");
    expect(changeText(3)).toBe("+3명");
    expect(changeText(-2)).toBe("-2명");
    expect(changeText("<5")).toBe("5명 미만");
  });

  it("달 형식", () => {
    expect(isMonth("2026-11")).toBe(true);
    expect(isMonth("2026-13")).toBe(false);
    expect(formatMonth("2026-01")).toBe("2026년 1월");
  });

  it("학과·달 고르기: 없는 학과는 첫 학과, 달이 없으면 그 학과의 최근 달", () => {
    const months = { 가: ["2026-11", "2026-10"], 나: ["2026-11"] };
    expect(pickReport(["가", "나"], months, {})).toEqual({
      dept: "가",
      month: "2026-11",
    });
    expect(
      pickReport(["가", "나"], months, { dept: "나", month: "2026-10" }),
    ).toEqual({ dept: "나", month: "2026-10" });
    expect(pickReport(["가"], months, { dept: "다", month: "x" })).toEqual({
      dept: "가",
      month: "2026-11",
    });
    expect(pickReport([], months, { dept: "가" })).toEqual({
      dept: null,
      month: null,
    });
  });

  it("쉼표 목록 나누기", () => {
    expect(splitList(" 데이터, 분석 ,,데이터\n마케팅")).toEqual([
      "데이터",
      "분석",
      "마케팅",
    ]);
  });

  it("추천 요청 칸 오류 문구", () => {
    expect(recommendFieldError("source_url")).toMatch(/http/);
    expect(recommendFieldError("unknown")).toBeNull();
    expect(recommendFieldError(null)).toBeNull();
  });
});

describe("취업통계 대응 CSV", () => {
  it("학번·회사·직무·입사일·확인 방법을 내보낸 사람·시각 머리와 함께 쓴다", () => {
    const rows: EmploymentStatRow[] = [
      {
        student_no: "20190001",
        company: "=가상 회사",
        job_title: "마케팅",
        start_date: "2026-11-01",
        verify_method: "proof",
        verified_at: "2026-11-10T01:00:00Z",
        end_date: null,
      },
      {
        student_no: "20190002",
        company: "가상, 기관",
        job_title: null,
        start_date: null,
        verify_method: "counselor",
        verified_at: "2026-11-11T01:00:00Z",
        end_date: null,
      },
    ];
    const csv = buildAuditedCsv({
      title: "취업통계 대응 취업 확인 목록",
      columns: employmentCsvColumns(),
      rows,
      meta: {
        auditId: 7,
        exportedBy: "u1",
        exportedByName: "관리자 가나",
        exportedAt: "2026-12-01T00:00:00Z",
      },
    });
    const lines = csv.replace(/^﻿/, "").split("\r\n");
    expect(lines[1]).toBe("# 내보낸 사람: 관리자 가나");
    expect(lines[3]).toBe("# 감사 로그 번호: 7");
    expect(lines[5]).toBe(
      "학번,회사,직무,입사일,확인 방법,확인 시각(KST),퇴사일",
    );
    expect(lines[6]).toMatch(
      /^20190001,'=가상 회사,마케팅,2026-11-01,증빙 확인,/,
    );
    expect(lines[7]).toMatch(
      /^20190002,"가상, 기관",,,본인 등록 \+ 상담사 확인,/,
    );
  });
});

describe("문구", () => {
  it("학과 리포트 문구(staff.reports.*)에 금지어가 없다", () => {
    const hits = listMessages()
      .filter((m) => m.key.startsWith("staff.reports."))
      .flatMap((m) => findBannedTerms(m.value, "staff"));
    expect(hits).toEqual([]);
  });

  it("학과 리포트 알림 메일: 교수는 학과·달 링크, 관리자는 학과 수", () => {
    const prof = renderEmail(
      "dept_report",
      { dept: "가상학과", month: "2026-11" },
      { appUrl: "https://itda.example.test", recipientRole: "professor" },
    );
    expect(prof.usedDefault).toBe(false);
    expect(prof.subject).toContain("가상학과 2026-11");
    expect(prof.text).toContain(
      `/staff/reports?dept=${encodeURIComponent("가상학과")}&month=2026-11`,
    );
    const admin = renderEmail(
      "dept_report",
      { month: "2026-11", dept_count: 4 },
      { appUrl: "https://itda.example.test", recipientRole: "admin" },
    );
    expect(admin.subject).toContain("4개");
  });
});
