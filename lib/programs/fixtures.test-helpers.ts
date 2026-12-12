/** 프로그램 화면 단위 테스트용 가짜 데이터 (실제 개인정보 없음) */
import type {
  MyApplication,
  ProgramCardData,
  ProgramRow,
  ProgramStatsRow,
} from "./types";

export const NOW = Date.parse("2026-12-14T01:00:00Z"); // 2026-12-14 10:00 KST

export function program(over: Partial<ProgramRow> = {}): ProgramRow {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    type: "training",
    title: "데이터 분석 직무교육",
    org_name: "가상 교육원",
    job_tags: ["it"],
    selection_type: "first_come",
    capacity: 10,
    waitlist_limit: null,
    wish_opens_at: null,
    apply_opens_at: "2026-12-13T01:00:00Z",
    apply_closes_at: "2026-12-20T01:00:00Z",
    confirm_hours: 48,
    cancel_deadline: null,
    starts_at: "2027-01-05T00:00:00Z",
    ends_at: "2027-01-09T09:00:00Z",
    eligibility: {},
    description: null,
    location: null,
    region: null,
    employment_type: null,
    status: "active",
    created_at: "2026-12-01T00:00:00Z",
    series_id: null,
    ...over,
  };
}

export function stats(over: Partial<ProgramStatsRow> = {}): ProgramStatsRow {
  return {
    program_id: "00000000-0000-4000-8000-000000000001",
    wish_count: 0,
    applied_count: 0,
    confirmed_count: 0,
    waitlist_count: 0,
    capacity: 10,
    ratio: 0,
    expected_ratio: 0,
    remaining: 10,
    series_id: null,
    prev_program_id: null,
    prev_ratio: null,
    prev_cutoff_score: null,
    waitlist_remaining: null,
    ...over,
  };
}

export function application(over: Partial<MyApplication> = {}): MyApplication {
  return {
    id: "10000000-0000-4000-8000-000000000001",
    program_id: "00000000-0000-4000-8000-000000000001",
    status: "submitted",
    waitlist_no: null,
    applied_at: "2026-12-13T01:00:01Z",
    decided_at: null,
    confirm_due_at: null,
    confirmed_at: null,
    late_cancel: false,
    score: null,
    score_detail: null,
    ...over,
  };
}

export function card(
  p: Partial<ProgramRow> = {},
  s: Partial<ProgramStatsRow> = {},
  over: Partial<ProgramCardData> = {},
): ProgramCardData {
  const prog = program(p);
  return {
    program: prog,
    stats: stats({ program_id: prog.id, capacity: prog.capacity, ...s }),
    wished: false,
    application: null,
    recommendation: null,
    ineligibleReasons: [],
    ...over,
  };
}
