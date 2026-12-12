import { describe, expect, it } from "vitest";
import {
  buildSlotDays,
  canCancelSession,
  firstAvailableDay,
  hasManyCounselors,
  isLateCancel,
  splitSessions,
  type BookingSlot,
  type MySession,
} from "@/lib/support/counsel";

const slot = (id: string, startsAt: string, counselor = "c1"): BookingSlot => ({
  slot_id: id,
  counselor_id: counselor,
  counselor_name: "상담사 하나",
  starts_at: startsAt,
  ends_at: startsAt,
  channel: null,
});

const session = (
  id: string,
  scheduledAt: string | null,
  status = "booked",
): MySession => ({
  id,
  counselor_id: "c1",
  counselor_name: "상담사 하나",
  scheduled_at: scheduledAt,
  channel: "phone",
  kind: "career",
  status,
  question: null,
});

describe("상담 빈 시간 캘린더 (KST 날짜 칸)", () => {
  // 2026-12-13 23:30 KST (일요일)
  const now = "2026-12-13T14:30:00Z";

  it("오늘(KST)부터 days일 칸을 만들고 슬롯을 한국 날짜로 나눈다", () => {
    const days = buildSlotDays(
      [
        slot("b", "2026-12-14T06:00:00Z"), // 12-14 15:00 KST
        slot("a", "2026-12-14T01:00:00Z"), // 12-14 10:00 KST
        slot("c", "2026-12-14T15:30:00Z"), // 12-15 00:30 KST
      ],
      now,
      14,
    );
    expect(days).toHaveLength(14);
    expect(days[0]).toMatchObject({
      key: "2026-12-13",
      weekday: "일",
      slots: [],
    });
    expect(days[1].key).toBe("2026-12-14");
    expect(days[1].slots.map((s) => s.slot_id)).toEqual(["a", "b"]);
    expect(days[2].slots.map((s) => s.slot_id)).toEqual(["c"]);
    expect(days[13].key).toBe("2026-12-26");
    expect(firstAvailableDay(days)).toBe("2026-12-14");
  });

  it("기간 밖의 슬롯은 넣지 않고, 빈 시간이 없으면 첫 날짜가 없다", () => {
    const days = buildSlotDays([slot("x", "2027-01-20T01:00:00Z")], now, 14);
    expect(days.every((d) => d.slots.length === 0)).toBe(true);
    expect(firstAvailableDay(days)).toBeNull();
    expect(buildSlotDays([], now, 0)).toEqual([]);
  });

  it("월말을 넘어가도 날짜가 이어진다", () => {
    const days = buildSlotDays([], "2026-12-30T00:00:00Z", 3);
    expect(days.map((d) => d.key)).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
    ]);
  });

  it("상담사가 둘 이상이면 이름을 함께 보여 준다", () => {
    expect(hasManyCounselors([slot("a", now), slot("b", now)])).toBe(false);
    expect(hasManyCounselors([slot("a", now), slot("b", now, "c2")])).toBe(
      true,
    );
  });
});

describe("상담 취소", () => {
  const start = "2026-12-14T06:00:00Z";

  it("시작 n시간 전이 지나면 늦은 취소다 (cancel_counseling과 같은 기준)", () => {
    expect(isLateCancel(start, "2026-12-14T02:59:00Z", 3)).toBe(false);
    expect(isLateCancel(start, "2026-12-14T03:00:00Z", 3)).toBe(false);
    expect(isLateCancel(start, "2026-12-14T03:00:01Z", 3)).toBe(true);
  });

  it("예약 상태이고 시작 전인 것만 취소할 수 있다", () => {
    const now = "2026-12-14T00:00:00Z";
    expect(canCancelSession(session("a", start), now)).toBe(true);
    expect(canCancelSession(session("b", start, "cancelled"), now)).toBe(false);
    expect(canCancelSession(session("c", "2026-12-13T00:00:00Z"), now)).toBe(
      false,
    );
    expect(canCancelSession(session("d", null), now)).toBe(false);
  });

  it("다가오는 상담은 시작 순, 지난 예약은 최근 순", () => {
    const now = "2026-12-14T00:00:00Z";
    const { upcoming, past } = splitSessions(
      [
        session("late", "2026-12-20T00:00:00Z"),
        session("soon", "2026-12-15T00:00:00Z"),
        session("old", "2026-12-01T00:00:00Z", "completed"),
        session("cancel", "2026-12-16T00:00:00Z", "cancelled"),
      ],
      now,
    );
    expect(upcoming.map((s) => s.id)).toEqual(["soon", "late"]);
    expect(past.map((s) => s.id)).toEqual(["cancel", "old"]);
  });
});
