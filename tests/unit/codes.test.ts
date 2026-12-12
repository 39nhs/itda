import { describe, expect, it } from "vitest";
import {
  APPLICATION_STATUS,
  CHECKIN_NEED,
  CHECKIN_STAGE,
  CHECKIN_STATUS,
  DESIRED_EMPLOYMENT_TYPE,
  DESIRED_REGION,
  GRADUATE_STATUS,
  ITEM_KIND,
  JOB_CATEGORY,
  PROGRAM_TYPE,
  RISK_LEVEL,
  SELECTION_TYPE,
  fromScoringItemKind,
  fromScoringRiskLevel,
  toScoringApplication,
  toScoringCheckin,
  toScoringGraduate,
  toScoringItemKind,
  toScoringJobPosting,
  toScoringProgram,
  toScoringRiskLevel,
} from "@/lib/codes";
import {
  APPLICATION_STATUSES,
  CHECKIN_NEEDS,
  CHECKIN_STAGES,
  CHECKIN_STATUSES,
  DESIRED_REGIONS,
  EMPLOYMENT_TYPES,
  GRADUATE_STATUSES,
  PROGRAM_TYPES,
} from "@/lib/scoring/types";
import { computeRisk } from "@/lib/scoring/risk";
import { recommend, recommendationReason } from "@/lib/scoring/recommend";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("변환표: 설계서 선택지를 빠짐없이 덮는다", () => {
  it.each([
    ["체크인 상태 10개", CHECKIN_STATUS, CHECKIN_STATUSES, 10],
    ["단계 5개", CHECKIN_STAGE, CHECKIN_STAGES, 5],
    ["도움 8개", CHECKIN_NEED, CHECKIN_NEEDS, 8],
    ["희망 지역 4개", DESIRED_REGION, DESIRED_REGIONS, 4],
    ["희망 고용형태 4개", DESIRED_EMPLOYMENT_TYPE, EMPLOYMENT_TYPES, 4],
    ["졸업생 상태 8개", GRADUATE_STATUS, GRADUATE_STATUSES, 8],
    [
      "신청 상태 11개 (확장 X15 기업 사정 취소 포함)",
      APPLICATION_STATUS,
      APPLICATION_STATUSES,
      11,
    ],
    ["프로그램 유형 5개", PROGRAM_TYPE, PROGRAM_TYPES, 5],
  ] as const)("%s", (_name, table, labels, n) => {
    expect(table.codes).toHaveLength(n);
    expect(table.codes.map((c) => table.labels[c as never])).toEqual([
      ...labels,
    ]);
  });

  it("직무 대분류 12개, 위험 등급 3개, 선발 방식 3개", () => {
    expect(JOB_CATEGORY.codes).toHaveLength(12);
    expect(RISK_LEVEL.options).toEqual([
      { value: "watch", label: "관심" },
      { value: "caution", label: "주의" },
      { value: "urgent", label: "긴급" },
    ]);
    expect(SELECTION_TYPE.toLabel("selective")).toBe("선발형");
  });

  it("코드↔라벨 왕복, 모르는 값", () => {
    for (const c of CHECKIN_STATUS.codes) {
      expect(CHECKIN_STATUS.toCode(CHECKIN_STATUS.toLabel(c))).toBe(c);
    }
    expect(CHECKIN_STATUS.label("nope")).toBeUndefined();
    expect(CHECKIN_STATUS.code("없는 라벨")).toBeUndefined();
    expect(() => CHECKIN_STATUS.toLabel("nope")).toThrow(/모르는 코드/);
    expect(() => GRADUATE_STATUS.toCode("없음")).toThrow(/모르는 라벨/);
    expect(CHECKIN_STATUS.isCode("military")).toBe(true);
    expect(CHECKIN_STATUS.isCode("toString")).toBe(false);
  });

  it("추천 유형 = 프로그램 유형 + 채용공고", () => {
    expect(ITEM_KIND.codes).toEqual([...PROGRAM_TYPE.codes, "job_posting"]);
    expect(toScoringItemKind("job_posting")).toBe("채용공고");
    expect(fromScoringItemKind("교육")).toBe("training");
    expect(fromScoringRiskLevel("긴급")).toBe("urgent");
    expect(toScoringRiskLevel("caution")).toBe("주의");
  });
});

describe("DB 체크 제약과 같은 코드", () => {
  const core = readFileSync(
    join(
      __dirname,
      "..",
      "..",
      "supabase",
      "migrations",
      "20261214000100_core_tables.sql",
    ),
    "utf8",
  );
  const inList = (col: string) => {
    const m = new RegExp(
      `${col}[^\\n]*?check \\(\\s*${col.split(" ")[0]} in \\(([^)]*)\\)`,
      "s",
    ).exec(core);
    return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : null;
  };

  it("checkins.status, graduates.status 등", () => {
    const checkinStatus = /status in \(\s*('job_seeking'[^)]*)\)/.exec(
      core,
    )![1];
    expect([...checkinStatus.matchAll(/'([^']+)'/g)].map((x) => x[1])).toEqual([
      ...CHECKIN_STATUS.codes,
    ]);
    const gradStatus = /status in \(('invited'[^)]*)\)/.exec(core)![1];
    expect([...gradStatus.matchAll(/'([^']+)'/g)].map((x) => x[1])).toEqual([
      ...GRADUATE_STATUS.codes,
    ]);
    expect(inList("desired_region text")).toEqual([...DESIRED_REGION.codes]);
    expect(inList("desired_employment_type text")).toEqual([
      ...DESIRED_EMPLOYMENT_TYPE.codes,
    ]);
    expect(inList("stage text")).toEqual([...CHECKIN_STAGE.codes]);
  });
});

describe("lib/scoring 입력 변환", () => {
  const NOW = new Date("2026-12-13T01:00:00Z");

  it("데모 졸업생 행을 넣으면 위험도 긴급", () => {
    const r = computeRisk({
      graduate: toScoringGraduate({
        user_id: "g",
        dept: "가상학과",
        degree: "bachelor",
        grad_date: "2026-05-01",
        status: "active",
      }),
      latestCheckin: toScoringCheckin({
        status: "job_seeking",
        desired_jobs: ["marketing"],
        desired_region: "any",
        desired_employment_type: null,
        stage: "documents",
        needs: ["document_review"],
        mood: 2,
        created_at: NOW,
      }),
      counselingCount: 0,
      now: NOW,
    });
    expect(fromScoringRiskLevel(r.level)).toBe("urgent");
    expect(r.reasons.map((x) => x.code)).toEqual([
      "unemployed_6m",
      "low_mood",
      "no_counseling",
    ]);
  });

  it("체크인·프로그램·공고·신청 행 변환과 추천 이유 문장", () => {
    const checkin = toScoringCheckin({
      status: "job_seeking",
      desired_jobs: ["marketing", "unknown_job"],
      desired_region: "daegu_gyeongbuk",
      desired_employment_type: "intern",
      stage: "documents",
      needs: ["document_review"],
      mood: 4,
      created_at: NOW,
    });
    expect(checkin.desired_jobs).toEqual(["마케팅", "unknown_job"]);
    const program = toScoringProgram({
      id: "p",
      type: "training",
      title: "교육",
      job_tags: ["marketing"],
      selection_type: "first_come",
      capacity: 10,
      apply_opens_at: "2026-12-01T00:00:00Z",
      apply_closes_at: "2027-01-30T00:00:00Z",
      starts_at: null,
      ends_at: null,
      eligibility: null,
      region: "online",
      employment_type: null,
      status: "active",
    });
    expect(program).toMatchObject({
      type: "교육",
      region: "온라인",
      status: "운영",
      selection_type: "선착순",
    });
    expect("stats" in program).toBe(false);
    const posting = toScoringJobPosting({
      id: "j",
      company: "가상기업",
      title: "공고",
      tags: ["sales"],
      region: "capital",
      deadline: null,
    });
    expect(posting.tags).toEqual(["영업"]);
    expect(
      toScoringApplication({
        program_id: "x",
        status: "confirmed",
        selection_type: "selective",
        starts_at: null,
        ends_at: null,
      }),
    ).toEqual({
      program_id: "x",
      status: "확정",
      selection_type: "선발형",
      starts_at: null,
      ends_at: null,
    });

    const r = recommend({
      graduate: toScoringGraduate({
        user_id: "g",
        dept: "d",
        degree: "bachelor",
        grad_date: "2025-02-20",
        status: "active",
      }),
      checkin,
      programs: [program],
      jobPostings: [posting],
      applications: [],
      penalties: [],
      dismissedKinds: [],
      now: NOW,
    });
    expect(recommendationReason(r.ranked[0])).toBe(
      "희망하신 마케팅 직무와 같고, 지금 서류 준비 단계에 맞는 교육 프로그램이에요.",
    );
  });

  it("졸업일이 없으면 미취업 기간 점수 없음", () => {
    const g = toScoringGraduate({
      user_id: "g",
      dept: null,
      degree: null,
      grad_date: null,
      status: "invited",
    });
    expect(g.status).toBe("초대됨");
    const r = computeRisk({
      graduate: g,
      latestCheckin: null,
      counselingCount: 1,
      now: NOW,
    });
    expect(r.score).toBe(0);
  });

  it("모르는 상태 코드는 오류", () => {
    expect(() =>
      toScoringGraduate({
        user_id: "g",
        dept: null,
        degree: null,
        grad_date: null,
        status: "weird",
      }),
    ).toThrow();
  });
});
