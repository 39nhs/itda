/**
 * 상담 예약 화면의 순수 함수 (서버·클라이언트 공용).
 *
 * - 빈 시간은 counseling_booking_options() 결과, 내 예약은 my_counseling_sessions() 결과를 받는다.
 * - 날짜 묶음과 "오늘"은 한국 시간(KST) 기준이다.
 * - 규칙 숫자(공개 주 수, 자유 취소 시간)는 settings에서 읽어 인자로 받는다.
 */
import { kstDateKey, toDate, toKstParts, type DateInput } from "@/lib/datetime";

export const COUNSELING_KINDS = [
  "career",
  "documents",
  "mock_interview",
  "wellbeing",
] as const;
export type CounselingKind = (typeof COUNSELING_KINDS)[number];

export const COUNSELING_CHANNELS = ["in_person", "phone", "video"] as const;
export type CounselingChannel = (typeof COUNSELING_CHANNELS)[number];

export const COUNSELING_STATUSES = [
  "booked",
  "completed",
  "cancelled",
  "late_cancelled",
  "no_show",
] as const;
export type CounselingStatus = (typeof COUNSELING_STATUSES)[number];

export function isCounselingKind(v: unknown): v is CounselingKind {
  return (
    typeof v === "string" && (COUNSELING_KINDS as readonly string[]).includes(v)
  );
}

export function isCounselingChannel(v: unknown): v is CounselingChannel {
  return (
    typeof v === "string" &&
    (COUNSELING_CHANNELS as readonly string[]).includes(v)
  );
}

/** counseling_booking_options().slots[] */
export type BookingSlot = {
  slot_id: string;
  counselor_id: string;
  counselor_name: string | null;
  starts_at: string;
  ends_at: string;
  /** null이면 졸업생이 방식을 고른다 */
  channel: CounselingChannel | null;
};

/** counseling_booking_options() */
export type BookingOptions = {
  mode: "slots" | "contact_today";
  counselor_id: string | null;
  approval_required: boolean;
  slots: BookingSlot[];
};

/** my_counseling_sessions() 한 행 */
export type MySession = {
  id: string;
  counselor_id: string | null;
  counselor_name: string | null;
  scheduled_at: string | null;
  channel: string | null;
  kind: string | null;
  status: string;
  question: string | null;
};

/** book_counseling() 결과 */
export type BookingResult = {
  session_id: string | null;
  status: "booked" | "pending_approval" | "contact_today";
  slot_id: string | null;
  counselor_id: string | null;
  scheduled_at: string | null;
  channel: string | null;
  kind: string | null;
  approval_required: boolean;
};

export type SlotDay = {
  /** "2026-12-14" (KST) */
  key: string;
  month: number;
  day: number;
  weekday: string;
  slots: BookingSlot[];
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 오늘(KST)부터 days일 동안의 날짜 칸을 만들고 빈 시간을 날짜별로 나눈다.
 * 칸 안의 시간은 시작 시각 순. 기간 밖의 슬롯은 넣지 않는다.
 */
export function buildSlotDays(
  slots: readonly BookingSlot[],
  now: DateInput,
  days: number,
): SlotDay[] {
  const p = toKstParts(now);
  // KST 자정을 UTC로: 한국 날짜의 00:00 KST = 전날 15:00 UTC
  const startUtc = Date.UTC(p.year, p.month - 1, p.day) - 9 * 60 * 60 * 1000;
  const count = Math.max(0, Math.floor(days));
  const out: SlotDay[] = [];
  const byKey = new Map<string, SlotDay>();
  for (let i = 0; i < count; i += 1) {
    // 정오 근처로 잡아 날짜 경계 계산이 흔들리지 않게 한다
    const at = startUtc + i * DAY_MS + 12 * 60 * 60 * 1000;
    const parts = toKstParts(at);
    const day: SlotDay = {
      key: kstDateKey(at),
      month: parts.month,
      day: parts.day,
      weekday: parts.weekday,
      slots: [],
    };
    out.push(day);
    byKey.set(day.key, day);
  }
  const sorted = [...slots].sort(
    (a, b) => toDate(a.starts_at).getTime() - toDate(b.starts_at).getTime(),
  );
  for (const slot of sorted) {
    byKey.get(kstDateKey(slot.starts_at))?.slots.push(slot);
  }
  return out;
}

/** 빈 시간이 있는 첫 날짜 (없으면 null) */
export function firstAvailableDay(days: readonly SlotDay[]): string | null {
  return days.find((d) => d.slots.length > 0)?.key ?? null;
}

/** 지금 취소하면 늦은 취소인가: 시작 freeCancelHours시간 전이 지났는가 (cancel_counseling과 같은 기준) */
export function isLateCancel(
  scheduledAt: DateInput,
  now: DateInput,
  freeCancelHours: number,
): boolean {
  return (
    toDate(now).getTime() >
    toDate(scheduledAt).getTime() - freeCancelHours * 60 * 60 * 1000
  );
}

/** 졸업생이 취소할 수 있는 예약인가: 예약 상태이고 아직 시작 전 */
export function canCancelSession(session: MySession, now: DateInput): boolean {
  return (
    session.status === "booked" &&
    session.scheduled_at !== null &&
    toDate(session.scheduled_at).getTime() > toDate(now).getTime()
  );
}

/** 내 예약을 다가오는 상담(시작 순)과 지난 예약(최근 순)으로 나눈다 */
export function splitSessions(
  sessions: readonly MySession[],
  now: DateInput,
): { upcoming: MySession[]; past: MySession[] } {
  const upcoming: MySession[] = [];
  const past: MySession[] = [];
  for (const s of sessions) {
    if (canCancelSession(s, now)) upcoming.push(s);
    else past.push(s);
  }
  const time = (s: MySession) =>
    s.scheduled_at ? toDate(s.scheduled_at).getTime() : 0;
  upcoming.sort((a, b) => time(a) - time(b));
  past.sort((a, b) => time(b) - time(a));
  return { upcoming, past };
}

/** 슬롯 목록에 상담사가 둘 이상인가 (시간 옆에 상담사 이름을 보여 줄지) */
export function hasManyCounselors(slots: readonly BookingSlot[]): boolean {
  return new Set(slots.map((s) => s.counselor_id)).size > 1;
}
