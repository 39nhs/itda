import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const runJob = vi.fn();
const createJobDeps = vi.fn(() => ({ marker: "deps" }));
vi.mock("@/lib/jobs/run", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/jobs/run")>()),
  runJob: (...args: unknown[]) => runJob(...args),
}));
vi.mock("@/lib/jobs/deps", () => ({ createJobDeps: () => createJobDeps() }));

import { GET, POST } from "@/app/api/cron/[job]/route";
import { isAuthorized } from "@/lib/jobs/cron-handler";

const SECRET = "test-cron-secret";

function call(
  job: string,
  headers: Record<string, string> = {},
  method: "POST" | "GET" = "POST",
) {
  const req = new Request(`http://localhost/api/cron/${job}`, {
    method,
    headers,
  });
  const ctx = { params: Promise.resolve({ job }) };
  return (method === "POST" ? POST : GET)(req, ctx as never);
}

describe("예약 작업 경로 /api/cron/[job]", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", SECRET);
    runJob.mockReset();
    createJobDeps.mockClear();
    runJob.mockResolvedValue({
      job: "send_due_notifications",
      status: "ok",
      runId: "r1",
      processed: 3,
      error: null,
    });
  });

  it("비밀 값이 없거나 틀리면 401이고 작업을 실행하지 않는다", async () => {
    expect((await call("send_due_notifications")).status).toBe(401);
    expect(
      (await call("send_due_notifications", { authorization: "Bearer wrong" }))
        .status,
    ).toBe(401);
    expect(
      (await call("send_due_notifications", { "x-cron-secret": `${SECRET}x` }))
        .status,
    ).toBe(401);
    expect(runJob).not.toHaveBeenCalled();
    expect(createJobDeps).not.toHaveBeenCalled();
  });

  it("비밀 값이 틀리면 작업 이름이 없어도 404가 아니라 401이다 (이름을 알려 주지 않음)", async () => {
    expect(
      (await call("no_such_job", { authorization: "Bearer wrong" })).status,
    ).toBe(401);
  });

  it("서버에 CRON_SECRET이 설정되지 않았으면 모두 거절한다", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect(
      (await call("send_due_notifications", { authorization: "Bearer " }))
        .status,
    ).toBe(401);
    expect(isAuthorized(new Headers({ "x-cron-secret": "" }), undefined)).toBe(
      false,
    );
  });

  it("모르는 작업 이름은 404", async () => {
    const res = await call("drop_everything", {
      authorization: `Bearer ${SECRET}`,
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "unknown_job" });
    expect(runJob).not.toHaveBeenCalled();
  });

  it("맞는 비밀 값(Authorization 또는 x-cron-secret)이면 작업을 실행하고 결과를 돌려준다", async () => {
    const res = await call("send_due_notifications", {
      authorization: `Bearer ${SECRET}`,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", processed: 3 });
    expect(runJob).toHaveBeenCalledWith("send_due_notifications", {
      marker: "deps",
    });

    expect(
      (await call("recompute_risk", { "x-cron-secret": SECRET }, "GET")).status,
    ).toBe(200);
  });

  it("이미 실행 중이면 409, 실패하면 500", async () => {
    runJob.mockResolvedValueOnce({
      job: "weekly_digest",
      status: "skipped",
      skipped: "job_running",
      runId: null,
      processed: 0,
      error: null,
    });
    expect(
      (await call("weekly_digest", { authorization: `Bearer ${SECRET}` }))
        .status,
    ).toBe(409);
    runJob.mockResolvedValueOnce({
      job: "weekly_digest",
      status: "error",
      runId: "r",
      processed: 0,
      error: "boom",
    });
    expect(
      (await call("weekly_digest", { authorization: `Bearer ${SECRET}` }))
        .status,
    ).toBe(500);
    runJob.mockRejectedValueOnce(
      new Error("SUPABASE_SERVICE_ROLE_KEY가 없습니다"),
    );
    expect(
      (await call("weekly_digest", { authorization: `Bearer ${SECRET}` }))
        .status,
    ).toBe(500);
  });
});
