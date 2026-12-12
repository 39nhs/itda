/**
 * 선발 점수 (설계서 "선발 점수 (선발형)")와 순위·선발 초안.
 * run_selection(SQL)은 이 함수와 selection.test.ts 사례와 같은 점수·순서를 내야 한다.
 *
 * SQL 정렬과 맞추는 법:
 *   order by score desc,
 *            date_trunc('milliseconds', applied_at) asc,
 *            md5(seed || ':' || id::text) collate "C" asc
 * (JS Date는 ms까지만 다루므로 신청 시각 비교도 ms 단위다.)
 */
import {
  checkEligibility,
  DAY_MS,
  isUnemployed,
  monthsBetween,
  periodsOverlap,
  toDate,
  toTime,
} from "./common";
import { md5 } from "./md5";
import type {
  Application,
  ApplicationStatus,
  ApplicationWithProgram,
  Checkin,
  DateLike,
  Graduate,
  Program,
} from "./types";

export interface SelectionConfig {
  /**
   * 직무 일치 최대 40점의 분배. 설계서에 분배 규칙이 없다.
   * 임의 규칙: 희망 직무와 프로그램 직무 태그가 1개 맞을 때마다 20점, 최대 40점.
   */
  jobMatchPointsPerTag: number;
  jobMatchMax: number;
  /** 임의 규칙: 직무 태그가 없는 프로그램(직무 무관)은 모두 만점 */
  jobMatchWhenNoTags: number;
  /** 자격 충족이면 20 (MVP는 서류 첨부가 없어 자격만 본다, 설계서 임의 값) */
  eligibilityPoints: number;
  /** 미취업 기간 N개월마다 */
  unemployedStepMonths: number;
  unemployedStepPoints: number;
  unemployedMax: number;
  /**
   * 최근 3개월 체크인·상담 참여 최대 20점의 분배. 설계서에 분배 규칙이 없다.
   * 임의 규칙: "최근 3개월"은 기준 시각 전 90일. 체크인 1건당 5점(최대 10),
   * 참여한 상담 1건당 5점(최대 10). 체크인만 여러 번 해서 만점이 되지 않게 나눴다.
   */
  engagementWindowDays: number;
  checkinPoints: number;
  checkinMax: number;
  counselingPoints: number;
  counselingMax: number;
  /**
   * 최근 6개월 안에 다른 선발형 프로그램 참여 -10.
   * 임의 규칙: "최근 6개월"은 기준 시각 전 180일. 그 기간과 진행 기간(starts_at~ends_at)이 겹치고
   * 상태가 participationStatuses인 다른 선발형 신청이 하나라도 있으면 한 번만 감점.
   */
  recentWindowDays: number;
  recentParticipationPoints: number;
  participationStatuses: ApplicationStatus[];
}

export const SELECTION_DEFAULTS: SelectionConfig = {
  jobMatchPointsPerTag: 20,
  jobMatchMax: 40,
  jobMatchWhenNoTags: 40,
  eligibilityPoints: 20,
  unemployedStepMonths: 6,
  unemployedStepPoints: 5,
  unemployedMax: 20,
  engagementWindowDays: 90,
  checkinPoints: 5,
  checkinMax: 10,
  counselingPoints: 5,
  counselingMax: 10,
  recentWindowDays: 180,
  recentParticipationPoints: -10,
  participationStatuses: ["확정", "수료"],
};

export interface SelectionInput {
  application: Pick<Application, "id" | "applied_at">;
  graduate: Pick<
    Graduate,
    "dept" | "degree" | "grad_date" | "status" | "residence_status"
  >;
  /** 최신 체크인 (희망 직무, 취업 여부) */
  latestCheckin: Pick<Checkin, "status" | "desired_jobs"> | null;
  program: Pick<Program, "id" | "job_tags" | "eligibility">;
  /** 이 졸업생의 체크인 (기간은 함수가 거른다) */
  checkins: Pick<Checkin, "created_at">[];
  /** 이 졸업생이 참여한 상담 (counseling_sessions 중 참여로 인정하는 것만 넘긴다) */
  counselingSessions: { scheduled_at: DateLike }[];
  /** 이 졸업생의 다른 신청 (applications ⨝ programs) */
  otherApplications: ApplicationWithProgram[];
  /** 기준 시각: 보통 신청 마감(apply_closes_at) */
  asOf: DateLike;
}

/** applications.score_detail에 저장하는 항목별 점수. 본인 신청 화면에도 이 구성만 보인다. */
export interface ScoreDetail {
  job_match: number;
  eligibility: number;
  unemployed_period: number;
  engagement: number;
  recent_participation: number;
  total: number;
  basis: {
    matched_tags: string[];
    eligible: boolean;
    eligibility_messages: string[];
    unemployed_months: number;
    checkins_3m: number;
    counseling_3m: number;
    recent_program_ids: string[];
    as_of: string;
  };
}

export interface ScoredApplication {
  application_id: string;
  applied_at: DateLike;
  score: number;
  eligible: boolean;
  score_detail: ScoreDetail;
}

export function selectionScore(
  input: SelectionInput,
  config: Partial<SelectionConfig> = {},
): ScoredApplication {
  const c: SelectionConfig = { ...SELECTION_DEFAULTS, ...config };
  const asOf = toTime(input.asOf);

  // 1. 직무 일치 (최대 40)
  const desired = input.latestCheckin?.desired_jobs ?? [];
  const matched = desired.filter((j) => input.program.job_tags.includes(j));
  const job_match =
    input.program.job_tags.length === 0
      ? c.jobMatchWhenNoTags
      : Math.min(c.jobMatchMax, matched.length * c.jobMatchPointsPerTag);

  // 2. 자격 요건 (최대 20)
  const elig = checkEligibility(
    input.graduate,
    input.program.eligibility,
    input.asOf,
  );
  const eligibility = elig.eligible ? c.eligibilityPoints : 0;

  // 3. 미취업 기간 (6개월마다 +5, 최대 20). 취업 중이면 0.
  const months = isUnemployed(input.graduate, input.latestCheckin)
    ? Math.max(0, monthsBetween(input.graduate.grad_date, input.asOf))
    : 0;
  const unemployed_period = Math.min(
    c.unemployedMax,
    Math.floor(months / c.unemployedStepMonths) * c.unemployedStepPoints,
  );

  // 4. 최근 3개월 체크인·상담 참여 (최대 20)
  const from = asOf - c.engagementWindowDays * DAY_MS;
  const inWindow = (t: DateLike) => {
    const v = toTime(t);
    return v >= from && v <= asOf;
  };
  const checkins_3m = input.checkins.filter((x) =>
    inWindow(x.created_at),
  ).length;
  const counseling_3m = input.counselingSessions.filter((x) =>
    inWindow(x.scheduled_at),
  ).length;
  const engagement =
    Math.min(c.checkinMax, checkins_3m * c.checkinPoints) +
    Math.min(c.counselingMax, counseling_3m * c.counselingPoints);

  // 5. 최근 6개월 다른 선발형 참여 (-10, 한 번만)
  const recentFrom = new Date(asOf - c.recentWindowDays * DAY_MS);
  const recent = input.otherApplications.filter(
    (a) =>
      a.program_id !== input.program.id &&
      a.selection_type === "선발형" &&
      c.participationStatuses.includes(a.status) &&
      periodsOverlap(a, { starts_at: recentFrom, ends_at: toDate(input.asOf) }),
  );
  const recent_participation =
    recent.length > 0 ? c.recentParticipationPoints : 0;

  const total =
    job_match +
    eligibility +
    unemployed_period +
    engagement +
    recent_participation;
  return {
    application_id: input.application.id,
    applied_at: input.application.applied_at,
    score: total,
    eligible: elig.eligible,
    score_detail: {
      job_match,
      eligibility,
      unemployed_period,
      engagement,
      recent_participation,
      total,
      basis: {
        matched_tags: matched,
        eligible: elig.eligible,
        eligibility_messages: elig.messages,
        unemployed_months: months,
        checkins_3m,
        counseling_3m,
        recent_program_ids: recent.map((a) => a.program_id),
        as_of: toDate(input.asOf).toISOString(),
      },
    },
  };
}

/** 추첨 키: md5(seed + ":" + application_id). SQL의 md5()와 같은 값 */
export function lotteryKey(seed: string, application_id: string): string {
  return md5(`${seed}:${application_id}`);
}

export interface RankedApplication extends ScoredApplication {
  rank: number;
  lottery_key: string;
}

export interface RankingResult {
  /** 추첨에 쓴 시드. 추첨이 쓰였는지와 함께 application_events 등에 기록한다. */
  seed: string;
  /** 점수와 신청 시각이 모두 같은 사람이 있어 추첨으로 순서를 정했는지 */
  lottery_used: boolean;
  /** 자격 충족자만, 1위부터 */
  ranked: RankedApplication[];
  /** 자격 미달자 (선발 대상 아님) */
  ineligible: ScoredApplication[];
}

/** 정렬: 점수 내림차순 → 신청 시각 빠른 순 → 시드 추첨(결정적) */
export function rankApplications(
  items: ScoredApplication[],
  seed: string,
): RankingResult {
  const keyed = items
    .filter((x) => x.eligible)
    .map((x) => ({
      ...x,
      lottery_key: lotteryKey(seed, x.application_id),
      t: toTime(x.applied_at),
    }));
  keyed.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    if (a.t !== b.t) return a.t - b.t;
    if (a.lottery_key !== b.lottery_key)
      return a.lottery_key < b.lottery_key ? -1 : 1;
    return a.application_id < b.application_id
      ? -1
      : a.application_id > b.application_id
        ? 1
        : 0;
  });
  let lottery_used = false;
  for (let i = 1; i < keyed.length; i++) {
    if (keyed[i].score === keyed[i - 1].score && keyed[i].t === keyed[i - 1].t)
      lottery_used = true;
  }
  const ranked: RankedApplication[] = keyed.map((x, i) => ({
    application_id: x.application_id,
    applied_at: x.applied_at,
    score: x.score,
    eligible: x.eligible,
    score_detail: x.score_detail,
    lottery_key: x.lottery_key,
    rank: i + 1,
  }));
  return {
    seed,
    lottery_used,
    ranked,
    ineligible: items.filter((x) => !x.eligible),
  };
}

export type DraftStatus = "선발" | "대기" | "탈락";

export interface DraftRow {
  application_id: string;
  status: DraftStatus;
  rank: number | null;
  waitlist_no: number | null;
}

/**
 * 선발 초안 (run_selection): 순위대로 정원만큼 선발, 그다음은 대기(waitlist_limit까지), 나머지와
 * 자격 미달자는 탈락. 신청자가 정원보다 적으면 자격 충족자 전원이 선발된다.
 * waitlist_limit이 null이면 대기 인원 제한 없음.
 */
export function draftSelection(
  ranking: Pick<RankingResult, "ranked" | "ineligible">,
  program: { capacity: number; waitlist_limit: number | null },
): DraftRow[] {
  const rows: DraftRow[] = [];
  for (const r of ranking.ranked) {
    if (r.rank <= program.capacity) {
      rows.push({
        application_id: r.application_id,
        status: "선발",
        rank: r.rank,
        waitlist_no: null,
      });
      continue;
    }
    const no = r.rank - program.capacity;
    if (program.waitlist_limit == null || no <= program.waitlist_limit) {
      rows.push({
        application_id: r.application_id,
        status: "대기",
        rank: r.rank,
        waitlist_no: no,
      });
    } else {
      rows.push({
        application_id: r.application_id,
        status: "탈락",
        rank: r.rank,
        waitlist_no: null,
      });
    }
  }
  for (const r of ranking.ineligible) {
    rows.push({
      application_id: r.application_id,
      status: "탈락",
      rank: null,
      waitlist_no: null,
    });
  }
  return rows;
}
