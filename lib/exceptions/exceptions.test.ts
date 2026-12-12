import { describe, expect, it, vi } from "vitest";
import { errorMessage } from "@/lib/programs/errors";
import {
  eligibilityFailures,
  eligibilityReasonTexts,
} from "@/lib/programs/view";
import type { RpcClient } from "@/lib/security/rpc";
import { exceptionsErrorMessage, resultAppealErrorMessage } from "./errors";
import {
  exportCsv,
  exportFileName,
  exportJson,
  parseExportRequest,
  type MyDataExport,
} from "./export";
import {
  deleteGraduateByExternalRequest,
  isExternalDeleteReasonCode,
} from "./external-delete";
import { residenceRuleText } from "./residence-text";

const DATA: MyDataExport = {
  generated_at: "2026-12-13T03:00:00Z",
  profile: {
    name: "가상 졸업생",
    email: "grad@example.test",
    student_no: "S0000001",
    dept: "경영학과",
    degree: "bachelor",
    grad_date: "2025-02-20",
    residence_status: null,
    phone: "=1+1",
    status: "active",
    approval_status: "approved",
    consent_at: "2026-01-02T00:00:00Z",
    created_at: "2026-01-02T00:00:00Z",
  },
  checkins: [
    {
      created_at: "2026-03-01T01:00:00Z",
      status: "job_seeking",
      desired_jobs: [],
      desired_region: "capital",
      desired_employment_type: null,
      stage: "documents",
      needs: ["counseling", "job_info"],
      mood: 3,
      memo: "쉼표, 들어간 메모",
    },
  ],
  applications: [
    {
      applied_at: "2026-04-01T01:00:00Z",
      program_title: "가상 인턴십",
      program_type: "internship",
      selection_type: "selective",
      status: "company_cancelled",
      decided_at: null,
      confirmed_at: null,
      waitlist_no: null,
      score: 70,
      late_cancel: false,
    },
  ],
};

describe("내 정보 내려받기", () => {
  it("요청 값 검사: CSV는 표 하나씩", () => {
    expect(parseExportRequest(null, null)).toEqual({
      format: "json",
      part: "all",
    });
    expect(parseExportRequest("csv", "checkins")).toEqual({
      format: "csv",
      part: "checkins",
    });
    expect(parseExportRequest("csv", "all")).toBeNull();
    expect(parseExportRequest("xml", "all")).toBeNull();
    expect(parseExportRequest("json", "secrets")).toBeNull();
  });

  it("파일 이름은 한국 날짜", () => {
    expect(exportFileName("checkins", "csv", "2026-12-12T16:00:00Z")).toBe(
      "itda-my-data-checkins-20261213.csv",
    );
  });

  it("프로필 CSV: 라벨, KST, 수식 주입 방지, 기록 없는 체류 자격은 내국인", () => {
    const csv = exportCsv(DATA, "profile");
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe("항목,값");
    expect(lines).toContain("학위,학사");
    expect(lines).toContain("체류 자격,내국인");
    expect(lines).toContain("연락처,'=1+1");
    expect(csv).toContain("KST");
  });

  it("체크인·신청 CSV", () => {
    const ck = exportCsv(DATA, "checkins").slice(1).split("\r\n");
    expect(ck[0].split(",")[0]).toBe("체크인 시각");
    expect(ck[1]).toContain("구직 중");
    expect(ck[1]).toContain('"쉼표, 들어간 메모"');
    const ap = exportCsv(DATA, "applications").slice(1).split("\r\n");
    expect(ap[1]).toContain("기업 사정 취소");
    expect(ap[1]).toContain("선발형");
  });

  it("JSON: 전체 또는 한 항목", () => {
    expect(JSON.parse(exportJson(DATA, "all"))).toEqual(DATA);
    expect(Object.keys(JSON.parse(exportJson(DATA, "checkins")))).toEqual([
      "generated_at",
      "checkins",
    ]);
  });
});

function fakeRpc(result: {
  data?: unknown;
  error?: { message: string; details?: string };
}) {
  const calls: Array<{ fn: string; args?: Record<string, unknown> }> = [];
  const client: RpcClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      return { data: result.data ?? null, error: result.error ?? null };
    },
  };
  return { client, calls };
}

describe("외부 요청 삭제", () => {
  const input = {
    graduateId: "11111111-2222-4333-8444-555555555555",
    reasonCode: "deceased" as const,
    reason: "유족 요청 (공문 확인)",
  };

  it("RPC → 증빙 파일 → 로그인 계정 순서", async () => {
    const { client, calls } = fakeRpc({
      data: {
        already_deleted: false,
        cancelled_applications: 2,
        cancelled_sessions: 1,
      },
    });
    const removeFiles = vi.fn(async () => ({ error: null }));
    const deleteAuthUser = vi.fn(async () => ({ error: null }));
    const r = await deleteGraduateByExternalRequest(
      {
        admin: client,
        listFolder: async (prefix) =>
          prefix === input.graduateId
            ? [
                { name: "appeals", isFolder: true },
                { name: "a.pdf", isFolder: false },
              ]
            : [{ name: "b.png", isFolder: false }],
        removeFiles,
        deleteAuthUser,
      },
      input,
    );
    expect(calls[0]).toEqual({
      fn: "admin_delete_graduate",
      args: {
        p_graduate_id: input.graduateId,
        p_reason_code: "deceased",
        p_reason: input.reason,
      },
    });
    expect(removeFiles).toHaveBeenCalledWith([
      `${input.graduateId}/appeals/b.png`,
      `${input.graduateId}/a.pdf`,
    ]);
    expect(deleteAuthUser).toHaveBeenCalledWith(input.graduateId);
    expect(r).toEqual({
      ok: true,
      alreadyDeleted: false,
      cancelledApplications: 2,
      cancelledSessions: 1,
      removedFiles: 2,
    });
  });

  it("RPC가 거절하면 파일·계정은 건드리지 않는다", async () => {
    const { client } = fakeRpc({ error: { message: "forbidden" } });
    const deleteAuthUser = vi.fn(async () => ({ error: null }));
    const r = await deleteGraduateByExternalRequest(
      {
        admin: client,
        listFolder: async () => [],
        removeFiles: async () => ({ error: null }),
        deleteAuthUser,
      },
      input,
    );
    expect(r).toMatchObject({ ok: false, code: "forbidden", step: "rpc" });
    expect(deleteAuthUser).not.toHaveBeenCalled();
  });

  it("계정 정리 실패는 단계와 함께 돌려준다", async () => {
    const { client } = fakeRpc({ data: { already_deleted: true } });
    const r = await deleteGraduateByExternalRequest(
      {
        admin: client,
        listFolder: async () => [],
        removeFiles: async () => ({ error: null }),
        deleteAuthUser: async () => ({ error: "boom" }),
      },
      input,
    );
    expect(r).toMatchObject({
      ok: false,
      code: "auth_error",
      step: "auth_user",
    });
  });

  it("요청 종류 코드", () => {
    expect(isExternalDeleteReasonCode("deceased")).toBe(true);
    expect(isExternalDeleteReasonCode("x")).toBe(false);
  });
});

describe("문구", () => {
  it("신청 자동 차단 오류 문구에 끝 시각(KST)", () => {
    const m = errorMessage({
      code: "apply_blocked",
      detail: "2026-12-13T03:30:00Z",
    });
    expect(m).toContain("12:30");
    expect(errorMessage({ code: "apply_blocked", detail: null })).toContain(
      "조금 뒤에",
    );
  });

  it("체류 자격 미달 이유 문구 (신청 화면)", () => {
    const e = { residence_statuses: ["d10", "f2"] };
    expect(residenceRuleText(e.residence_statuses)).toBe(
      "D-10(구직)·F-2(거주) 체류 자격만 가능",
    );
    expect(eligibilityReasonTexts(["residence"], e)).toEqual([
      "D-10(구직)·F-2(거주) 체류 자격만 가능",
    ]);
    expect(
      eligibilityFailures(
        {
          dept: "경영학과",
          degree: "bachelor",
          grad_date: "2025-02-20",
          residence_status: "d2",
        },
        e,
        Date.parse("2026-12-13T00:00:00Z"),
      ),
    ).toEqual(["residence"]);
  });

  it("상담사 화면 오류 문구: 새 코드와 DETAIL", () => {
    expect(exceptionsErrorMessage({ message: "not_published" })).toContain(
      "발표",
    );
    expect(
      exceptionsErrorMessage({
        message: "invalid_input",
        details: "thresholds",
      }),
    ).toContain("기준점");
    expect(exceptionsErrorMessage({ message: "forbidden" })).toBeTruthy();
  });

  it("졸업생 이의 신청 오류 문구", () => {
    expect(resultAppealErrorMessage({ message: "appeal_exists" })).toContain(
      "이미",
    );
    expect(resultAppealErrorMessage({ message: "weird" })).toContain(
      "보내지 못했어요",
    );
  });
});
