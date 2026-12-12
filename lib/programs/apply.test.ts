import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n";
import { DAY_MS } from "@/lib/scoring/common";
import { NOW, application, card } from "./fixtures.test-helpers";
import {
  canReapply,
  candidateState,
  initialSelection,
  nextOpening,
  resultMessage,
  type CandidateContext,
} from "./apply";

const iso = (ms: number) => new Date(ms).toISOString();
const ctx: CandidateContext = {
  now: NOW,
  penaltyUntil: undefined,
  approvalStatus: "approved",
};
const msg = (s: ReturnType<typeof candidateState>) =>
  s.message ? t(s.message.key, s.message.values) : null;

describe("신청할 프로그램 고르기", () => {
  it("신청 중이면 고를 수 있고 바로 보낼 수 있다", () => {
    const s = candidateState(card(), ctx);
    expect(s).toMatchObject({
      phase: "open",
      selectable: true,
      sendable: true,
      block: null,
    });
  });

  it("오픈 전이면 미리 골라 둘 수 있지만 보낼 수는 없다 (버튼 비활성)", () => {
    const s = candidateState(card({ apply_opens_at: iso(NOW + DAY_MS) }), ctx);
    expect(s).toMatchObject({
      phase: "wishing",
      selectable: true,
      sendable: false,
    });
  });

  it("이미 신청한 것은 막고 상태를 보여 준다. 스스로 취소한 것은 다시 신청할 수 있다", () => {
    const applied = candidateState(
      card({}, {}, { application: application({ status: "waitlisted" }) }),
      ctx,
    );
    expect(applied.block).toBe("applied");
    expect(msg(applied)).toBe("이미 신청했어요: 대기");
    const reapply = candidateState(
      card({}, {}, { application: application({ status: "cancelled" }) }),
      ctx,
    );
    expect(reapply.sendable).toBe(true);
    expect(
      canReapply(application({ status: "cancelled", late_cancel: true })),
    ).toBe(false);
  });

  it("자격 미달이면 이유를 보이고 막는다", () => {
    const s = candidateState(
      card({}, {}, { ineligibleReasons: ["졸업 2년 이내만 가능"] }),
      ctx,
    );
    expect(s.block).toBe("ineligible");
    expect(msg(s)).toBe("신청할 수 없어요: 졸업 2년 이내만 가능");
  });

  it("신청 제한 중에는 선발형만 막고 제한 종료일을 보인다. 선착순은 허용", () => {
    const penalized = { ...ctx, penaltyUntil: "2026-12-20T01:00:00Z" };
    const sel = candidateState(
      card({ selection_type: "selective" }),
      penalized,
    );
    expect(sel.block).toBe("penalized");
    expect(msg(sel)).toContain("12월 20일 (일) 10:00 KST까지");
    expect(candidateState(card(), penalized).sendable).toBe(true);
    expect(
      msg(
        candidateState(card({ selection_type: "referral" }), {
          ...ctx,
          penaltyUntil: null,
        }),
      ),
    ).toBe(t("graduate.programs.errors.penalizedNoDate"));
  });

  it("가입 확인 대기 중이면 선발형만 막는다", () => {
    const pending = { ...ctx, approvalStatus: "pending" };
    expect(
      candidateState(card({ selection_type: "selective" }), pending).block,
    ).toBe("approval_pending");
    expect(candidateState(card(), pending).sendable).toBe(true);
  });

  it("대기 한도까지 찼으면 대기 마감", () => {
    const s = candidateState(
      card(
        { waitlist_limit: 5 },
        { remaining: 0, waitlist_count: 5, waitlist_remaining: 0 },
      ),
      ctx,
    );
    expect(s.block).toBe("waitlist_closed");
    expect(msg(s)).toContain("대기 마감");
  });

  it("마감·운영 취소·일시 중지", () => {
    expect(
      candidateState(card({ apply_closes_at: iso(NOW - 1) }), ctx).block,
    ).toBe("closed");
    expect(candidateState(card({ status: "cancelled" }), ctx).block).toBe(
      "cancelled",
    );
    const paused = candidateState(card({ status: "paused" }), ctx);
    expect(paused).toMatchObject({
      selectable: true,
      sendable: false,
      block: "paused",
    });
  });
});

describe("처음 고른 목록과 카운트다운 대상", () => {
  const a = card(
    { id: "a", apply_opens_at: iso(NOW + 2 * DAY_MS), title: "A" },
    { program_id: "a" },
    { wished: true },
  );
  const b = card(
    { id: "b", apply_opens_at: iso(NOW + DAY_MS), title: "B" },
    { program_id: "b" },
    { wished: true },
  );
  const c = card({ id: "c" }, { program_id: "c" }, { wished: false });
  const d = card(
    { id: "d" },
    { program_id: "d" },
    { wished: true, ineligibleReasons: ["x"] },
  );

  it("담은 것 중 고를 수 있는 것 + 주소로 넘어온 프로그램", () => {
    expect([...initialSelection([a, b, c, d], ctx, null)].sort()).toEqual([
      "a",
      "b",
    ]);
    expect([...initialSelection([a, b, c, d], ctx, "c")].sort()).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("고른 것 중 가장 이른 오픈, 모두 열려 있으면 null", () => {
    expect(nextOpening([a, b, c], new Set(["a", "b"]), NOW)?.programId).toBe(
      "b",
    );
    expect(nextOpening([a, b, c], new Set(["a"]), NOW)?.programId).toBe("a");
    expect(nextOpening([a, b, c], new Set(["c"]), NOW)).toBeNull();
    expect(nextOpening([a, b, c], new Set(), NOW)?.programId).toBe("b");
  });
});

describe("신청 결과 문구 (설계서: 확정 / 대기 n번 / 접수 완료)", () => {
  it("상태별로 다르게", () => {
    const text = (status: string, n: number | null = null) => {
      const m = resultMessage(status, n);
      return t(m.key, m.values);
    };
    expect(text("confirmed")).toBe("확정됐어요.");
    expect(text("waitlisted", 3)).toContain("대기 3번");
    expect(text("submitted")).toContain("접수 완료");
    expect(text("selected")).toBe("이미 신청했어요: 선발됨");
  });
});
