import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkEligibility } from "@/lib/scoring/common";
import type { Eligibility } from "@/lib/scoring/types";
import { createTestDb, type TestDb } from "./harness";

/**
 * 자격 판정 TS·SQL 일치 (체류 자격 확장 포함).
 * - TS: lib/scoring/common.ts checkEligibility
 * - SQL: check_eligibility_full (선발 점수가 쓰는 selection_check_eligibility + 체류 자격),
 *        program_eligibility_failures + residence_ineligible (신청·관심 담기 경로: 엔진 검사 + 트리거)
 * 학위 조건의 문구는 TS가 코드를, SQL이 라벨을 쓰는 기존 차이가 있어 학위 미달 사례는 실패 코드만 비교한다.
 */

type Case = {
  name: string;
  grad: {
    dept: string;
    degree: string;
    grad_date: string;
    residence_status?: string | null;
  };
  elig: Eligibility;
  at: string;
};

const base = { dept: "경영학과", degree: "bachelor", grad_date: "2025-02-20" };
const AT = "2026-12-13T03:00:00Z";

const CASES: Case[] = [
  { name: "조건 없음", grad: base, elig: {}, at: AT },
  {
    name: "체류 자격 조건, 기록 없음(내국인) 통과",
    grad: base,
    elig: { residence_statuses: ["citizen", "d10"] },
    at: AT,
  },
  {
    name: "체류 자격 조건, 기록 없음 미달",
    grad: base,
    elig: { residence_statuses: ["d10"] },
    at: AT,
  },
  {
    name: "D-2 미달",
    grad: { ...base, residence_status: "d2" },
    elig: { residence_statuses: ["d10", "f2"] },
    at: AT,
  },
  {
    name: "D-10 통과",
    grad: { ...base, residence_status: "d10" },
    elig: { residence_statuses: ["d10", "f2"] },
    at: AT,
  },
  {
    name: "빈 체류 자격 목록은 조건 없음",
    grad: { ...base, residence_status: "d2" },
    elig: { residence_statuses: [] },
    at: AT,
  },
  {
    name: "여러 조건 동시 미달 (순서 유지)",
    grad: { ...base, residence_status: "other" },
    elig: {
      grad_years: [2024],
      grad_within_months: 12,
      depts: ["컴퓨터공학과"],
      residence_statuses: ["citizen"],
    },
    at: AT,
  },
  {
    name: "졸업 2년 이내 경계",
    grad: { ...base, grad_date: "2024-12-13" },
    elig: { grad_within_months: 24 },
    at: AT,
  },
  {
    name: "졸업 2년 넘음",
    grad: { ...base, grad_date: "2024-12-12" },
    elig: { grad_within_months: 24 },
    at: AT,
  },
  {
    name: "졸업 예정(졸업일 전)",
    grad: { ...base, grad_date: "2027-02-20" },
    elig: { grad_within_months: 6, grad_years: [2027] },
    at: AT,
  },
  {
    name: "학과 통과 + 체류 자격 미달",
    grad: { ...base, residence_status: "f6" },
    elig: { depts: ["경영학과"], residence_statuses: ["f2", "f5"] },
    at: AT,
  },
  {
    name: "학위 미달 + 체류 자격 미달 (코드만 비교)",
    grad: { ...base, degree: "master", residence_status: "d2" },
    elig: { degrees: ["bachelor"], residence_statuses: ["d10"] },
    at: AT,
  },
];

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.close();
});

describe("자격 판정 TS·SQL 일치", () => {
  it.each(CASES)("$name", async (c) => {
    const ts = checkEligibility(c.grad, c.elig, c.at);
    const [{ r, engine, residence }] = await t.sql<{
      r: { eligible: boolean; failures: string[]; messages: string[] };
      engine: string[];
      residence: boolean;
    }>(
      `select public.check_eligibility_full($1, $2, $3::date, $4, $5::jsonb, $6::timestamptz) as r,
              public.program_eligibility_failures($1, $2, $3::date, $5::jsonb, $6::timestamptz) as engine,
              public.residence_ineligible($4, $5::jsonb) as residence`,
      [
        c.grad.dept,
        c.grad.degree,
        c.grad.grad_date,
        c.grad.residence_status ?? null,
        JSON.stringify(c.elig),
        c.at,
      ],
    );
    expect(r.eligible).toBe(ts.eligible);
    expect(r.failures).toEqual(ts.failures);
    if (!ts.failures.includes("degree"))
      expect(r.messages).toEqual(ts.messages);
    // 신청 경로: 엔진 검사 + 체류 자격 트리거
    expect([...engine, ...(residence ? ["residence"] : [])]).toEqual(
      ts.failures,
    );
  });
});
