/**
 * 성과 분석 보고서 (확장 X13 "성과 분석", /staff/outcome-report) — 순수 함수.
 *
 * - 기간: 학기 또는 학년도. 학기 시작일은 기관 설정(institution.profile.semester_starts, 기본 3월 1일·9월 1일).
 *   학년도 = 첫 학기 시작일부터 다음 해 첫 학기 시작일 전까지 (예: 2026학년도 = 2026-03-01 ~ 2027-02-28). (임의 정의)
 * - 숫자는 기존 통계 RPC(stats_overview, stats_followup_retention, program_survey_reports·program_survey_report)를
 *   그대로 쓴다. 5명 미만 칸("<5")은 RPC가 이미 가렸고, 여기서는 가린 칸으로 새 숫자를 만들지 않는다
 *   (차이·평균 계산에서 가린 칸은 빼거나 "–").
 */
import { kstDateKey, kstLocalToUtc } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import {
  MASKED,
  type StatCell,
  type StatsOverview,
} from "@/lib/staff-ops/stats";
import type { Retention, SurveyReport } from "@/lib/surveys/parse";

// ───────────────────────────── 기간 ─────────────────────────────

export type PeriodKind = "semester" | "year";

export type ReportPeriod = {
  kind: PeriodKind;
  /** 학년도 (학기도 그 학기가 속한 학년도) */
  year: number;
  /** 학기 번호 1.. (학년도면 null) */
  term: number | null;
  /** URL 값: "2026" 또는 "2026-2" */
  key: string;
  /** 한국 날짜, 시작 포함 */
  fromDate: string;
  /** 한국 날짜, 끝 포함 */
  toDate: string;
  /** DB 인자 [from, to) UTC ISO */
  fromIso: string;
  toIso: string;
};

const PERIOD_KEY = /^(\d{4})(?:-(\d{1,2}))?$/;

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "MM-DD" + 연도 → "YYYY-MM-DD". 2월 29일은 평년이면 2월 28일 */
function dateOf(year: number, md: string): string {
  const [m, d] = md.split("-").map(Number);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const day = m === 2 && d === 29 && !leap ? 28 : d;
  return `${year}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function build(
  kind: PeriodKind,
  year: number,
  term: number | null,
  starts: readonly string[],
): ReportPeriod {
  let from: string;
  let toExclusive: string;
  if (kind === "year") {
    from = dateOf(year, starts[0]);
    toExclusive = dateOf(year + 1, starts[0]);
  } else {
    const i = (term as number) - 1;
    from = dateOf(year, starts[i]);
    toExclusive =
      i + 1 < starts.length
        ? dateOf(year, starts[i + 1])
        : dateOf(year + 1, starts[0]);
  }
  return {
    kind,
    year,
    term,
    key: kind === "year" ? String(year) : `${year}-${term}`,
    fromDate: from,
    toDate: addDays(toExclusive, -1),
    fromIso: kstLocalToUtc(`${from}T00:00`).toISOString(),
    toIso: kstLocalToUtc(`${toExclusive}T00:00`).toISOString(),
  };
}

/** 그 날짜(한국)가 속한 학기 */
export function semesterOf(
  dateKey: string,
  starts: readonly string[],
): ReportPeriod {
  const y = Number(dateKey.slice(0, 4));
  // 이 해 첫 학기 시작 전이면 지난 학년도의 마지막 학기
  for (let i = starts.length - 1; i >= 0; i -= 1) {
    if (dateKey >= dateOf(y, starts[i]))
      return build("semester", y, i + 1, starts);
  }
  return build("semester", y - 1, starts.length, starts);
}

/**
 * ?period= 값 → 기간. 틀린 값이면 오늘이 속한 학기.
 * 아주 먼 연도(1990년 이전, 내년 뒤)는 받지 않는다.
 */
export function resolvePeriod(
  raw: string | undefined,
  starts: readonly string[],
  now: Date = new Date(),
): ReportPeriod & { corrected: boolean } {
  const today = kstDateKey(now);
  const current = semesterOf(today, starts);
  const m = raw ? PERIOD_KEY.exec(raw.trim()) : null;
  if (m) {
    const year = Number(m[1]);
    const term = m[2] ? Number(m[2]) : null;
    const maxYear = Number(today.slice(0, 4)) + 1;
    const okYear = year >= 1990 && year <= maxYear;
    if (okYear && term === null)
      return { ...build("year", year, null, starts), corrected: false };
    if (okYear && term !== null && term >= 1 && term <= starts.length)
      return { ...build("semester", year, term, starts), corrected: false };
  }
  return { ...current, corrected: Boolean(raw) };
}

/** 비교할 앞 기간: 앞 학기 또는 앞 학년도 */
export function previousPeriod(
  p: ReportPeriod,
  starts: readonly string[],
): ReportPeriod {
  if (p.kind === "year") return build("year", p.year - 1, null, starts);
  const term = p.term as number;
  return term > 1
    ? build("semester", p.year, term - 1, starts)
    : build("semester", p.year - 1, starts.length, starts);
}

/** 기간 고르기 목록: 오늘이 속한 학년도부터 n년 전까지, 학년도마다 [학년도, 학기...] (최근 순) */
export function periodOptions(
  starts: readonly string[],
  years = 4,
  now: Date = new Date(),
): ReportPeriod[] {
  const current = semesterOf(kstDateKey(now), starts);
  const out: ReportPeriod[] = [];
  for (let y = current.year; y > current.year - years; y -= 1) {
    out.push(build("year", y, null, starts));
    for (let term = starts.length; term >= 1; term -= 1) {
      if (y === current.year && term > (current.term as number)) continue;
      out.push(build("semester", y, term, starts));
    }
  }
  return out;
}

// ───────────────────────────── 지표 ─────────────────────────────

export type MetricUnit = "seconds" | "percent" | "count" | "score";

export type MetricId =
  | "checkin_seconds"
  | "checkin_completion"
  | "overbooked"
  | "apply_response"
  | "urgent_response"
  | "confirm_rate"
  | "recheckin_rate"
  | "employment_confirmed"
  | "retention_rate"
  | "program_satisfaction"
  | "program_completion"
  | "program_connect";

/** 표 한 줄: 이번 기간·앞 기간 값과 분모(근거 수) */
export type MetricRow = {
  id: MetricId;
  group: "design" | "extension";
  unit: MetricUnit;
  current: StatCell;
  previous: StatCell;
  /** 근거 수 (예: 체크인 시작 수). 가린 칸이면 "<5" */
  base: StatCell;
  /** 설계서 데모 목표 (있을 때). 단위는 unit과 같다 */
  target: number | null;
  /** 높을수록 좋은지 (막대 색·차이 방향) */
  higherIsBetter: boolean;
  /** DB에서 계산하지 않는 지표 (부하 테스트로만 잼) */
  notInDb?: boolean;
};

export type PeriodData = {
  stats: StatsOverview | null;
  retention: Retention | null;
  /** 이 기간에 끝난 프로그램의 회차 리포트 (최대 PROGRAM_REPORT_LIMIT개) */
  programs: SurveyReport[];
};

/** 회차 리포트를 자세히 읽을 최대 프로그램 수 (RPC를 프로그램마다 부르므로, 임의 값) */
export const PROGRAM_REPORT_LIMIT = 30;

const isNum = (v: StatCell | undefined): v is number => typeof v === "number";

/** 가려지지 않은 숫자의 평균 (없으면 null). 평균한 프로그램 수도 돌려준다 */
export function meanOfVisible(values: readonly (number | null | StatCell)[]): {
  mean: number | null;
  n: number;
} {
  const nums = values.filter((v): v is number => typeof v === "number");
  if (nums.length === 0) return { mean: null, n: 0 };
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  return { mean: Math.round(mean * 10) / 10, n: nums.length };
}

/**
 * 프로그램 효과 요약: 회차마다 수료율·만족도·수료자 취업 연결률의 평균 (가려진 회차는 빼고).
 * 만족도는 응답자가 survey.min_respondents 미만이면 RPC가 숨긴다.
 */
export function programEffect(programs: readonly SurveyReport[]) {
  return {
    satisfaction: meanOfVisible(
      programs.map((p) => (p.satisfactionHidden ? null : p.avgScore)),
    ),
    completion: meanOfVisible(programs.map((p) => p.completionRate)),
    connect: meanOfVisible(
      programs
        .filter((p) => p.connect.complete)
        .map((p) => p.connect.participantRate),
    ),
    otherConnect: meanOfVisible(
      programs
        .filter((p) => p.connect.complete)
        .map((p) => p.connect.otherRate),
    ),
  };
}

function cellOf(v: number | null): StatCell {
  return v === null ? null : v;
}

/** 평균으로 만든 칸: 평균에 쓴 회차가 없으면 "–", 있으면 숫자. 근거 수는 회차 수(5 미만이어도 회차 수는 개인이 아니라 가리지 않음) */
function meanCell(m: { mean: number | null }): StatCell {
  return cellOf(m.mean);
}

/** 설계서 성과지표 8개 + 확장 지표(취업 유지율, 프로그램 효과) */
export function buildMetricRows(
  current: PeriodData,
  previous: PeriodData,
): MetricRow[] {
  const k = current.stats?.kpis;
  const pk = previous.stats?.kpis;
  const ce = programEffect(current.programs);
  const pe = programEffect(previous.programs);
  const count = (v: number | undefined): StatCell =>
    v === undefined ? null : v;
  return [
    {
      id: "checkin_seconds",
      group: "design",
      unit: "seconds",
      current: k?.checkin_seconds_median ?? null,
      previous: pk?.checkin_seconds_median ?? null,
      base: count(k?.checkin_seconds_n),
      target: 180,
      higherIsBetter: false,
    },
    {
      id: "checkin_completion",
      group: "design",
      unit: "percent",
      current: k?.checkin_completion_rate ?? null,
      previous: pk?.checkin_completion_rate ?? null,
      base: count(k?.checkin_started),
      target: 80,
      higherIsBetter: true,
    },
    {
      id: "overbooked",
      group: "design",
      unit: "count",
      current: count(k?.overbooked_seats),
      previous: count(pk?.overbooked_seats),
      base: null,
      target: 0,
      higherIsBetter: false,
    },
    {
      id: "apply_response",
      group: "design",
      unit: "seconds",
      current: null,
      previous: null,
      base: null,
      target: 1,
      higherIsBetter: false,
      notInDb: true,
    },
    {
      id: "urgent_response",
      group: "design",
      unit: "percent",
      current: k?.urgent_response_rate ?? null,
      previous: pk?.urgent_response_rate ?? null,
      base: count(k?.urgent_total),
      target: null,
      higherIsBetter: true,
    },
    {
      id: "confirm_rate",
      group: "design",
      unit: "percent",
      current: k?.confirm_rate ?? null,
      previous: pk?.confirm_rate ?? null,
      base: count(k?.selected_total),
      target: null,
      higherIsBetter: true,
    },
    {
      id: "recheckin_rate",
      group: "design",
      unit: "percent",
      current: k?.recheckin_rate ?? null,
      previous: pk?.recheckin_rate ?? null,
      base: count(k?.reminded_total),
      target: null,
      higherIsBetter: true,
    },
    {
      id: "employment_confirmed",
      group: "design",
      unit: "count",
      current: count(k?.employment_confirmed),
      previous: count(pk?.employment_confirmed),
      base: null,
      target: null,
      higherIsBetter: true,
    },
    {
      id: "retention_rate",
      group: "extension",
      unit: "percent",
      current: current.retention?.rate ?? null,
      previous: previous.retention?.rate ?? null,
      base: current.retention?.cohort ?? null,
      target: null,
      higherIsBetter: true,
    },
    {
      id: "program_satisfaction",
      group: "extension",
      unit: "score",
      current: meanCell(ce.satisfaction),
      previous: meanCell(pe.satisfaction),
      base: ce.satisfaction.n,
      target: null,
      higherIsBetter: true,
    },
    {
      id: "program_completion",
      group: "extension",
      unit: "percent",
      current: meanCell(ce.completion),
      previous: meanCell(pe.completion),
      base: ce.completion.n,
      target: null,
      higherIsBetter: true,
    },
    {
      id: "program_connect",
      group: "extension",
      unit: "percent",
      current: meanCell(ce.connect),
      previous: meanCell(pe.connect),
      base: ce.connect.n,
      target: null,
      higherIsBetter: true,
    },
  ];
}

/** 차이(이번 − 앞). 어느 한쪽이 숫자가 아니면(가림·없음) null — 가린 칸으로 새 숫자를 만들지 않는다 */
export function delta(current: StatCell, previous: StatCell): number | null {
  if (!isNum(current) || !isNum(previous)) return null;
  return Math.round((current - previous) * 10) / 10;
}

/** 막대 길이(%): 비율은 그대로(0~100), 그 밖은 두 값 중 큰 값 대비. 숫자가 아니면 null */
export function barWidth(
  row: Pick<MetricRow, "unit" | "current" | "previous" | "target">,
  which: "current" | "previous",
): number | null {
  const v = row[which];
  if (!isNum(v)) return null;
  if (row.unit === "percent") return Math.max(0, Math.min(100, v));
  if (row.unit === "score") return Math.max(0, Math.min(100, (v / 5) * 100));
  const max = Math.max(
    ...[row.current, row.previous, row.target].filter(isNum),
    0,
  );
  return max === 0 ? 0 : Math.round((v / max) * 100);
}

/** 목표를 이뤘는지 (목표·값이 숫자일 때만) */
export function meetsTarget(row: MetricRow): boolean | null {
  if (row.target === null || !isNum(row.current)) return null;
  return row.higherIsBetter
    ? row.current >= row.target
    : row.current <= row.target;
}

// ───────────────────────────── 표시 ─────────────────────────────

/** 칸 표시: 가림은 maskedLabel, 없음은 "–" */
export function formatMetric(
  v: StatCell,
  unit: MetricUnit,
  maskedLabel: string,
): string {
  if (v === null || v === undefined) return "–";
  if (v === MASKED) return maskedLabel;
  switch (unit) {
    case "percent":
      return `${v.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`;
    case "seconds":
      return formatSeconds(v);
    case "score":
      return `${v.toLocaleString("ko-KR", { maximumFractionDigits: 1 })} / 5`;
    default:
      return v.toLocaleString("ko-KR");
  }
}

/** 초 → "2분 35초" / "45초" */
export function formatSeconds(s: number): string {
  const total = Math.round(s);
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return m > 0 ? `${m}분 ${sec}초` : `${sec}초`;
}

/** 차이 표시 "+3.2%p" / "−12초" / "+4" */
export function formatDelta(d: number | null, unit: MetricUnit): string {
  if (d === null) return "–";
  const sign = d > 0 ? "+" : d < 0 ? "−" : "±";
  const abs = Math.abs(d);
  switch (unit) {
    case "percent":
      return `${sign}${abs.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%p`;
    case "seconds":
      return `${sign}${formatSeconds(abs)}`;
    case "score":
      return `${sign}${abs.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}`;
    default:
      return `${sign}${abs.toLocaleString("ko-KR")}`;
  }
}

/** "2026학년도" / "2026학년도 2학기" (관리자 화면이라 한국어) */
export function periodLabel(p: ReportPeriod): string {
  return p.kind === "year"
    ? t("staff.outcome.period.year", { year: p.year })
    : t("staff.outcome.period.semester", { year: p.year, term: p.term ?? 1 });
}

// ───────────────────────────── CSV ─────────────────────────────

/** CSV 한 줄: 구분, 항목, 이번 기간, 앞 기간, 차이, 근거·목표 (lib/security/export.ts buildAuditedCsv의 행) */
export type OutcomeCsvRow = {
  section: string;
  item: string;
  current: string;
  previous: string;
  delta: string;
  note: string;
};

/**
 * 보고서 화면과 같은 숫자를 CSV 행으로. 가린 칸은 maskedLabel 그대로 (새로 계산하지 않음).
 * 이름·근거 문구는 호출하는 쪽이 만든다(화면과 같은 문구를 쓰게).
 */
export function buildOutcomeCsvRows(input: {
  metrics: MetricRow[];
  metricName: (row: MetricRow) => string;
  metricNote: (row: MetricRow) => string;
  current: PeriodData;
  maskedLabel: string;
  sections: { metrics: string; departments: string; programs: string };
  deptLabels: {
    graduates: string;
    notEmployed: string;
    checkinRate: string;
    counselingRate: string;
    employment: string;
  };
  programLabels: {
    completion: string;
    satisfaction: string;
    connect: string;
    others: string;
  };
}): OutcomeCsvRow[] {
  const { maskedLabel: m } = input;
  const rows: OutcomeCsvRow[] = input.metrics.map((row) => ({
    section: input.sections.metrics,
    item: input.metricName(row),
    current: formatMetric(row.current, row.unit, m),
    previous: formatMetric(row.previous, row.unit, m),
    delta: formatDelta(delta(row.current, row.previous), row.unit),
    note: input.metricNote(row),
  }));
  const L = input.deptLabels;
  for (const d of input.current.stats?.departments ?? []) {
    const cells: [string, StatCell, MetricUnit][] = [
      [L.graduates, d.graduates, "count"],
      [L.notEmployed, d.not_employed, "count"],
      [L.checkinRate, d.checkin_rate, "percent"],
      [L.counselingRate, d.counseling_rate, "percent"],
      [L.employment, d.employment_confirmed, "count"],
    ];
    for (const [label, v, unit] of cells)
      rows.push({
        section: input.sections.departments,
        item: `${d.dept} · ${label}`,
        current: formatMetric(v, unit, m),
        previous: "",
        delta: "",
        note: "",
      });
  }
  const P = input.programLabels;
  for (const p of input.current.programs) {
    const cells: [string, StatCell, MetricUnit][] = [
      [P.completion, p.completionRate, "percent"],
      [P.satisfaction, p.satisfactionHidden ? null : p.avgScore, "score"],
      [
        P.connect,
        p.connect.complete ? p.connect.participantRate : null,
        "percent",
      ],
      [P.others, p.connect.complete ? p.connect.otherRate : null, "percent"],
    ];
    for (const [label, v, unit] of cells)
      rows.push({
        section: input.sections.programs,
        item: `${p.program.title} · ${label}`,
        current: formatMetric(v, unit, m),
        previous: "",
        delta: "",
        note: "",
      });
  }
  return rows;
}
