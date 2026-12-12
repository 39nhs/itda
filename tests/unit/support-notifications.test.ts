import { describe, expect, it } from "vitest";
import { findBannedTerms, hasMessage } from "@/lib/i18n";
import {
  isKnownNotificationType,
  notificationHref,
  notificationView,
  type NotificationRow,
} from "@/lib/support/notifications";

const PROGRAM_ID = "5b0f6f0e-1d7a-4c38-9a53-0e4d1f2b3c4d";

const row = (
  type: string,
  payload: Record<string, unknown> = {},
): NotificationRow => ({
  id: "n1",
  type,
  target_id: null,
  payload,
  scheduled_at: "2026-12-13T00:00:00Z",
  read_at: null,
});

const GRADUATE_TYPES = [
  "apply_open_soon",
  "application_result",
  "application_cancelled",
  "late_cancel_penalty",
  "waitlist_moved",
  "waitlist_promoted",
  "schedule_conflict_choice",
  "confirm_due_soon",
  "confirm_expired",
  "program_changed",
  "program_cancelled",
  "next_round_open",
  "program_starting",
  "selection_result",
  "program_completed",
  "no_show_penalty",
  "appeal_answered",
  "counseling_booked",
  "counseling_approved",
  "counseling_rejected",
  "counseling_reminder_day_before",
  "counseling_reminder_hour_before",
  "counseling_cancelled",
  "counseling_cancelled_by_counselor",
  "employment_rejected",
  "registration_approved",
  "registration_rejected",
  "counselor_changed",
  "interview_result_check",
  "checkin_reminder",
  "checkin_reminder_resend",
  "recommendation_digest",
  "welcome",
];

describe("알림함 문구", () => {
  it("졸업생이 받는 type(docs/notification-types.md)마다 제목 문구가 있다", () => {
    for (const type of GRADUATE_TYPES) {
      expect(isKnownNotificationType(type), type).toBe(true);
      expect(
        hasMessage(`graduate.support.notifications.types.${type}.title`),
        type,
      ).toBe(true);
    }
  });

  it("payload가 비어 있어도 자리표시({...})가 남지 않고 금지어가 없다", () => {
    for (const type of GRADUATE_TYPES) {
      const v = notificationView(row(type));
      expect(v.title, type).not.toMatch(/\{\w+\}/);
      expect(v.body, type).not.toMatch(/\{\w+\}/);
      expect(findBannedTerms(`${v.title} ${v.body}`, "graduate"), type).toEqual(
        [],
      );
    }
  });

  it("프로그램 이름과 순번, 시각(KST)을 넣는다", () => {
    expect(
      notificationView(
        row("waitlist_moved", { program_title: "가상 인턴십", waitlist_no: 2 }),
      ).body,
    ).toBe("가상 인턴십 대기 2번이에요.");
    expect(
      notificationView(
        row("waitlist_promoted", {
          program_title: "가상 인턴십",
          confirm_due_at: "2026-12-14T01:00:00Z",
        }),
      ).body,
    ).toBe("가상 인턴십 참여 확정을 12월 14일 (월) 10:00 KST까지 눌러 주세요.");
    expect(
      notificationView(
        row("counseling_booked", { scheduled_at: "2026-12-15T05:00:00Z" }),
      ).body,
    ).toBe("12월 15일 (화) 14:00 KST 상담이 잡혔어요.");
  });

  it("결과·상태에 따라 본문을 고른다", () => {
    expect(
      notificationView(
        row("selection_result", { program_title: "캠프", result: "rejected" }),
      ).body,
    ).toContain("이번엔 선발되지 않았어요");
    expect(
      notificationView(
        row("application_result", {
          program_title: "캠프",
          status: "confirmed",
        }),
      ).body,
    ).toBe("캠프 참여가 확정됐어요.");
    expect(
      notificationView(
        row("counseling_cancelled", {
          scheduled_at: "2026-12-15T05:00:00Z",
          late: true,
        }),
      ).body,
    ).toContain("늦은 취소");
    expect(
      notificationView(
        row("counseling_booked", {
          scheduled_at: "2026-12-15T05:00:00Z",
          approval_required: true,
        }),
      ).body,
    ).toContain("확인하면 확정");
    expect(
      notificationView(row("appeal_answered", { decision: "accepted" })).body,
    ).toContain("제한이 풀렸어요");
    expect(
      notificationView(row("employment_rejected", { reason: "입사일 확인" }))
        .body,
    ).toBe("상담사 메모: 입사일 확인");
  });

  it("모르는 type은 기본 문구", () => {
    const v = notificationView(row("something_new"));
    expect(v.title).toBe("새 소식이 있어요");
    expect(v.href).toBeNull();
  });
});

describe("알림 링크", () => {
  it("신청·선발 알림은 내 신청 현황, 상담은 상담 예약, 취업 반려는 취업 소식", () => {
    expect(notificationHref("waitlist_promoted", {})).toBe("/applications");
    expect(notificationHref("selection_result", {})).toBe("/applications");
    expect(notificationHref("counseling_reminder_day_before", {})).toBe(
      "/counsel",
    );
    expect(notificationHref("employment_rejected", {})).toBe("/employment");
    expect(notificationHref("checkin_reminder", {})).toBe("/checkin");
  });

  it("프로그램 알림은 uuid일 때만 상세로, 아니면 목록으로", () => {
    expect(
      notificationHref("apply_open_soon", { program_id: PROGRAM_ID }),
    ).toBe(`/programs/${PROGRAM_ID}`);
    expect(
      notificationHref("apply_open_soon", { program_id: "../../admin" }),
    ).toBe("/programs");
    expect(
      notificationHref("program_cancelled", { program_id: PROGRAM_ID }),
    ).toBe("/programs");
  });
});
