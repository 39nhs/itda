import { describe, expect, it, vi } from "vitest";
import type { Logger } from "@/lib/notify/dispatch";
import type { EmailSender } from "@/lib/notify/resend";
import { RpcError, type JobDb } from "./db";
import { JOB_NAMES } from "./registry";
import { runJob, type JobDeps } from "./run";

type Call = { fn: string; args?: Record<string, unknown> };

function fakeDb(
  handlers: Record<string, (args?: Record<string, unknown>) => unknown> = {},
) {
  const calls: Call[] = [];
  const db: JobDb = {
    async rpc<T>(fn: string, args?: Record<string, unknown>) {
      calls.push({ fn, args });
      const h = handlers[fn];
      if (h) return (await h(args)) as T;
      if (fn === "begin_job_run") return `run-${String(args?.p_job_name)}` as T;
      if (fn === "claim_due_notifications") return [] as T;
      return null as T;
    },
    async insert() {},
  };
  return {
    db,
    calls,
    called: (fn: string) => calls.filter((c) => c.fn === fn),
  };
}

const silent: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const sender: EmailSender = {
  send: vi.fn(async () => ({ status: "sent" as const, providerId: null })),
};

function deps(db: JobDb, extra: Partial<JobDeps> = {}): JobDeps {
  return {
    db,
    sender,
    appUrl: "https://itda.example.test",
    logger: silent,
    ...extra,
  };
}

describe("runJob", () => {
  it("계획서 예약 작업 11개와 상담 슬롯 밀기, 확장 작업 10개(재학생·외부 지원사업·초대 정리·스터디·기업 포털 2·멘토링·첨삭·외부 연동 2), 파기 뒤 정리를 안다", () => {
    expect(JOB_NAMES).toHaveLength(23);
  });

  it("DB 작업은 run_job RPC 하나로 돌리고 결과를 옮긴다", async () => {
    const { db, calls } = fakeDb({
      run_job: () => ({ run_id: "r1", processed: 4, error: null }),
    });
    const out = await runJob("recompute_risk", deps(db));
    expect(out).toMatchObject({ status: "ok", runId: "r1", processed: 4 });
    expect(calls).toEqual([
      {
        fn: "run_job",
        args: {
          p_job_name: "recompute_risk",
          p_force: false,
          p_triggered_by: null,
        },
      },
    ]);
  });

  it("DB 작업이 꺼져 있으면 skipped", async () => {
    const { db } = fakeDb({ run_job: () => ({ skipped: "job_disabled" }) });
    expect(await runJob("purge_expired_data", deps(db))).toMatchObject({
      status: "skipped",
      skipped: "job_disabled",
    });
  });

  it("서버 작업은 begin → 본문 → finish 순서로 job_runs를 남긴다", async () => {
    const { db, calls } = fakeDb();
    const out = await runJob("send_due_notifications", deps(db));
    expect(out).toMatchObject({
      status: "ok",
      runId: "run-send_due_notifications",
      processed: 0,
    });
    expect(calls.map((c) => c.fn)).toEqual([
      "begin_job_run",
      "claim_due_notifications",
      "finish_job_run",
    ]);
    expect(calls[2].args).toMatchObject({
      p_run_id: "run-send_due_notifications",
      p_error: null,
    });
  });

  it("이미 돌고 있으면(job_running) 본문을 실행하지 않고 skipped", async () => {
    const { db, called } = fakeDb({
      begin_job_run: () => {
        throw new RpcError("job_running", "P0001");
      },
    });
    const out = await runJob("weekly_digest", deps(db));
    expect(out).toMatchObject({ status: "skipped", skipped: "job_running" });
    expect(called("enqueue_weekly_digest")).toHaveLength(0);
    expect(called("finish_job_run")).toHaveLength(0);
  });

  it("본문이 실패하면 오류를 finish_job_run에 남긴다", async () => {
    const { db, called } = fakeDb({
      enqueue_monthly_report: () => {
        throw new RpcError("boom");
      },
    });
    const out = await runJob("monthly_report", deps(db));
    expect(out).toMatchObject({ status: "error", error: "boom" });
    expect(called("finish_job_run")[0].args).toMatchObject({
      p_error: "boom",
      p_processed: 0,
    });
  });

  it("주간 요약은 예약한 뒤 send_due_notifications 작업으로 바로 보낸다 (발송 잠금을 함께 씀)", async () => {
    const { db, calls } = fakeDb({ enqueue_weekly_digest: () => 3 });
    const out = await runJob("weekly_digest", deps(db));
    expect(out).toMatchObject({ status: "ok", processed: 3 });
    expect(
      calls.map(
        (c) =>
          `${c.fn}${c.args?.p_job_name ? `:${String(c.args.p_job_name)}` : ""}`,
      ),
    ).toEqual([
      "begin_job_run:weekly_digest",
      "enqueue_weekly_digest",
      "begin_job_run:send_due_notifications",
      "claim_due_notifications",
      "finish_job_run",
      "finish_job_run",
    ]);
  });

  it("월간 보고는 학과 리포트를 먼저 만들고(X5) 월간 보고 알림과 함께 보낸다", async () => {
    const { db, calls } = fakeDb({
      generate_dept_reports: () => ({
        month: "2027-01",
        reports: 4,
        notified: 6,
      }),
      enqueue_monthly_report: () => 2,
    });
    const out = await runJob("monthly_report", deps(db));
    expect(out).toMatchObject({ status: "ok", processed: 2 });
    expect(out.detail?.dept_reports).toMatchObject({ reports: 4 });
    const order = calls.map((c) => c.fn);
    expect(order.indexOf("generate_dept_reports")).toBeLessThan(
      order.indexOf("claim_due_notifications"),
    );
  });

  it("학과 리포트 함수가 아직 없으면 월간 보고만 보낸다", async () => {
    const { db } = fakeDb({
      generate_dept_reports: () => {
        throw new RpcError("missing", "PGRST202");
      },
      enqueue_monthly_report: () => 1,
    });
    const out = await runJob("monthly_report", deps(db));
    expect(out).toMatchObject({ status: "ok", processed: 1 });
  });

  it("관리자 다시 실행은 force와 실행한 관리자를 넘긴다", async () => {
    const { db, called } = fakeDb({ enqueue_checkin_reminders: () => 0 });
    await runJob("send_checkin_reminders", deps(db), {
      force: true,
      triggeredBy: "admin-1",
    });
    expect(called("begin_job_run")[0].args).toEqual({
      p_job_name: "send_checkin_reminders",
      p_force: true,
      p_triggered_by: "admin-1",
    });
  });

  it("refresh_recommendations: 점수 함수가 없으면 not_installed를 남기되 AI 문장 채우기는 돈다", async () => {
    const { db, called } = fakeDb({
      invoke_job_function: () => ({ installed: false, processed: 0 }),
    });
    const fillReasons = vi.fn(async () => ({ candidates: 0 }));
    const out = await runJob(
      "refresh_recommendations",
      deps(db, { fillReasons }),
    );
    expect(fillReasons).toHaveBeenCalledOnce();
    expect(out).toMatchObject({
      status: "error",
      error: "not_installed: public.refresh_recommendations()",
    });
    expect(called("finish_job_run")[0].args).toMatchObject({
      p_error: "not_installed: public.refresh_recommendations()",
    });
  });

  it("send_invites: 운영자 에픽의 invite_targets가 없으면 not_installed로 끝낸다", async () => {
    const { db } = fakeDb({
      invite_targets: () => {
        throw new RpcError(
          "Could not find the function public.invite_targets",
          "PGRST202",
        );
      },
    });
    expect(await runJob("send_invites", deps(db))).toMatchObject({
      status: "error",
      error: "not_installed: public.invite_targets()",
    });
  });

  it("send_invites: 대상에게 초대 메일을 보내고 보낸 학번만 record_invites_sent", async () => {
    const { db, called } = fakeDb({
      invite_targets: () => [
        { student_no: "T1", name: "가나", email: "t1@example.test", round: 1 },
        { student_no: "T2", name: "다라", email: null, round: 2 },
        { student_no: "T3", name: "마바", email: "t3@example.test", round: 2 },
      ],
    });
    const send = vi
      .fn<EmailSender["send"]>()
      .mockResolvedValueOnce({ status: "sent", providerId: null })
      .mockResolvedValueOnce({
        status: "failed",
        reason: "http_500",
        permanent: false,
      });
    const out = await runJob("send_invites", deps(db, { sender: { send } }));
    expect(out).toMatchObject({
      status: "ok",
      processed: 3,
      detail: { sent: 1, skipped: 1, failed: 1 },
    });
    expect(called("invite_targets")[0].args).toEqual({ p_student_nos: null });
    expect(called("record_invites_sent").map((c) => c.args)).toEqual([
      { p_student_nos: ["T1"] },
    ]);
    const msg = send.mock.calls[0][0];
    expect(msg.to).toBe("t1@example.test");
    expect(msg.text).toContain("https://itda.example.test/signup");
    expect(msg.idempotencyKey).toBe("invite:T1:1");
  });

  const inviteTargets = (n: number) => () =>
    Array.from({ length: n }, (_, i) => ({
      student_no: `T${i}`,
      name: "가나",
      email: `t${i}@example.test`,
      round: 1,
    }));

  it("send_invites: 도중에 멈춰도 그때까지 보낸 초대는 기록돼 있다", async () => {
    const { db, called } = fakeDb({ invite_targets: inviteTargets(100) });
    let n = 0;
    const send: EmailSender["send"] = async () => {
      n += 1;
      if (n === 50) throw new Error("서버가 멈춤");
      return { status: "sent", providerId: null };
    };
    await runJob("send_invites", deps(db, { sender: { send } }));
    const saved = called("record_invites_sent").flatMap(
      (c) => c.args?.p_student_nos as string[],
    );
    expect(saved).toHaveLength(40);
  });

  it("send_invites: 시간이 다 되면 남은 수를 적고 정상으로 끝낸다", async () => {
    const { db, called } = fakeDb({ invite_targets: inviteTargets(500) });
    let now = 0;
    const send: EmailSender["send"] = async () => {
      now += 1_000;
      return { status: "sent", providerId: null };
    };
    const out = await runJob(
      "send_invites",
      deps(db, { sender: { send }, clock: () => now }),
    );
    expect(out).toMatchObject({
      status: "ok",
      processed: 40,
      detail: { sent: 40, failed: 0, remaining: 460 },
    });
    expect(
      called("record_invites_sent").flatMap((c) => c.args?.p_student_nos),
    ).toHaveLength(40);
    expect(called("finish_job_run")).toHaveLength(1);
  });

  it("send_invites: 발송 한도(429)에 걸리면 실패로 세지 않고 멈춘다", async () => {
    const { db } = fakeDb({ invite_targets: inviteTargets(10) });
    const send = vi
      .fn<EmailSender["send"]>()
      .mockResolvedValueOnce({ status: "sent", providerId: null })
      .mockResolvedValue({
        status: "failed",
        reason: "http_429:daily_quota_exceeded",
        permanent: false,
      });
    const out = await runJob("send_invites", deps(db, { sender: { send } }));
    expect(send).toHaveBeenCalledTimes(2);
    expect(out.detail).toMatchObject({ sent: 1, failed: 0, remaining: 9 });
  });
});
