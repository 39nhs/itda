/**
 * 프로그램 카드·상세·신청 화면의 표시 계산 (순수 함수, 서버·클라이언트 공용).
 * - 신청 단계(오픈 전·신청 중·마감), 경쟁률 문구(설계서 "경쟁률 표시"), 배지, 자격 미달 이유
 * - 서버 시각 보정과 카운트다운
 */
import { DEGREE } from "@/lib/codes";
import { formatKstShort } from "@/lib/datetime";
import { residenceRuleText } from "@/lib/exceptions/residence-text";
import { koT, type MessageKey, type MessageValues, type T } from "@/lib/i18n";
import {
  checkEligibility,
  type EligibilityFailure,
} from "@/lib/scoring/common";
import {
  badgesForPrograms,
  formatRatio,
  type CompetitionBadge,
} from "@/lib/scoring/competition";
import type { Eligibility } from "@/lib/scoring/types";
import type { GraduateProfile, ProgramRow, ProgramStatsRow } from "./types";

const time = (v: string | number | Date) => new Date(v).getTime();

// ───────────────────────────── 신청 단계 ─────────────────────────────

export type ProgramPhase =
  "cancelled" | "closed" | "paused" | "before_wish" | "wishing" | "open";

/**
 * 지금 신청 단계. 서버 판정(apply_to_program)과 같은 순서: 운영 취소 → 마감 → 일시 중지 → 오픈 전 → 신청 중.
 * 마감 뒤에는 일시 중지여도 "마감"으로 본다.
 */
export function programPhase(
  p: Pick<
    ProgramRow,
    "status" | "wish_opens_at" | "apply_opens_at" | "apply_closes_at"
  >,
  now: number,
): ProgramPhase {
  if (p.status === "cancelled") return "cancelled";
  if (now >= time(p.apply_closes_at)) return "closed";
  if (p.status === "paused") return "paused";
  if (now < time(p.apply_opens_at)) {
    return p.wish_opens_at && now < time(p.wish_opens_at)
      ? "before_wish"
      : "wishing";
  }
  return "open";
}

/** 단계 문구 (카드 위 한 줄) */
export function phaseLabel(p: ProgramRow, now: number, t: T = koT): string {
  const P = "graduate.programs.phase";
  switch (programPhase(p, now)) {
    case "cancelled":
      return t(`${P}.cancelled`);
    case "closed":
      return t(`${P}.closed`);
    case "paused":
      return t(`${P}.paused`);
    case "before_wish":
      return t(`${P}.beforeWish`, {
        at: formatKstShort(p.wish_opens_at as string, t.locale),
      });
    case "wishing":
      return t(`${P}.wishing`, {
        at: formatKstShort(p.apply_opens_at, t.locale),
      });
    case "open":
      return t(`${P}.open`, {
        at: formatKstShort(p.apply_closes_at, t.locale),
      });
  }
}

/** 관심 담기를 할 수 있는 단계인지 (toggle_wishlist: 마감 전, 담기 기간이 있으면 그때부터) */
export function canWish(phase: ProgramPhase): boolean {
  return phase === "wishing" || phase === "open" || phase === "paused";
}

// ───────────────────────────── 경쟁률 표시 ─────────────────────────────

export type CompetitionDisplay =
  | { kind: "expected"; wish: number; capacity: number; ratio: number }
  | { kind: "selective"; applied: number; capacity: number; ratio: number }
  | { kind: "seats"; remaining: number; capacity: number }
  | { kind: "waitlist"; waitlist: number }
  | { kind: "waitlist_closed"; waitlist: number }
  | { kind: "full" };

/**
 * 설계서 "경쟁률 표시":
 * - 오픈 전: 관심 담기 인원으로 "예상 4.8 : 1"
 * - 신청 중 선발형(추천형 포함): "신청 42 / 정원 10 · 4.2 : 1"
 * - 신청 중 선착순: "남은 자리 7", 정원이 차면 "대기 12명", 대기 한도가 차면 "대기 마감"
 */
export function competitionDisplay(
  p: Pick<ProgramRow, "selection_type" | "apply_opens_at" | "capacity">,
  s: Pick<
    ProgramStatsRow,
    | "wish_count"
    | "applied_count"
    | "capacity"
    | "remaining"
    | "waitlist_count"
    | "waitlist_remaining"
  >,
  now: number,
): CompetitionDisplay {
  const capacity = s.capacity || p.capacity;
  if (now < time(p.apply_opens_at)) {
    return {
      kind: "expected",
      wish: s.wish_count,
      capacity,
      ratio: capacity > 0 ? s.wish_count / capacity : 0,
    };
  }
  if (p.selection_type !== "first_come") {
    return {
      kind: "selective",
      applied: s.applied_count,
      capacity,
      ratio: capacity > 0 ? s.applied_count / capacity : 0,
    };
  }
  if (s.remaining > 0)
    return { kind: "seats", remaining: s.remaining, capacity };
  if (s.waitlist_remaining === 0)
    return { kind: "waitlist_closed", waitlist: s.waitlist_count };
  if (s.waitlist_count > 0)
    return { kind: "waitlist", waitlist: s.waitlist_count };
  return { kind: "full" };
}

export function competitionMessage(d: CompetitionDisplay): {
  key: MessageKey;
  values?: MessageValues;
} {
  const P = "graduate.programs.competition";
  switch (d.kind) {
    case "expected":
      return {
        key: `${P}.expected`,
        values: {
          wish: d.wish,
          capacity: d.capacity,
          ratio: formatRatio(d.ratio),
        },
      };
    case "selective":
      return {
        key: `${P}.selective`,
        values: {
          applied: d.applied,
          capacity: d.capacity,
          ratio: formatRatio(d.ratio),
        },
      };
    case "seats":
      return {
        key: `${P}.seats`,
        values: { remaining: d.remaining, capacity: d.capacity },
      };
    case "waitlist":
      return { key: `${P}.waitlist`, values: { waitlist: d.waitlist } };
    case "waitlist_closed":
      return { key: `${P}.waitlistClosed` };
    case "full":
      return { key: `${P}.full` };
  }
}

export function competitionText(d: CompetitionDisplay, t: T = koT): string {
  const { key, values } = competitionMessage(d);
  return t(key, values);
}

/** 선착순이고 대기 한도까지 찼는지 ("대기 마감" + 다음 회차 알림) */
export function isWaitlistClosed(
  p: Pick<ProgramRow, "selection_type">,
  s: Pick<ProgramStatsRow, "remaining" | "waitlist_remaining">,
): boolean {
  return (
    p.selection_type === "first_come" &&
    s.remaining <= 0 &&
    s.waitlist_remaining === 0
  );
}

// ───────────────────────────── 배지 ─────────────────────────────

const BADGE_KEYS: Record<CompetitionBadge, MessageKey> = {
  "마감 임박": "graduate.programs.badge.closingSoon",
  여유: "graduate.programs.badge.relaxed",
  인기: "graduate.programs.badge.popular",
};

export function badgeLabel(b: CompetitionBadge, t: T = koT): string {
  return t(BADGE_KEYS[b]);
}

/**
 * 프로그램 여러 개의 배지. 운영 취소·마감된 프로그램은 배지를 붙이지 않고, 인기 기준(상위 10%)에서도 뺀다.
 * program_stats.capacity가 정원을 따르므로 lib/scoring/competition.ts에 그대로 넘긴다.
 */
export function computeBadges(
  items: { program: ProgramRow; stats: ProgramStatsRow }[],
  now: number,
): Map<string, CompetitionBadge[]> {
  const live = items.filter((i) => {
    const phase = programPhase(i.program, now);
    return phase !== "cancelled" && phase !== "closed";
  });
  const computed = badgesForPrograms(
    live.map((i) => ({ program: i.program, stats: i.stats })),
    new Date(now),
  );
  const out = new Map<string, CompetitionBadge[]>();
  for (const i of items)
    out.set(i.program.id, computed.get(i.program.id)?.badges ?? []);
  return out;
}

// ───────────────────────────── 자격 ─────────────────────────────

/**
 * 본인 정보로 본 자격 미달 코드. 서버(program_eligibility_failures)와 같은 규칙이고,
 * 학위 조건에는 코드(bachelor)와 한국어 라벨(학사)을 모두 받는다. 졸업일·학과가 없으면 서버처럼 미달로 본다.
 */
export function eligibilityFailures(
  profile: Pick<
    GraduateProfile,
    "dept" | "degree" | "grad_date" | "residence_status"
  > | null,
  eligibility: Eligibility | null,
  now: number,
): EligibilityFailure[] {
  if (!profile) return [];
  const e = eligibility ?? {};
  const failures = checkEligibility(
    {
      dept: profile.dept ?? "",
      degree: profile.degree ?? "",
      grad_date: profile.grad_date ?? "",
      residence_status: profile.residence_status ?? null,
    },
    e,
    new Date(now),
  ).failures.filter((f) => {
    if (f !== "degree") return true;
    const label = profile.degree ? DEGREE.label(profile.degree) : undefined;
    return !(label && e.degrees?.includes(label));
  });
  // 졸업일이 없으면 checkEligibility의 날짜 계산이 NaN이 되어 통과로 나올 수 있다. 서버는 미달로 본다.
  if (!profile.grad_date) {
    if (
      e.grad_years &&
      e.grad_years.length > 0 &&
      !failures.includes("grad_year")
    )
      failures.push("grad_year");
    if (e.grad_within_months != null && !failures.includes("grad_within"))
      failures.push("grad_within");
  }
  const order: EligibilityFailure[] = [
    "grad_year",
    "grad_within",
    "dept",
    "degree",
    "residence",
  ];
  return order.filter((f) => failures.includes(f));
}

function formatPeriodMonths(n: number, t: T): string {
  return n % 12 === 0
    ? t("graduate.programs.eligibility.years", { n: n / 12 })
    : t("graduate.programs.eligibility.months", { n });
}

function degreeLabels(values: string[]): string {
  return values.map((v) => DEGREE.label(v) ?? v).join("·");
}

/** 자격 조건 하나하나를 문구로 ("졸업 2년 이내만 가능"). 조건이 없으면 빈 배열 */
export function eligibilityRuleTexts(
  eligibility: Eligibility | null,
  t: T = koT,
): string[] {
  const e = eligibility ?? {};
  const P = "graduate.programs.eligibility";
  const out: string[] = [];
  if (e.grad_years && e.grad_years.length > 0)
    out.push(t(`${P}.gradYears`, { years: e.grad_years.join("·") }));
  if (e.grad_within_months != null)
    out.push(
      t(`${P}.gradWithin`, {
        period: formatPeriodMonths(e.grad_within_months, t),
      }),
    );
  if (e.depts && e.depts.length > 0)
    out.push(t(`${P}.depts`, { depts: e.depts.join("·") }));
  if (e.degrees && e.degrees.length > 0)
    out.push(t(`${P}.degrees`, { degrees: degreeLabels(e.degrees) }));
  if (e.residence_statuses && e.residence_statuses.length > 0)
    out.push(residenceRuleText(e.residence_statuses, t));
  return out;
}

/** 자격 미달 코드 → 이유 문구. RPC DETAIL("grad_year,dept")에도 쓴다. */
export function eligibilityReasonTexts(
  failures: readonly string[],
  eligibility: Eligibility | null,
  t: T = koT,
): string[] {
  const e = eligibility ?? {};
  const P = "graduate.programs.eligibility";
  const out: string[] = [];
  for (const f of failures) {
    if (f === "grad_year" && e.grad_years?.length)
      out.push(t(`${P}.gradYears`, { years: e.grad_years.join("·") }));
    else if (f === "grad_within" && e.grad_within_months != null)
      out.push(
        t(`${P}.gradWithin`, {
          period: formatPeriodMonths(e.grad_within_months, t),
        }),
      );
    else if (f === "dept" && e.depts?.length)
      out.push(t(`${P}.depts`, { depts: e.depts.join("·") }));
    else if (f === "degree" && e.degrees?.length)
      out.push(t(`${P}.degrees`, { degrees: degreeLabels(e.degrees) }));
    else if (f === "residence" && e.residence_statuses?.length)
      out.push(residenceRuleText(e.residence_statuses, t));
  }
  return out;
}

// ───────────────────────────── 서버 시각·카운트다운 ─────────────────────────────

/**
 * 서버 시각과 이 기기 시계의 차이(ms). 요청을 보낸 시각과 받은 시각의 가운데에 서버가 시각을 읽었다고 본다.
 * 보정한 지금 = Date.now() + offset
 */
export function estimateClockOffset(sample: {
  sentAt: number;
  serverNow: number;
  receivedAt: number;
}): number {
  const mid = sample.sentAt + (sample.receivedAt - sample.sentAt) / 2;
  return Math.round(sample.serverNow - mid);
}

/** 여러 번 잰 값 중 왕복 시간이 가장 짧은 것을 쓴다 (네트워크 지연이 적을수록 정확) */
export function bestClockOffset(
  samples: { sentAt: number; serverNow: number; receivedAt: number }[],
): number | null {
  if (samples.length === 0) return null;
  const best = [...samples].sort(
    (a, b) => a.receivedAt - a.sentAt - (b.receivedAt - b.sentAt),
  )[0];
  return estimateClockOffset(best);
}

/** 남은 시간 → "1일 02:03:04" 또는 "02:03:04". 지났으면 "00:00:00". 초는 올림(0.2초 남으면 1초). */
export function formatCountdown(ms: number, t: T = koT): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  const hms = `${pad(h)}:${pad(m)}:${pad(s)}`;
  return days > 0
    ? `${t("graduate.programs.apply.days", { n: days })} ${hms}`
    : hms;
}

/** 남은 시간 → "5시간 3분" / "12분" (확정 마감처럼 시간 단위 안내). 분은 올림. */
export function formatHoursMinutes(ms: number, t: T = koT): string {
  const totalMin = Math.max(0, Math.ceil(ms / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0
    ? t("graduate.programs.applications.hoursMinutes", { h, m })
    : t("graduate.programs.applications.minutes", { m });
}
