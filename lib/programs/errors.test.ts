import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findBannedTerms, hasMessage, t } from "@/lib/i18n";
import {
  RPC_ERROR_CODES,
  detailNumber,
  detailTime,
  errorMessage,
  errorMessageKey,
  offersNextRoundAlert,
  parseRpcError,
} from "./errors";

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");

/** 마이그레이션 SQL에서 함수 본문을 꺼낸다 (create function public.<name>( ... $$; 까지) */
function functionBody(file: string, name: string): string {
  const sql = readFileSync(join(MIGRATIONS, file), "utf8");
  const start = sql.indexOf(`create function public.${name}(`);
  if (start < 0) throw new Error(`${name} 없음`);
  const firstDollar = sql.indexOf("$$", start);
  const end = sql.indexOf("$$;", firstDollar + 2);
  return sql.slice(start, end);
}

function raisedCodes(body: string): string[] {
  return [...body.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]);
}

describe("RPC 오류 파싱", () => {
  it("supabase-js 오류에서 코드와 DETAIL을 꺼낸다", () => {
    expect(
      parseRpcError({
        message: "penalized",
        details: "2026-12-20 01:00:00+00",
        code: "P0001",
      }),
    ).toEqual({
      code: "penalized",
      detail: "2026-12-20 01:00:00+00",
    });
    expect(parseRpcError({ message: "closed", details: null })).toEqual({
      code: "closed",
      detail: null,
    });
    expect(parseRpcError({ message: "limit_exceeded", details: "" })).toEqual({
      code: "limit_exceeded",
      detail: null,
    });
  });

  it("모르는 오류는 unknown, 연결 실패는 network", () => {
    expect(parseRpcError({ message: "duplicate key value" })).toEqual({
      code: "unknown",
      detail: null,
    });
    expect(parseRpcError({ message: "TypeError: fetch failed" })).toEqual({
      code: "network",
      detail: null,
    });
    expect(parseRpcError(null)).toEqual({ code: "unknown", detail: null });
    expect(parseRpcError("oops")).toEqual({ code: "unknown", detail: null });
  });

  it("DETAIL 시각은 KST로, infinity와 잘못된 값은 null", () => {
    expect(detailTime("2026-12-20 01:00:00+00")).toBe(
      "12월 20일 (일) 10:00 KST",
    );
    expect(detailTime("infinity")).toBeNull();
    expect(detailTime("not a date")).toBeNull();
    expect(detailTime(null)).toBeNull();
    expect(detailNumber("3")).toBe(3);
    expect(detailNumber("x")).toBeNull();
  });
});

describe("오류 코드 → 문구", () => {
  it("졸업생 RPC가 낼 수 있는 오류 코드를 모두 안다 (마이그레이션 함수 본문과 대조)", () => {
    const engine = "20261215001000_program_apply_engine.sql";
    const bodies = [
      functionBody(engine, "toggle_wishlist"),
      functionBody(engine, "apply_to_program"),
      functionBody(engine, "cancel_application"),
      functionBody(engine, "confirm_selection"),
      functionBody(engine, "confirm_application_core"),
      functionBody(engine, "choose_between"),
      functionBody(engine, "request_next_round_alert"),
      functionBody("20261215002000_selection.sql", "submit_appeal"),
    ];
    const codes = new Set(bodies.flatMap(raisedCodes));
    expect(codes.size).toBeGreaterThan(10);
    for (const code of codes) expect(RPC_ERROR_CODES).toContain(code);
  });

  it("모든 코드가 있는 문구 키로 이어지고, unknown 문구로 빠지지 않는다", () => {
    for (const code of RPC_ERROR_CODES) {
      const { key } = errorMessageKey({ code, detail: null });
      expect(hasMessage(key), `${code} → ${key}`).toBe(true);
      expect(key).not.toBe("graduate.programs.errors.unknown");
    }
  });

  it("문구에 졸업생 금지어가 없다", () => {
    for (const code of [...RPC_ERROR_CODES, "network", "unknown"] as const) {
      expect(
        findBannedTerms(errorMessage({ code, detail: null }), "graduate"),
      ).toEqual([]);
    }
  });

  it("penalized는 제한 종료일을 KST로 보여 준다", () => {
    expect(
      errorMessage({ code: "penalized", detail: "2026-12-20T01:00:00Z" }),
    ).toBe(
      "12월 20일 (일) 10:00 KST까지 선발형 신청이 제한돼요. 선착순 프로그램은 신청할 수 있어요.",
    );
    expect(errorMessageKey({ code: "penalized", detail: "infinity" }).key).toBe(
      "graduate.programs.errors.penalizedNoDate",
    );
  });

  it("not_open은 오픈 시각을, 담기에서는 담기 시작 시각을 보여 준다", () => {
    expect(
      errorMessage({ code: "not_open", detail: "2026-12-15 01:00:00+00" }),
    ).toBe("아직 열리지 않았어요. 12월 15일 (화) 10:00 KST에 열려요.");
    expect(
      errorMessage(
        { code: "not_open", detail: "2026-12-15 01:00:00+00" },
        { action: "wishlist" },
      ),
    ).toBe("관심 담기는 12월 15일 (화) 10:00 KST부터 할 수 있어요.");
    expect(errorMessage({ code: "not_open", detail: null })).toBe(
      t("graduate.programs.errors.notOpenNoDate"),
    );
  });

  it("한도 오류는 DETAIL의 한도 숫자를 쓰고, 없으면 숫자 없는 문구", () => {
    expect(errorMessage({ code: "limit_exceeded", detail: "3" })).toContain(
      "동시에 3개까지",
    );
    expect(errorMessageKey({ code: "limit_exceeded", detail: null }).key).toBe(
      "graduate.programs.errors.limitExceededNoNumber",
    );
    expect(errorMessage({ code: "wishlist_full", detail: "10" })).toContain(
      "10개까지",
    );
  });

  it("closed는 운영 취소를 구분하고, forbidden은 가입 거절을 구분한다", () => {
    expect(
      errorMessageKey({ code: "closed", detail: "program_cancelled" }).key,
    ).toBe("graduate.programs.errors.programCancelled");
    expect(errorMessageKey({ code: "closed", detail: null }).key).toBe(
      "graduate.programs.errors.closed",
    );
    expect(
      errorMessageKey({ code: "forbidden", detail: "registration_rejected" })
        .key,
    ).toBe("graduate.programs.errors.registrationRejected");
  });

  it("not_eligible은 화면이 넘긴 이유를 붙인다", () => {
    expect(
      errorMessage(
        { code: "not_eligible", detail: "grad_within" },
        { eligibilityReasons: ["졸업 2년 이내만 가능"] },
      ),
    ).toBe("신청 자격이 맞지 않아요: 졸업 2년 이내만 가능");
    expect(errorMessage({ code: "not_eligible", detail: null })).toBe(
      "신청 자격이 맞지 않아요.",
    );
  });

  it("대기 마감은 '대기 마감' 문구와 다음 회차 알림 버튼", () => {
    expect(
      errorMessage({
        code: "waitlist_full",
        detail: "next_round_alert_available",
      }),
    ).toContain("대기 마감");
    expect(offersNextRoundAlert({ code: "waitlist_full", detail: null })).toBe(
      true,
    );
    expect(offersNextRoundAlert({ code: "closed", detail: null })).toBe(false);
  });

  it("연결 끊김은 내 신청 현황에서 확인하라고 안내한다", () => {
    expect(errorMessage({ code: "network", detail: null })).toContain(
      "내 신청 현황에서 결과를 확인",
    );
  });

  it("이의 신청 사유가 너무 길면 따로 안내한다", () => {
    expect(
      errorMessageKey({ code: "invalid_input", detail: "reason_too_long" }).key,
    ).toBe("graduate.programs.errors.reasonTooLong");
  });
});

describe("계정당 속도 제한 (rate_limited)", () => {
  it("다시 시도까지 남은 초를 문구에 넣는다", () => {
    expect(errorMessage({ code: "rate_limited", detail: "42" })).toContain(
      "42초",
    );
    expect(errorMessageKey({ code: "rate_limited", detail: null }).key).toBe(
      "graduate.programs.errors.rateLimitedNoNumber",
    );
  });
});
