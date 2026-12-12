/**
 * 맞춤 추천 규칙 점수 (설계서 "맞춤 추천 로직").
 * 규칙 점수로 순위를 매기고, AI는 상위 항목의 이유 문장만 쓴다. AI가 실패하면 recommendationReason의
 * 템플릿 문장을 쓴다. refresh_recommendations(SQL)는 이 함수와 recommend.test.ts 사례와 같은 결과를 내야 한다.
 */
import { checkEligibility, DAY_MS, periodsOverlap, toTime } from "./common";
import { competitionRatio, isRelaxed } from "./competition";
import type {
  ApplicationStatus,
  ApplicationWithProgram,
  Checkin,
  CheckinNeed,
  CheckinStage,
  DateLike,
  Graduate,
  ItemKind,
  JobPosting,
  Penalty,
  Program,
  ProgramStats,
  RecommendationItemType,
} from "./types";

export interface RecommendConfig {
  /** 직무 태그 1개당 */
  jobTagPoints: number;
  jobTagMax: number;
  stagePoints: number;
  needPoints: number;
  regionPoints: number;
  employmentTypePoints: number;
  relaxedPoints: number;
  closingSoonPoints: number;
  /** 마감 N일 이내 */
  closingSoonDays: number;
  /** "관심 없음"을 누른 유형 */
  dismissedPoints: number;
  /** 경쟁률이 이 값 미만이면 "여유" (경쟁률 배지와 같은 값) */
  relaxedBelow: number;
  /** 이 지역 값은 희망 지역과 상관없이 항상 일치 */
  onlineRegion: string;
  /**
   * 준비 단계 → 맞는 유형. 체크인 문항 표 3번의 "쓰이는 곳" 열
   * (탐색→캠프·상담, 서류→첨삭·교육, 지원·면접→채용추천·면접 연습)에서 프로그램 유형에 있는 것만 옮겼다.
   * 상담·첨삭·면접 연습은 프로그램 유형이 아니라서 뺐다.
   */
  stageKinds: Record<CheckinStage, ItemKind[]>;
  /** 필요한 도움 → 맞는 유형. 설계서에 매핑이 없어 임의로 정했다. */
  needKinds: Record<CheckinNeed, ItemKind[]>;
  /** 이 상태의 신청은 "이미 신청"으로 보지 않는다 (임의 규칙) */
  inactiveApplicationStatuses: ApplicationStatus[];
  /** 이 상태의 신청과 일정이 겹치면 제외 (설계서: 진행 기간이 겹치면 함께 확정할 수 없음) */
  scheduleLockStatuses: ApplicationStatus[];
  homeLimit: number;
  homeMaxJobPostings: number;
  /** 템플릿 이유 문장에 넣는 일치 요소 수 (임의 값) */
  reasonMaxFactors: number;
}

export const RECOMMEND_DEFAULTS: RecommendConfig = {
  jobTagPoints: 30,
  jobTagMax: 60,
  stagePoints: 20,
  needPoints: 15,
  regionPoints: 10,
  employmentTypePoints: 5,
  relaxedPoints: 5,
  closingSoonPoints: 5,
  closingSoonDays: 7,
  dismissedPoints: -20,
  relaxedBelow: 1,
  onlineRegion: "온라인",
  stageKinds: {
    "방향 탐색": ["캠프"],
    "서류 준비": ["교육"],
    "지원 중": ["채용추천", "채용공고"],
    "면접 진행 중": ["채용추천", "채용공고"],
    // 설계서 매핑에 없음 (임의 규칙)
    "최종 결과 대기": [],
  },
  // 임의 규칙
  needKinds: {
    "진로 상담": ["캠프"],
    "서류 첨삭": ["교육"],
    "면접 연습": ["교육"],
    "직무 교육": ["교육"],
    "채용 정보": ["채용추천", "채용공고"],
    "인턴십·일경험": ["인턴십", "현장실습"],
    "생활·심리 지원": [],
    "아직 모르겠어요": ["캠프"],
  },
  inactiveApplicationStatuses: ["취소", "포기", "운영 취소"],
  scheduleLockStatuses: ["확정"],
  homeLimit: 3,
  homeMaxJobPostings: 1,
  reasonMaxFactors: 2,
};

export type RecommendFactorCode =
  | "job_match"
  | "stage"
  | "need"
  | "region"
  | "employment_type"
  | "relaxed"
  | "closing_soon"
  | "dismissed";

export interface RecommendFactor {
  code: RecommendFactorCode;
  points: number;
  /** 일치한 값 (직무 태그, 준비 단계, 도움, 지역, 고용형태) */
  values: string[];
}

export interface ScoredItem {
  item_type: RecommendationItemType;
  item_id: string;
  kind: ItemKind;
  title: string;
  score: number;
  factors: RecommendFactor[];
  /** 프로그램은 apply_closes_at, 채용공고는 deadline (날짜만 있으면 그날 끝 KST). ms */
  deadline_ms: number | null;
  created_at_ms: number | null;
}

export type ExclusionReason =
  | "closed"
  | "not_eligible"
  | "already_applied"
  | "schedule_conflict"
  | "penalized";

export interface ExcludedItem {
  item_type: RecommendationItemType;
  item_id: string;
  reasons: ExclusionReason[];
}

export interface RecommendInput {
  graduate: Pick<
    Graduate,
    "dept" | "degree" | "grad_date" | "residence_status"
  >;
  /** 최신 체크인 (없으면 개인 요소 없이 공통 요소만 계산) */
  checkin: Pick<
    Checkin,
    | "desired_jobs"
    | "desired_region"
    | "desired_employment_type"
    | "stage"
    | "needs"
  > | null;
  programs: (Program & { stats?: ProgramStats | null })[];
  jobPostings: JobPosting[];
  /** 이 졸업생의 신청 (applications ⨝ programs) */
  applications: ApplicationWithProgram[];
  penalties: Pick<Penalty, "until">[];
  /** "관심 없음"을 누른 유형 */
  dismissedKinds: ItemKind[];
  now: DateLike;
}

export interface RecommendResult {
  /** 추천순 정렬 (프로그램 목록의 "추천순") */
  ranked: ScoredItem[];
  excluded: ExcludedItem[];
}

/** 마감 시각(ms). "YYYY-MM-DD"만 있으면 그날 24:00 KST로 본다(임의 규칙). */
export function deadlineMs(v: DateLike | null | undefined): number | null {
  if (v == null) return null;
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    return Date.parse(`${v}T00:00:00+09:00`) + DAY_MS;
  }
  return toTime(v);
}

interface Candidate {
  item_type: RecommendationItemType;
  item_id: string;
  kind: ItemKind;
  title: string;
  tags: string[];
  region: string | null;
  employment_type: string | null;
  deadline_ms: number | null;
  created_at_ms: number | null;
  ratio: number | null;
}

function scoreCandidate(
  cand: Candidate,
  input: RecommendInput,
  c: RecommendConfig,
  now: number,
): ScoredItem {
  const factors: RecommendFactor[] = [];
  const ck = input.checkin;
  if (ck) {
    const matched = ck.desired_jobs.filter((j) => cand.tags.includes(j));
    if (matched.length > 0) {
      factors.push({
        code: "job_match",
        points: Math.min(c.jobTagMax, matched.length * c.jobTagPoints),
        values: matched,
      });
    }
    if (ck.stage && c.stageKinds[ck.stage]?.includes(cand.kind)) {
      factors.push({
        code: "stage",
        points: c.stagePoints,
        values: [ck.stage],
      });
    }
    const needs = ck.needs.filter((n) => c.needKinds[n]?.includes(cand.kind));
    if (needs.length > 0)
      factors.push({ code: "need", points: c.needPoints, values: needs });

    // 지역: 온라인은 항상 일치. 희망 지역 "무관"도 항상 일치(임의 규칙).
    if (cand.region === c.onlineRegion) {
      factors.push({
        code: "region",
        points: c.regionPoints,
        values: [c.onlineRegion],
      });
    } else if (
      ck.desired_region === "무관" ||
      (ck.desired_region != null && cand.region === ck.desired_region)
    ) {
      factors.push({
        code: "region",
        points: c.regionPoints,
        values: cand.region ? [cand.region] : [],
      });
    }

    // 고용형태: 희망 "무관"은 항상 일치(임의 규칙). 항목에 고용형태가 없으면 불일치.
    const et = ck.desired_employment_type;
    if (et === "무관" || (et != null && cand.employment_type === et)) {
      factors.push({
        code: "employment_type",
        points: c.employmentTypePoints,
        values: cand.employment_type ? [cand.employment_type] : [],
      });
    }
  }
  if (isRelaxed(cand.ratio, { relaxedBelow: c.relaxedBelow })) {
    factors.push({ code: "relaxed", points: c.relaxedPoints, values: [] });
  }
  if (cand.deadline_ms != null) {
    const left = cand.deadline_ms - now;
    if (left > 0 && left <= c.closingSoonDays * DAY_MS) {
      factors.push({
        code: "closing_soon",
        points: c.closingSoonPoints,
        values: [],
      });
    }
  }
  if (input.dismissedKinds.includes(cand.kind)) {
    factors.push({ code: "dismissed", points: c.dismissedPoints, values: [] });
  }
  return {
    item_type: cand.item_type,
    item_id: cand.item_id,
    kind: cand.kind,
    title: cand.title,
    score: factors.reduce((s, f) => s + f.points, 0),
    factors,
    deadline_ms: cand.deadline_ms,
    created_at_ms: cand.created_at_ms,
  };
}

/** 추천순: 점수 내림차순 → 마감 가까운 순(마감 없음은 뒤) → 최근 등록 순(없음은 뒤) → 유형·id */
export function compareRecommendations(a: ScoredItem, b: ScoredItem): number {
  if (a.score !== b.score) return b.score - a.score;
  const ad = a.deadline_ms ?? Number.POSITIVE_INFINITY;
  const bd = b.deadline_ms ?? Number.POSITIVE_INFINITY;
  if (ad !== bd) return ad < bd ? -1 : 1;
  const ac = a.created_at_ms ?? Number.NEGATIVE_INFINITY;
  const bc = b.created_at_ms ?? Number.NEGATIVE_INFINITY;
  if (ac !== bc) return ac > bc ? -1 : 1;
  if (a.item_type !== b.item_type) return a.item_type < b.item_type ? -1 : 1;
  return a.item_id < b.item_id ? -1 : a.item_id > b.item_id ? 1 : 0;
}

export function recommend(
  input: RecommendInput,
  config: Partial<RecommendConfig> = {},
): RecommendResult {
  const c: RecommendConfig = { ...RECOMMEND_DEFAULTS, ...config };
  const now = toTime(input.now);
  const ranked: ScoredItem[] = [];
  const excluded: ExcludedItem[] = [];
  const penalized = input.penalties.some((p) => toTime(p.until) > now);
  const locked = input.applications.filter((a) =>
    c.scheduleLockStatuses.includes(a.status),
  );

  for (const p of input.programs) {
    const reasons: ExclusionReason[] = [];
    if (p.status === "운영 취소" || now >= toTime(p.apply_closes_at))
      reasons.push("closed");
    if (!checkEligibility(input.graduate, p.eligibility, input.now).eligible)
      reasons.push("not_eligible");
    if (
      input.applications.some(
        (a) =>
          a.program_id === p.id &&
          !c.inactiveApplicationStatuses.includes(a.status),
      )
    ) {
      reasons.push("already_applied");
    }
    if (locked.some((a) => a.program_id !== p.id && periodsOverlap(a, p)))
      reasons.push("schedule_conflict");
    // 신청 제한은 선발형만 (설계서: 선착순은 허용)
    if (penalized && p.selection_type === "선발형") reasons.push("penalized");
    if (reasons.length > 0) {
      excluded.push({ item_type: "program", item_id: p.id, reasons });
      continue;
    }
    ranked.push(
      scoreCandidate(
        {
          item_type: "program",
          item_id: p.id,
          kind: p.type,
          title: p.title,
          tags: p.job_tags,
          region: p.region ?? null,
          employment_type: p.employment_type ?? null,
          deadline_ms: toTime(p.apply_closes_at),
          created_at_ms: p.created_at != null ? toTime(p.created_at) : null,
          ratio: p.stats ? competitionRatio(p.stats, p, input.now).ratio : null,
        },
        input,
        c,
        now,
      ),
    );
  }

  for (const j of input.jobPostings) {
    const deadline = deadlineMs(j.deadline);
    if (deadline != null && now >= deadline) {
      excluded.push({
        item_type: "job_posting",
        item_id: j.id,
        reasons: ["closed"],
      });
      continue;
    }
    ranked.push(
      scoreCandidate(
        {
          item_type: "job_posting",
          item_id: j.id,
          kind: "채용공고",
          title: j.title,
          tags: j.tags,
          region: j.region,
          employment_type: j.employment_type ?? null,
          deadline_ms: deadline,
          created_at_ms: j.created_at != null ? toTime(j.created_at) : null,
          ratio: null,
        },
        input,
        c,
        now,
      ),
    );
  }

  ranked.sort(compareRecommendations);
  return { ranked, excluded };
}

/** 홈 추천: 추천순 상위 3개, 그중 채용공고는 최대 1개 */
export function pickHomeRecommendations(
  ranked: ScoredItem[],
  config: Partial<RecommendConfig> = {},
): ScoredItem[] {
  const c = { ...RECOMMEND_DEFAULTS, ...config };
  const out: ScoredItem[] = [];
  let jobs = 0;
  for (const item of ranked) {
    if (out.length >= c.homeLimit) break;
    if (item.item_type === "job_posting") {
      if (jobs >= c.homeMaxJobPostings) continue;
      jobs += 1;
    }
    out.push(item);
  }
  return out;
}

const KIND_LABELS: Record<ItemKind, string> = {
  인턴십: "인턴십",
  현장실습: "현장실습",
  채용추천: "기업 채용추천",
  교육: "교육 프로그램",
  캠프: "캠프",
  채용공고: "채용공고",
};

function hasBatchim(word: string): boolean {
  const code = word.charCodeAt(word.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}

/** 받침에 따라 "이에요/예요" */
function copula(word: string): string {
  return `${word}${hasBatchim(word) ? "이에요" : "예요"}`;
}

/** 일치 요소 하나의 문장 조각: 연결형("~고")과 관형형("~는/은") */
function factorPhrase(
  f: RecommendFactor,
  c: RecommendConfig,
): { conn: string; adn: string } | null {
  const v = f.values.join("·");
  switch (f.code) {
    case "job_match":
      return {
        conn: `희망하신 ${v} 직무와 같고`,
        adn: `희망하신 ${v} 직무와 같은`,
      };
    case "stage":
      return { conn: `지금 ${v} 단계에 맞고`, adn: `지금 ${v} 단계에 맞는` };
    case "need":
      return {
        conn: `필요하신 ${v} 도움과 이어지고`,
        adn: `필요하신 ${v} 도움과 이어지는`,
      };
    case "region":
      return f.values[0] === c.onlineRegion
        ? {
            conn: "온라인으로 참여할 수 있고",
            adn: "온라인으로 참여할 수 있는",
          }
        : { conn: "희망 지역과 맞고", adn: "희망 지역과 맞는" };
    case "employment_type":
      return { conn: "희망 고용형태와 같고", adn: "희망 고용형태와 같은" };
    case "relaxed":
      return { conn: "신청 인원이 여유 있고", adn: "신청 인원이 여유 있는" };
    case "closing_soon":
      return {
        conn: `${c.closingSoonDays}일 안에 마감되고`,
        adn: `${c.closingSoonDays}일 안에 마감되는`,
      };
    default:
      return null;
  }
}

/**
 * AI가 실패했을 때 쓰는 템플릿 이유 문장. 일치한 요소를 앞에서부터 최대 reasonMaxFactors개 이어 붙인다.
 * 예: "희망하신 마케팅 직무와 같고, 지금 서류 준비 단계에 맞는 교육 프로그램이에요."
 * 졸업생 화면 문구라서 "미취업" 같은 말은 넣지 않는다.
 */
export function recommendationReason(
  item: ScoredItem,
  config: Partial<RecommendConfig> = {},
): string {
  const c = { ...RECOMMEND_DEFAULTS, ...config };
  const phrases = item.factors
    .filter((f) => f.points > 0)
    .map((f) => factorPhrase(f, c))
    .filter((p): p is { conn: string; adn: string } => p != null)
    .slice(0, c.reasonMaxFactors);
  const noun = copula(KIND_LABELS[item.kind]);
  if (phrases.length === 0) return `살펴볼 만한 ${noun}.`;
  const head = phrases
    .slice(0, -1)
    .map((p) => `${p.conn}, `)
    .join("");
  return `${head}${phrases[phrases.length - 1].adn} ${noun}.`;
}

/** AI 프롬프트의 {{matched_factors}}에 넣는 일치 항목 목록 */
export function matchedFactorLabels(
  item: ScoredItem,
  config: Partial<RecommendConfig> = {},
): string[] {
  const c = { ...RECOMMEND_DEFAULTS, ...config };
  const out: string[] = [];
  for (const f of item.factors) {
    const v = f.values.join("·");
    switch (f.code) {
      case "job_match":
        out.push(`희망 직무 일치(${v})`);
        break;
      case "stage":
        out.push(`준비 단계에 맞음(${v})`);
        break;
      case "need":
        out.push(`필요한 도움에 맞음(${v})`);
        break;
      case "region":
        out.push(
          f.values[0] === c.onlineRegion ? "온라인 참여" : "희망 지역 일치",
        );
        break;
      case "employment_type":
        out.push("희망 고용형태 일치");
        break;
      case "relaxed":
        out.push("신청 인원 여유");
        break;
      case "closing_soon":
        out.push(`마감 ${c.closingSoonDays}일 이내`);
        break;
    }
  }
  return out;
}
