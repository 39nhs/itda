/**
 * 상담사 대시보드 계산 (순수 함수). DB 읽기는 lib/data/staff-core.ts.
 *
 * - 위험도 순 목록: 긴급 → 주의 → 관심 → 점수 없음, 같은 등급이면 점수 높은 순, 오래 무응답인 순.
 * - 행마다 위험도 조건 태그(risk_scores.reasons).
 * - "방금 체크인"은 dashboard.display.recent_checkin_hours(기본 24시간, 임의 값) 안의 체크인.
 * - KPI 카드 4개는 설계서 본문에 정의가 없어 (임의 값)으로 정했다:
 *   긴급 인원, 주의 인원, 60일 무응답 인원(reminder.no_response_days), 긴급 대응률(긴급 졸업생 중
 *   dashboard.display.urgent_response_days일(기본 7일) 안에 연락 기록이 있는 비율).
 */
import { toDate, type DateInput } from "@/lib/datetime";
import { RISK_LEVEL, type RiskLevelCode } from "@/lib/codes";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface RiskReason {
  code: string;
  label: string | null;
  points: number | null;
}

/**
 * risk_scores.reasons → 태그 목록. 저장 모양은 [{code, label, points}]이고,
 * 예전 모양(코드 문자열 배열)도 받는다.
 */
export function normalizeReasons(raw: unknown): RiskReason[] {
  if (!Array.isArray(raw)) return [];
  const out: RiskReason[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim() !== "") {
      out.push({ code: item.trim(), label: null, points: null });
    } else if (item && typeof item === "object" && "code" in item) {
      const r = item as { code: unknown; label?: unknown; points?: unknown };
      if (typeof r.code !== "string" || r.code === "") continue;
      out.push({
        code: r.code,
        label: typeof r.label === "string" && r.label !== "" ? r.label : null,
        points: typeof r.points === "number" ? r.points : null,
      });
    }
  }
  return out;
}

export interface DashboardGraduate {
  id: string;
  name: string | null;
  dept: string | null;
  /** YYYY-MM-DD */
  gradDate: string | null;
  status: string;
  level: RiskLevelCode | null;
  score: number | null;
  reasons: RiskReason[];
  lastCheckinAt: string | null;
  /** 체크인이 없을 때 무응답 기간의 기준(가입 동의 시각) */
  consentAt: string | null;
  /** 반송 누적으로 "연락처 확인 필요" (contact_check_needed) */
  contactCheck: boolean;
}

/** 마지막 응답 시각: 마지막 체크인, 없으면 가입 동의 시각 (compute_risk·bulk_message_targets와 같은 기준) */
export function lastResponseAt(g: {
  lastCheckinAt: string | null;
  consentAt: string | null;
}): string | null {
  return g.lastCheckinAt ?? g.consentAt ?? null;
}

/** 지난 날 수(내림). 값이 없으면 null */
export function daysSince(
  value: DateInput | null | undefined,
  now: Date,
): number | null {
  if (value === null || value === undefined) return null;
  const ms = now.getTime() - toDate(value).getTime();
  return Math.max(0, Math.floor(ms / DAY_MS));
}

export function isRecentCheckin(
  g: { lastCheckinAt: string | null },
  now: Date,
  hours: number,
): boolean {
  if (!g.lastCheckinAt || !(hours > 0)) return false;
  const ms = now.getTime() - toDate(g.lastCheckinAt).getTime();
  return ms >= 0 && ms <= hours * HOUR_MS;
}

const LEVEL_RANK: Record<RiskLevelCode, number> = {
  urgent: 0,
  caution: 1,
  watch: 2,
};

/** 위험도 순 (새 배열). 긴급부터, 같은 등급은 점수·무응답 기간·이름 순 */
export function sortByRisk<T extends DashboardGraduate>(
  rows: readonly T[],
  now: Date,
): T[] {
  const noResp = (g: T) => daysSince(lastResponseAt(g), now) ?? -1;
  return [...rows].sort((a, b) => {
    const la = a.level ? LEVEL_RANK[a.level] : 3;
    const lb = b.level ? LEVEL_RANK[b.level] : 3;
    if (la !== lb) return la - lb;
    const sa = a.score ?? -1;
    const sb = b.score ?? -1;
    if (sa !== sb) return sb - sa;
    const na = noResp(a);
    const nb = noResp(b);
    if (na !== nb) return nb - na;
    return (
      (a.name ?? "").localeCompare(b.name ?? "", "ko") ||
      a.id.localeCompare(b.id)
    );
  });
}

export interface DashboardFilter {
  dept: string | null;
  gradYear: number | null;
  /** 마지막 응답 뒤 n일 이상 */
  noResponseDays: number | null;
  level: RiskLevelCode | null;
}

export const EMPTY_FILTER: DashboardFilter = {
  dept: null,
  gradYear: null,
  noResponseDays: null,
  level: null,
};

/** 무응답 기간 필터 선택지(일). 화면 선택지일 뿐 규칙 숫자가 아니다 (임의 값). */
export const NO_RESPONSE_OPTIONS = [30, 60, 90, 180] as const;

type SearchParams = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  const trimmed = s?.trim();
  return trimmed ? trimmed : null;
}

function positiveInt(v: string | null, max: number): number | null {
  if (!v || !/^\d+$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= max ? n : null;
}

/** URL 검색값 → 필터. 모르는 값은 버린다. */
export function parseDashboardFilter(sp: SearchParams): DashboardFilter {
  const dept = first(sp.dept);
  const year = positiveInt(first(sp.year), 9999);
  const level = first(sp.level);
  return {
    dept: dept && dept.length <= 100 ? dept : null,
    gradYear: year && year >= 1900 ? year : null,
    noResponseDays: positiveInt(first(sp.noResponse), 3650),
    level: RISK_LEVEL.isCode(level) ? level : null,
  };
}

export function gradYearOf(gradDate: string | null): number | null {
  if (!gradDate) return null;
  const m = /^(\d{4})-/.exec(gradDate);
  return m ? Number(m[1]) : null;
}

export function filterGraduates<T extends DashboardGraduate>(
  rows: readonly T[],
  filter: DashboardFilter,
  now: Date,
): T[] {
  return rows.filter((g) => {
    if (filter.dept && g.dept !== filter.dept) return false;
    if (filter.gradYear && gradYearOf(g.gradDate) !== filter.gradYear)
      return false;
    if (filter.level && g.level !== filter.level) return false;
    if (filter.noResponseDays) {
      const d = daysSince(lastResponseAt(g), now);
      if (d === null || d < filter.noResponseDays) return false;
    }
    return true;
  });
}

/** 필터 선택지: 학과(가나다순), 졸업연도(최근 순) */
export function filterOptions(rows: readonly DashboardGraduate[]): {
  depts: string[];
  years: number[];
} {
  const depts = new Set<string>();
  const years = new Set<number>();
  for (const g of rows) {
    if (g.dept) depts.add(g.dept);
    const y = gradYearOf(g.gradDate);
    if (y) years.add(y);
  }
  return {
    depts: [...depts].sort((a, b) => a.localeCompare(b, "ko")),
    years: [...years].sort((a, b) => b - a),
  };
}

export interface KpiOptions {
  /** reminder.no_response_days (기본 60) */
  noResponseDays: number;
  /** dashboard.display.urgent_response_days (기본 7, 임의 값) */
  urgentResponseDays: number;
}

export interface Kpis {
  urgent: number;
  caution: number;
  noResponse: number;
  /** 0~1. 긴급 졸업생이 없으면 null */
  urgentResponseRate: number | null;
  urgentContacted: number;
}

/** KPI 4개 (임의 값). contacts는 담당 졸업생의 연락 기록(누가 했든). */
export function computeKpis(
  rows: readonly DashboardGraduate[],
  contacts: readonly { graduateId: string; createdAt: string }[],
  now: Date,
  opts: KpiOptions,
): Kpis {
  const urgentRows = rows.filter((g) => g.level === "urgent");
  const since = now.getTime() - opts.urgentResponseDays * DAY_MS;
  const contacted = new Set(
    contacts
      .filter((c) => {
        const at = toDate(c.createdAt).getTime();
        return at >= since && at <= now.getTime();
      })
      .map((c) => c.graduateId),
  );
  const urgentContacted = urgentRows.filter((g) => contacted.has(g.id)).length;
  return {
    urgent: urgentRows.length,
    caution: rows.filter((g) => g.level === "caution").length,
    noResponse: rows.filter((g) => {
      const d = daysSince(lastResponseAt(g), now);
      return d !== null && d >= opts.noResponseDays;
    }).length,
    urgentResponseRate:
      urgentRows.length === 0 ? null : urgentContacted / urgentRows.length,
    urgentContacted,
  };
}

/** settings 값 읽기: 숫자가 아니면 기본값 */
export function settingNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (
    typeof value === "string" &&
    value.trim() !== "" &&
    Number.isFinite(Number(value))
  )
    return Number(value);
  return fallback;
}

export interface DisplaySettings {
  recentCheckinHours: number;
  urgentResponseDays: number;
}

export const DISPLAY_DEFAULTS: DisplaySettings = {
  recentCheckinHours: 24,
  urgentResponseDays: 7,
};

/** settings dashboard.display → 표시 기준 */
export function parseDisplaySettings(value: unknown): DisplaySettings {
  const v =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  return {
    recentCheckinHours: settingNumber(
      v.recent_checkin_hours,
      DISPLAY_DEFAULTS.recentCheckinHours,
    ),
    urgentResponseDays: settingNumber(
      v.urgent_response_days,
      DISPLAY_DEFAULTS.urgentResponseDays,
    ),
  };
}
