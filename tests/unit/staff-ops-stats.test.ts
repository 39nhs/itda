import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/staff-ops/csv";
import {
  buildReportCsv,
  isReportType,
  reportCellValue,
  reportFileName,
} from "@/lib/staff-ops/report";
import {
  buildApplicantRows,
  canRecordAttendance,
  countDrafts,
  publishWarnings,
  selectionPhase,
  type ApplicationRow,
  type DraftRow,
} from "@/lib/staff-ops/selection";
import {
  defaultStatsRange,
  formatCount,
  formatRate,
  formatRatio,
  resolveStatsRange,
  shareOfMax,
} from "@/lib/staff-ops/stats";

const NOW = new Date("2026-12-13T03:00:00Z"); // 2026-12-13 12:00 KST

describe("통계 기간", () => {
  it("기본: 이번 달을 포함한 최근 6개월, 한국 날짜 기준", () => {
    expect(defaultStatsRange(NOW)).toEqual({
      fromDate: "2026-07-01",
      toDate: "2026-12-13",
    });
    // UTC로는 12일이지만 한국 날짜로는 13일
    expect(defaultStatsRange(new Date("2026-12-12T16:00:00Z")).toDate).toBe(
      "2026-12-13",
    );
  });

  it("입력 날짜(끝 날짜 포함)를 [from, to) UTC로", () => {
    expect(resolveStatsRange("2026-01-01", "2026-01-31", NOW)).toEqual({
      fromDate: "2026-01-01",
      toDate: "2026-01-31",
      fromIso: "2025-12-31T15:00:00.000Z",
      toIso: "2026-01-31T15:00:00.000Z",
      corrected: false,
    });
  });

  it("틀린 형식, 뒤집힌 순서, 3년 넘는 기간은 기본 기간으로", () => {
    expect(resolveStatsRange("x", undefined, NOW)).toMatchObject({
      fromDate: "2026-07-01",
      corrected: true,
    });
    expect(resolveStatsRange("2026-05-01", "2026-04-01", NOW)).toMatchObject({
      fromDate: "2026-07-01",
      corrected: true,
    });
    expect(resolveStatsRange("2020-01-01", "2026-01-01", NOW).corrected).toBe(
      true,
    );
    expect(resolveStatsRange(undefined, undefined, NOW).corrected).toBe(false);
  });
});

describe("통계 칸 표시", () => {
  it("5명 미만·없음·숫자", () => {
    expect(formatCount("<5", "5명 미만")).toBe("5명 미만");
    expect(formatCount(null, "5명 미만")).toBe("–");
    expect(formatCount(1234, "5명 미만")).toBe("1,234");
    expect(formatRate(45.5, "5명 미만")).toBe("45.5%");
    expect(formatRate("<5", "5명 미만")).toBe("5명 미만");
    expect(formatRatio(2.345)).toBe("2.35 : 1");
    expect(shareOfMax(5, [5, 10])).toBe(50);
    expect(shareOfMax(0, [0])).toBe(0);
  });
});

describe("보고서 CSV", () => {
  it("머리에 내보낸 사람·시각·사유·기간, 칸은 한국어 머리글과 표시값", () => {
    const csv = buildReportCsv(
      {
        type: "programs",
        from: "2025-12-31T15:00:00Z",
        to: "2026-01-31T15:00:00Z",
        exported_at: "2026-12-13T03:00:00Z",
        exported_by: "u1",
        exported_by_name: "가상 관리자",
        reason: "월간 보고",
        columns: [
          "title",
          "type",
          "apply_opens_at",
          "completed",
          "completion_rate",
        ],
        rows: [
          {
            title: "=가상",
            type: "internship",
            apply_opens_at: "2026-01-12T01:00:00Z",
            completed: "<5",
            completion_rate: null,
          },
        ],
      },
      { fromDate: "2026-01-01", toDate: "2026-01-31" },
    );
    const rows = parseCsv(csv);
    // 파일 머리는 lib/security/export.ts buildAuditedCsv 형식 (한 칸짜리 "# 라벨: 값" 줄)
    expect(rows[0]).toEqual(["# 보고서: 프로그램별 신청·수료"]);
    expect(rows[1]).toEqual(["# 기간 (KST): 2026-01-01 ~ 2026-01-31"]);
    expect(rows[2]).toEqual(["# 내보낸 사람: 가상 관리자"]);
    expect(rows[3]).toEqual(["# 내보낸 시각: 2026년 12월 13일 (일) 12:00 KST"]);
    expect(rows[4]).toEqual(["# 사유: 월간 보고"]);
    expect(rows[5][0]).toMatch(/^# 내부 업무용/);
    const header = rows.findIndex((r) => r[0] === "프로그램");
    expect(rows[header]).toEqual([
      "프로그램",
      "유형",
      "신청 오픈",
      "수료 수",
      "수료율(%)",
    ]);
    expect(rows[header + 1]).toEqual([
      "'=가상",
      "인턴십",
      "2026년 1월 12일 (월) 10:00 KST",
      "5명 미만",
      "",
    ]);
  });

  it("칸 값과 파일 이름", () => {
    expect(reportCellValue("has_proof", true)).toBe("예");
    expect(reportCellValue("status", "paused")).toBe("신청 일시 중지");
    expect(reportCellValue("selection_type", "referral")).toBe("추천형");
    expect(reportCellValue("ratio", 1.5)).toBe("1.5");
    expect(reportFileName("employments", "2026-12-12T16:00:00Z")).toBe(
      "itda-report-employments-20261213.csv",
    );
    expect(isReportType("departments")).toBe(true);
    expect(isReportType("users")).toBe(false);
  });
});

describe("선발 명단", () => {
  const app = (
    id: string,
    score: number | null,
    applied: string,
    status = "submitted",
  ): ApplicationRow => ({
    id,
    graduate_id: `g-${id}`,
    status,
    applied_at: applied,
    waitlist_no: null,
    score,
    score_detail: null,
    confirm_due_at: null,
    confirmed_at: null,
  });
  const draft = (
    id: string,
    status: DraftRow["status"],
    rank: number | null,
    eligible = true,
  ): DraftRow => ({
    application_id: id,
    status,
    rank,
    waitlist_no: null,
    eligible,
    adjusted: false,
    adjust_reason: null,
  });

  it("초안 순위 → 점수 → 신청 시각 순, 취소된 신청은 뒤로, 프로필을 붙인다", () => {
    const rows = buildApplicantRows(
      [
        app("a", 50, "2026-01-01T00:00:01Z"),
        app("b", 90, "2026-01-01T00:00:02Z"),
        app("c", 70, "2026-01-01T00:00:00Z", "cancelled"),
        app("d", 50, "2026-01-01T00:00:00Z"),
        app("e", null, "2026-01-01T00:00:00Z"),
      ],
      [
        draft("b", "selected", 2),
        draft("a", "selected", 1),
        draft("d", "rejected", null, false),
      ],
      [
        {
          graduate_id: "g-a",
          name: "가상A",
          dept: "학과",
          desired_jobs: ["it"],
        },
      ],
    );
    expect(rows.map((r) => r.id)).toEqual(["a", "b", "d", "e", "c"]);
    expect(rows[0]).toMatchObject({
      name: "가상A",
      dept: "학과",
      desiredJobs: ["it"],
      scoreValue: 50,
    });
    expect(rows[3].desiredJobs).toEqual([]);
  });

  it("점수는 numeric 문자열로 와도 숫자로 본다", () => {
    const [r] = buildApplicantRows(
      [{ ...app("x", null, "2026-01-01T00:00:00Z"), score: "85" }],
      [],
      [],
    );
    expect(r.scoreValue).toBe(85);
  });

  it("초안 수, 발표 전 경고, 단계, 출석 기록 가능 상태", () => {
    const counts = countDrafts([
      draft("a", "selected", 1),
      draft("b", "pending", 2),
      draft("c", "selected", 3),
    ]);
    expect(counts).toEqual({
      selected: 2,
      waitlisted: 0,
      rejected: 0,
      pending: 1,
    });
    expect(publishWarnings(counts, 1, 3)).toEqual([
      "over_capacity",
      "pending_left",
    ]);
    expect(
      publishWarnings(
        { selected: 0, waitlisted: 0, rejected: 2, pending: 0 },
        5,
        1,
      ),
    ).toEqual(["no_selection"]);
    expect(
      publishWarnings(
        { selected: 0, waitlisted: 0, rejected: 2, pending: 0 },
        5,
        0,
      ),
    ).toEqual([]);
    expect(selectionPhase("first_come", null)).toBe("first_come");
    expect(selectionPhase("selective", null)).toBe("not_run");
    expect(selectionPhase("referral", { published_at: null })).toBe("drafted");
    expect(selectionPhase("selective", { published_at: "2026-01-01" })).toBe(
      "published",
    );
    expect(
      ["confirmed", "completed", "no_show", "selected"].map(
        canRecordAttendance,
      ),
    ).toEqual([true, true, true, false]);
  });
});
