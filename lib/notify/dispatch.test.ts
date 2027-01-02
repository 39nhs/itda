import { describe, expect, it, vi } from "vitest";
import type { JobDb } from "@/lib/jobs/db";
import {
  dispatchDueNotifications,
  type ClaimedNotification,
  type Logger,
} from "./dispatch";
import {
  createResendSender,
  type EmailSender,
  type SendResult,
} from "./resend";

function row(over: Partial<ClaimedNotification>): ClaimedNotification {
  return {
    id: "n1",
    user_id: "u1",
    type: "application_result",
    target_id: "a1",
    channel: "email",
    email: "grad@example.test",
    name: "테스트",
    role: "graduate",
    payload: { program_title: "가상 캠프", result: "confirmed" },
    retry_count: 0,
    decision: "send",
    reason: null,
    next_at: null,
    ...over,
  };
}

function fakeDb(rows: ClaimedNotification[]) {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  const db: JobDb = {
    async rpc<T>(fn: string, args?: Record<string, unknown>) {
      calls.push({ fn, args });
      if (fn === "claim_due_notifications") return rows as T;
      return null as T;
    },
    async insert() {},
  };
  const results = () =>
    calls
      .filter((c) => c.fn === "record_notification_result")
      .map((c) => c.args);
  return { db, calls, results };
}

const silent: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const APP = "https://itda.example.test";

function senderReturning(...results: SendResult[]) {
  const send = vi.fn<EmailSender["send"]>();
  for (const r of results) send.mockResolvedValueOnce(r);
  return { send };
}

describe("dispatchDueNotifications", () => {
  it("시간이 다 되면 새로 보내지 않고 대기 상태로 남긴다", async () => {
    const { db, results } = fakeDb(
      ["a", "b", "c", "d"].map((id) => row({ id })),
    );
    let now = 0;
    const send: EmailSender["send"] = async () => {
      now += 10;
      return { status: "sent", providerId: null };
    };
    const summary = await dispatchDueNotifications({
      db,
      sender: { send },
      appUrl: APP,
      logger: silent,
      deadline: 20,
      clock: () => now,
    });
    expect(summary).toMatchObject({ claimed: 4, sent: 2, remaining: 2 });
    expect(results().map((r) => r?.p_id)).toEqual(["a", "b"]);
  });

  it("발송 한도(429)에 걸리면 재시도 횟수를 쓰지 않고 멈춘다", async () => {
    const { db, results } = fakeDb(["a", "b", "c"].map((id) => row({ id })));
    const sender = senderReturning(
      { status: "sent", providerId: "re_1" },
      {
        status: "failed",
        reason: "http_429:rate_limit_exceeded",
        permanent: false,
      },
    );
    const summary = await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger: silent,
    });
    expect(sender.send).toHaveBeenCalledTimes(2);
    expect(summary).toMatchObject({ sent: 1, failed: 0, remaining: 2 });
    expect(results().map((r) => r?.p_id)).toEqual(["a"]);
  });

  it("send만 메일로 보내고, 미룸·건너뜀·앱 안 알림은 세기만 한다", async () => {
    const { db, results } = fakeDb([
      row({ id: "a" }),
      row({ id: "b", decision: "deferred", reason: "quiet_hours" }),
      row({ id: "c", decision: "skipped", reason: "contact_stopped" }),
      row({ id: "d", decision: "in_app" }),
    ]);
    const sender = senderReturning({ status: "sent", providerId: "re_1" });
    const summary = await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger: silent,
    });

    expect(summary).toMatchObject({
      claimed: 4,
      sent: 1,
      deferred: 1,
      skipped: 1,
      inApp: 1,
    });
    expect(sender.send).toHaveBeenCalledTimes(1);
    const msg = sender.send.mock.calls[0][0];
    expect(msg.to).toBe("grad@example.test");
    expect(msg.subject).toContain("가상 캠프");
    expect(msg.text).toContain(`${APP}/settings?type=application_result`);
    expect(msg.idempotencyKey).toBe("notification:a:0");
    expect(results()).toEqual([
      { p_id: "a", p_result: "sent", p_reason: null, p_provider_id: "re_1" },
    ]);
  });

  it("Resend 키가 없는 환경에서는 보내지 않고 skipped(no_api_key)로 기록한다", async () => {
    const { db, results } = fakeDb([
      row({ id: "a" }),
      row({ id: "b", type: "selection_result" }),
    ]);
    const fetchSpy = vi.fn();
    const sender = createResendSender({
      apiKey: null,
      from: "x@example.test",
      appEnv: "production",
      fetch: fetchSpy as unknown as typeof fetch,
    });
    const summary = await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger: silent,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ sent: 0, skipped: 2 });
    expect(results().map((r) => [r?.p_result, r?.p_reason])).toEqual([
      ["skipped", "no_api_key"],
      ["skipped", "no_api_key"],
    ]);
  });

  it("반송은 bounced, 일시 실패는 failed로 기록하고 다음 건을 계속 보낸다", async () => {
    const { db, results } = fakeDb([
      row({ id: "a" }),
      row({ id: "b" }),
      row({ id: "c" }),
    ]);
    const sender = senderReturning(
      {
        status: "failed",
        reason: "http_422:validation_error",
        permanent: true,
      },
      { status: "failed", reason: "http_500", permanent: false },
      { status: "sent", providerId: null },
    );
    const summary = await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger: silent,
    });
    expect(summary).toMatchObject({ bounced: 1, failed: 1, sent: 1 });
    expect(results().map((r) => r?.p_result)).toEqual([
      "bounced",
      "failed",
      "sent",
    ]);
  });

  it("템플릿이 없는 type은 기본 템플릿으로 보내고 경고 로그를 남긴다", async () => {
    const { db } = fakeDb([row({ id: "a", type: "application_confirmed_v2" })]);
    const sender = senderReturning({ status: "sent", providerId: null });
    const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const summary = await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger,
    });
    expect(summary.defaultTemplateTypes).toEqual(["application_confirmed_v2"]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("기본 템플릿"),
      expect.objectContaining({ type: "application_confirmed_v2" }),
    );
    expect(sender.send.mock.calls[0][0].text).toContain(`${APP}/notifications`);
  });

  it("결과 기록이 실패해도 나머지를 계속 처리하고 건수를 센다", async () => {
    const { db } = fakeDb([row({ id: "a" }), row({ id: "b" })]);
    const original = db.rpc.bind(db);
    let first = true;
    db.rpc = (async (fn: string, args?: Record<string, unknown>) => {
      if (fn === "record_notification_result" && first) {
        first = false;
        throw new Error("db down");
      }
      return original(fn, args);
    }) as JobDb["rpc"];
    const sender = senderReturning(
      { status: "sent", providerId: null },
      { status: "sent", providerId: null },
    );
    const summary = await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger: silent,
    });
    expect(summary).toMatchObject({ sent: 2, recordErrors: 1 });
  });
});
