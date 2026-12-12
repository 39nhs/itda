import { describe, expect, it } from "vitest";
import { DAY_MS, HOUR_MS } from "@/lib/scoring/common";
import type { ScoreDetail } from "@/lib/scoring/selection";
import { NOW, application, program } from "./fixtures.test-helpers";
import {
  activePenalties,
  activeSelectiveCount,
  applicationGroup,
  canCancel,
  cancelDeadline,
  confirmRemaining,
  findScheduleConflicts,
  isLateCancel,
  scoreItems,
  showsScore,
  similarPrograms,
} from "./applications";

const iso = (ms: number) => new Date(ms).toISOString();

describe("상태별 묶음 (와이어프레임 네 상태 + 지난 신청)", () => {
  it("선발됨·확정·대기·접수 완료와 나머지", () => {
    expect(applicationGroup("selected")).toBe("action");
    expect(applicationGroup("confirmed")).toBe("confirmed");
    expect(applicationGroup("waitlisted")).toBe("waiting");
    expect(applicationGroup("submitted")).toBe("submitted");
    for (const s of [
      "rejected",
      "cancelled",
      "forfeited",
      "op_cancelled",
      "completed",
      "no_show",
    ]) {
      expect(applicationGroup(s)).toBe("past");
    }
  });
});

describe("취소", () => {
  it("진행 중 상태이고 시작 전이면 취소할 수 있다 (cancel_closed 기준)", () => {
    const p = program({ starts_at: iso(NOW + DAY_MS) });
    expect(canCancel(application({ status: "confirmed" }), p, NOW)).toBe(true);
    expect(canCancel(application({ status: "waitlisted" }), p, NOW)).toBe(true);
    expect(
      canCancel(
        application({ status: "confirmed" }),
        program({ starts_at: iso(NOW - 1) }),
        NOW,
      ),
    ).toBe(false);
    expect(canCancel(application({ status: "rejected" }), p, NOW)).toBe(false);
    expect(
      canCancel(
        application({ status: "submitted" }),
        program({ starts_at: null }),
        NOW,
      ),
    ).toBe(true);
  });

  it("자유 취소 마감: 프로그램 값이 우선, 없으면 시작 N일 전(settings), 둘 다 없으면 모름", () => {
    const starts = NOW + 10 * DAY_MS;
    expect(
      cancelDeadline(
        program({ cancel_deadline: iso(NOW), starts_at: iso(starts) }),
        3,
      ),
    ).toBe(NOW);
    expect(cancelDeadline(program({ starts_at: iso(starts) }), 3)).toBe(
      starts - 3 * DAY_MS,
    );
    expect(
      cancelDeadline(program({ starts_at: iso(starts) }), null),
    ).toBeNull();
    expect(cancelDeadline(program({ starts_at: null }), 3)).toBeNull();
  });

  it("늦은 취소는 자리를 가진 신청을 마감 뒤에 취소할 때만", () => {
    const p = program({ starts_at: iso(NOW + 2 * DAY_MS) }); // 시작 2일 전 → 3일 전 마감이 지남
    expect(isLateCancel(application({ status: "confirmed" }), p, NOW, 3)).toBe(
      true,
    );
    expect(isLateCancel(application({ status: "selected" }), p, NOW, 3)).toBe(
      true,
    );
    expect(isLateCancel(application({ status: "waitlisted" }), p, NOW, 3)).toBe(
      false,
    );
    expect(isLateCancel(application({ status: "confirmed" }), p, NOW, 1)).toBe(
      false,
    );
    expect(
      isLateCancel(application({ status: "confirmed" }), p, NOW, null),
    ).toBeNull();
  });
});

describe("확정 남은 시간", () => {
  it("확정 마감까지 남은 ms, 지나면 0, 마감이 없으면 null", () => {
    expect(
      confirmRemaining(
        application({ confirm_due_at: iso(NOW + 5 * HOUR_MS) }),
        NOW,
      ),
    ).toBe(5 * HOUR_MS);
    expect(
      confirmRemaining(application({ confirm_due_at: iso(NOW - 1) }), NOW),
    ).toBe(0);
    expect(confirmRemaining(application(), NOW)).toBeNull();
  });
});

describe("일정 겹침", () => {
  it("확정 신청과 진행 기간이 겹치는 선발·대기 신청을 짝짓는다", () => {
    const a = {
      application: application({
        id: "a",
        program_id: "pa",
        status: "confirmed",
      }),
      program: program({
        id: "pa",
        starts_at: "2027-01-05T00:00:00Z",
        ends_at: "2027-01-09T00:00:00Z",
      }),
    };
    const b = {
      application: application({
        id: "b",
        program_id: "pb",
        status: "selected",
      }),
      program: program({
        id: "pb",
        starts_at: "2027-01-08T00:00:00Z",
        ends_at: "2027-01-12T00:00:00Z",
      }),
    };
    const c = {
      application: application({
        id: "c",
        program_id: "pc",
        status: "waitlisted",
      }),
      program: program({
        id: "pc",
        starts_at: "2027-02-01T00:00:00Z",
        ends_at: "2027-02-02T00:00:00Z",
      }),
    };
    const d = {
      application: application({
        id: "d",
        program_id: "pd",
        status: "submitted",
      }),
      program: program({
        id: "pd",
        starts_at: "2027-01-06T00:00:00Z",
        ends_at: "2027-01-07T00:00:00Z",
      }),
    };
    const pairs = findScheduleConflicts([a, b, c, d]);
    expect(
      pairs.map((p) => [p.confirmed.application.id, p.other.application.id]),
    ).toEqual([["a", "b"]]);
  });
});

describe("신청 제한", () => {
  it("해제되지 않았고 종료일 전인 제한만, 늦게 끝나는 것부터", () => {
    const base = { application_id: null, created_at: iso(NOW - DAY_MS) };
    const list = activePenalties(
      [
        {
          ...base,
          id: "1",
          reason: "no_show",
          until: iso(NOW + DAY_MS),
          lifted_at: null,
        },
        {
          ...base,
          id: "2",
          reason: "no_show",
          until: iso(NOW - 1),
          lifted_at: null,
        },
        {
          ...base,
          id: "3",
          reason: "late_cancel",
          until: iso(NOW + 5 * DAY_MS),
          lifted_at: null,
        },
        {
          ...base,
          id: "4",
          reason: "no_show",
          until: iso(NOW + DAY_MS),
          lifted_at: iso(NOW - 10),
        },
      ],
      NOW,
    );
    expect(list.map((p) => p.id)).toEqual(["3", "1"]);
  });
});

describe("비슷한 프로그램 (선발되지 않았을 때)", () => {
  it("같은 유형이거나 직무가 겹치고, 같은 회차 묶음이 아니고, 마감 전이며 신청하지 않은 것", () => {
    const base = program({
      id: "base",
      type: "internship",
      job_tags: ["marketing"],
      series_id: null,
    });
    const c = (over: Partial<ReturnType<typeof program>>) =>
      program({ apply_closes_at: iso(NOW + DAY_MS), ...over });
    const ids = similarPrograms(
      base,
      [
        c({ id: "same-type", type: "internship", job_tags: [] }),
        c({ id: "same-job", type: "camp", job_tags: ["marketing"] }),
        c({ id: "other", type: "camp", job_tags: ["it"] }),
        c({ id: "next-round", type: "internship", series_id: "base" }),
        c({ id: "closed", type: "internship", apply_closes_at: iso(NOW - 1) }),
        c({ id: "applied", type: "internship" }),
        c({ id: "cancelled", type: "internship", status: "cancelled" }),
      ],
      new Set(["applied"]),
      NOW,
    );
    expect(ids).toEqual(["same-type", "same-job"]);
  });
});

describe("선발 점수 구성", () => {
  const detail: ScoreDetail = {
    job_match: 40,
    eligibility: 20,
    unemployed_period: 10,
    engagement: 15,
    recent_participation: -10,
    total: 75,
    basis: {
      matched_tags: ["마케팅"],
      eligible: true,
      eligibility_messages: [],
      unemployed_months: 13,
      checkins_3m: 2,
      counseling_3m: 1,
      recent_program_ids: [],
      as_of: "2026-12-20T01:00:00Z",
    },
  };

  it("선발형·추천형이고 결과가 나온 뒤에만 본인에게 보인다", () => {
    const sel = program({ selection_type: "selective" });
    expect(
      showsScore(
        application({ status: "selected", score_detail: detail }),
        sel,
      ),
    ).toBe(true);
    expect(
      showsScore(
        application({ status: "rejected", score_detail: detail }),
        sel,
      ),
    ).toBe(true);
    expect(
      showsScore(
        application({ status: "submitted", score_detail: detail }),
        sel,
      ),
    ).toBe(false);
    expect(
      showsScore(application({ status: "selected", score_detail: null }), sel),
    ).toBe(false);
    expect(
      showsScore(
        application({ status: "confirmed", score_detail: detail }),
        program(),
      ),
    ).toBe(false);
  });

  it("항목별 점수 다섯 줄", () => {
    expect(scoreItems(detail).map((r) => r.points)).toEqual([
      40, 20, 10, 15, -10,
    ]);
  });
});

describe("동시 신청 수", () => {
  it("선발형·추천형의 진행 중 신청만 센다", () => {
    const sel = program({ id: "s", selection_type: "selective" });
    const ref = program({ id: "r", selection_type: "referral" });
    const fc = program({ id: "f" });
    expect(
      activeSelectiveCount([
        { application: application({ status: "submitted" }), program: sel },
        { application: application({ status: "waitlisted" }), program: ref },
        { application: application({ status: "rejected" }), program: sel },
        { application: application({ status: "confirmed" }), program: fc },
      ]),
    ).toBe(2);
  });
});
