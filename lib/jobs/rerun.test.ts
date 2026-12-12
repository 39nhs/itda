import { describe, expect, it, vi } from "vitest";
import { rerunJobAsAdmin, type RerunDeps } from "./rerun";
import type { JobOutcome } from "./run";

const OK: JobOutcome = {
  job: "weekly_digest",
  status: "ok",
  runId: "r1",
  processed: 2,
  error: null,
};

function deps(over: Partial<RerunDeps> = {}): RerunDeps {
  return {
    currentUserId: async () => "admin-1",
    isAdmin: async () => true,
    audit: vi.fn(async () => {}),
    run: vi.fn(async () => OK),
    ...over,
  };
}

describe("관리자 다시 실행", () => {
  it("관리자면 감사 로그를 남기고 force로 같은 실행기를 부른다", async () => {
    const d = deps();
    expect(await rerunJobAsAdmin("weekly_digest", d)).toEqual({
      ok: true,
      outcome: OK,
    });
    expect(d.audit).toHaveBeenCalledWith("job_rerun", "weekly_digest");
    expect(d.run).toHaveBeenCalledWith("weekly_digest", {
      force: true,
      triggeredBy: "admin-1",
    });
  });

  it("관리자가 아니면 forbidden, 로그인하지 않았으면 not_authenticated, 실행하지 않는다", async () => {
    const counselor = deps({ isAdmin: async () => false });
    expect(await rerunJobAsAdmin("weekly_digest", counselor)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(counselor.run).not.toHaveBeenCalled();
    const anon = deps({ currentUserId: async () => null });
    expect(await rerunJobAsAdmin("weekly_digest", anon)).toEqual({
      ok: false,
      error: "not_authenticated",
    });
    expect(anon.run).not.toHaveBeenCalled();
  });

  it("모르는 작업 이름은 unknown_job", async () => {
    const d = deps();
    expect(await rerunJobAsAdmin("drop_tables", d)).toEqual({
      ok: false,
      error: "unknown_job",
    });
    expect(d.run).not.toHaveBeenCalled();
  });

  it("감사 로그를 남기지 못하면 실행하지 않는다", async () => {
    const d = deps({
      audit: async () => {
        throw new Error("forbidden");
      },
    });
    expect(await rerunJobAsAdmin("recompute_risk", d)).toMatchObject({
      ok: false,
      error: "failed",
    });
    expect(d.run).not.toHaveBeenCalled();
  });

  it("작업이 실패하면 결과를 함께 돌려준다", async () => {
    const failed: JobOutcome = { ...OK, status: "error", error: "boom" };
    const d = deps({ run: vi.fn(async () => failed) });
    expect(await rerunJobAsAdmin("weekly_digest", d)).toEqual({
      ok: false,
      error: "failed",
      outcome: failed,
    });
  });
});
