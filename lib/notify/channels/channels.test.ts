import { describe, expect, it, vi } from "vitest";
import type { JobDb } from "@/lib/jobs/db";
import {
  dispatchDueNotifications,
  type ClaimedNotification,
} from "../dispatch";
import type { EmailSender, SendResult } from "../resend";
import {
  ALIMTALK_TEMPLATES,
  alimtalkAdapterFromEnv,
  buildAlimtalkContent,
  createChannelRouter,
  createFakeAlimtalkAdapter,
  createProviderAlimtalkAdapter,
  normalizePhone,
  selectChannel,
  templateCodeFor,
  type ChannelSelectInput,
} from ".";

/** 모두 가상 데이터 (휴대전화 010-0000-000x, 주소 example.test) */

const APP = "https://itda.example.test";
const silent = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function row(over: Partial<ClaimedNotification> = {}): ClaimedNotification {
  return {
    id: "n1",
    user_id: "u1",
    type: "waitlist_promoted",
    target_id: "a1",
    channel: "email",
    email: "grad@example.test",
    name: "테스트",
    role: "graduate",
    payload: {
      program_title: "가상 캠프",
      confirm_due_at: "2027-01-10T03:00:00Z",
    },
    retry_count: 0,
    decision: "send",
    reason: null,
    next_at: null,
    ...over,
  };
}

function fakeDb(
  rows: ClaimedNotification[],
  ctx: unknown = {
    enabled: true,
    recipients: [
      { user_id: "u1", notify_channel: "alimtalk", phone: "010-0000-0001" },
    ],
  },
) {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  const db: JobDb = {
    async rpc<T>(fn: string, args?: Record<string, unknown>) {
      calls.push({ fn, args });
      if (fn === "claim_due_notifications") return rows as T;
      if (fn === "alimtalk_dispatch_context") {
        if (ctx instanceof Error) throw ctx;
        return ctx as T;
      }
      return null as T;
    },
    async insert() {},
  };
  return { db, calls };
}

function mailer(...results: SendResult[]) {
  const send = vi.fn<EmailSender["send"]>();
  for (const r of results) send.mockResolvedValueOnce(r);
  send.mockResolvedValue({ status: "sent", providerId: "re_x" });
  return { send };
}

const base: ChannelSelectInput = {
  role: "graduate",
  switchOn: true,
  adapterReady: true,
  preference: "alimtalk",
  phone: "010-0000-0001",
  templateCode: "TPL_1",
};

describe("selectChannel (어댑터 선택)", () => {
  it("조건이 모두 맞으면 알림톡", () => {
    expect(selectChannel(base)).toEqual({
      channel: "alimtalk",
      templateCode: "TPL_1",
      phone: "01000000001",
    });
  });

  it.each([
    [{ role: "counselor" }, "not_graduate"],
    [{ switchOn: false }, "switch_off"],
    [{ adapterReady: false }, "adapter_unavailable"],
    [{ preference: "email" }, "prefers_email"],
    [{ preference: null }, "prefers_email"],
    [{ phone: null }, "no_phone"],
    [{ phone: "02-000-0000" }, "no_phone"],
    [{ templateCode: null }, "no_template"],
  ] as const)("%o → 메일 (%s)", (over, reason) => {
    expect(selectChannel({ ...base, ...over })).toEqual({
      channel: "email",
      reason,
    });
  });
});

describe("휴대전화·템플릿 코드", () => {
  it("normalizePhone: 숫자만, 국가번호 82는 0으로", () => {
    expect(normalizePhone("010-0000-0001")).toBe("01000000001");
    expect(normalizePhone("+82 10 0000 0001")).toBe("01000000001");
    expect(normalizePhone("011-000-0001")).toBe("0110000001");
    expect(normalizePhone("1234")).toBeNull();
    expect(normalizePhone("")).toBeNull();
  });

  it("심사 전(코드 없음)이면 실제 업체로는 보내지 않고, 가짜 어댑터만 fake 코드를 쓴다", () => {
    expect(ALIMTALK_TEMPLATES.waitlist_promoted.templateCode).toBeNull();
    expect(templateCodeFor("waitlist_promoted", "someprovider")).toBeNull();
    expect(templateCodeFor("waitlist_promoted", "fake")).toBe(
      "fake:waitlist_promoted",
    );
    // 표에 없는 종류는 언제나 메일
    expect(templateCodeFor("weekly_digest", "fake")).toBeNull();
  });

  it("buildAlimtalkContent: 이름·프로그램·한국 시간을 채우고 링크를 만든다", () => {
    const c = buildAlimtalkContent(
      "waitlist_promoted",
      row().payload,
      "테스트",
      `${APP}/`,
    );
    expect(c?.variables.name).toBe("테스트");
    expect(c?.variables.program_title).toBe("가상 캠프");
    expect(c?.variables.confirm_due_at).toContain("KST");
    expect(c?.text).toContain("가상 캠프");
    expect(c?.text).not.toMatch(/\{\w+\}/);
    expect(c?.linkUrl).toBe(`${APP}/applications`);
    expect(buildAlimtalkContent("weekly_digest", {}, null, APP)).toBeNull();
  });
});

describe("환경 설정 → 어댑터", () => {
  it("설정이 없으면 알림톡을 쓰지 않는다", () => {
    expect(alimtalkAdapterFromEnv({})).toBeNull();
  });

  it("업체 어댑터는 API 키와 발신 프로필 키가 둘 다 있어야 한다", () => {
    expect(
      alimtalkAdapterFromEnv({
        ALIMTALK_PROVIDER: "vendor",
        APP_ENV: "production",
      }),
    ).toBeNull();
    expect(
      alimtalkAdapterFromEnv({
        ALIMTALK_PROVIDER: "vendor",
        ALIMTALK_API_KEY: "k",
        ALIMTALK_SENDER_KEY: "s",
        APP_ENV: "production",
      })?.provider,
    ).toBe("vendor");
  });

  it("가짜 어댑터는 production에서 쓰지 않는다", () => {
    expect(
      alimtalkAdapterFromEnv({
        ALIMTALK_PROVIDER: "fake",
        APP_ENV: "production",
      }),
    ).toBeNull();
  });

  it("production이 아니면 팀 번호로만 보내고, 팀 번호가 없으면 건너뛴다", async () => {
    const msg = {
      to: "01000000001",
      templateCode: "fake:x",
      variables: {},
      text: "가상",
      linkUrl: null,
      idempotencyKey: "k",
    };
    const noTest = alimtalkAdapterFromEnv({ ALIMTALK_PROVIDER: "fake" });
    expect(await noTest?.send(msg)).toEqual({
      status: "skipped",
      reason: "no_test_recipient",
    });
    const withTest = alimtalkAdapterFromEnv({
      ALIMTALK_PROVIDER: "fake",
      ALIMTALK_TEST_RECIPIENT: "010-0000-0009",
    });
    expect((await withTest?.send(msg))?.status).toBe("sent");
  });

  it("실제 업체 어댑터 자리는 명세 확인 전까지 보내지 않고 실패를 돌려준다", async () => {
    const a = createProviderAlimtalkAdapter({
      provider: "vendor",
      apiKey: "k",
      senderKey: "s",
      appEnv: "production",
      testRecipient: null,
    });
    expect(
      await a.send({
        to: "01000000001",
        templateCode: "T",
        variables: {},
        text: "",
        linkUrl: null,
        idempotencyKey: "k",
      }),
    ).toEqual({
      status: "failed",
      reason: "not_implemented",
      permanent: false,
    });
  });
});

describe("채널 라우터 + 발송기", () => {
  it("알림톡 설정이 없으면 DB를 더 부르지 않고 모두 메일로 보낸다", async () => {
    const { db, calls } = fakeDb([row()]);
    const sender = mailer();
    const summary = await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger: silent,
      channels: createChannelRouter({ db, appUrl: APP, alimtalk: null }),
    });
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.fn)).toEqual([
      "claim_due_notifications",
      "notification_template_overrides",
      "record_notification_result",
    ]);
    expect(summary.channels).toEqual({ alimtalk: 0, fallback: 0, email: 1 });
  });

  it("알림톡을 고른 졸업생에게는 알림톡으로 보내고 실제 채널을 남긴다", async () => {
    const { db, calls } = fakeDb([row()]);
    const sender = mailer();
    const alimtalk = createFakeAlimtalkAdapter();
    const summary = await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger: silent,
      channels: createChannelRouter({ db, appUrl: APP, alimtalk }),
    });
    expect(sender.send).not.toHaveBeenCalled();
    expect(alimtalk.sent).toHaveLength(1);
    expect(alimtalk.sent[0]).toMatchObject({
      to: "01000000001",
      templateCode: "fake:waitlist_promoted",
      idempotencyKey: "alimtalk:n1:0",
    });
    expect(
      calls.find((c) => c.fn === "alimtalk_dispatch_context")?.args,
    ).toEqual({ p_user_ids: ["u1"] });
    expect(
      calls.find((c) => c.fn === "record_notification_result")?.args,
    ).toMatchObject({ p_id: "n1", p_result: "sent" });
    expect(calls.find((c) => c.fn === "record_delivery_channel")?.args).toEqual(
      { p_id: "n1", p_channel: "alimtalk", p_note: null },
    );
    expect(summary.sent).toBe(1);
    expect(summary.channels).toEqual({ alimtalk: 1, fallback: 0, email: 0 });
  });

  it("알림톡이 실패하면 같은 알림을 메일로 대체한다", async () => {
    const { db, calls } = fakeDb([row()]);
    const sender = mailer({ status: "sent", providerId: "re_1" });
    const alimtalk = createFakeAlimtalkAdapter([
      { status: "failed", reason: "timeout", permanent: false },
    ]);
    const summary = await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger: silent,
      channels: createChannelRouter({
        db,
        appUrl: APP,
        alimtalk,
        logger: silent,
      }),
    });
    expect(alimtalk.sent).toHaveLength(1);
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(sender.send.mock.calls[0][0].idempotencyKey).toBe(
      "notification:n1:0",
    );
    expect(
      calls.find((c) => c.fn === "record_notification_result")?.args,
    ).toMatchObject({ p_result: "sent", p_provider_id: "re_1" });
    expect(calls.find((c) => c.fn === "record_delivery_channel")?.args).toEqual(
      {
        p_id: "n1",
        p_channel: "email",
        p_note: "alimtalk_failed:timeout",
      },
    );
    expect(summary.channels).toEqual({ alimtalk: 0, fallback: 1, email: 1 });
  });

  it("어댑터가 예외를 던져도 메일로 대체한다", async () => {
    const { db } = fakeDb([row()]);
    const sender = mailer();
    const router = createChannelRouter({
      db,
      appUrl: APP,
      logger: silent,
      alimtalk: {
        provider: "fake",
        send: async () => {
          throw new Error("boom");
        },
      },
    });
    await router.prepare([row()]);
    const r = await router.deliver(
      row(),
      { to: "grad@example.test", subject: "s", text: "t", html: "h" },
      sender,
    );
    expect(r.status).toBe("sent");
    expect(router.summary().fallback).toBe(1);
  });

  it("스위치가 꺼져 있거나 설정을 읽지 못하면 메일로 보낸다", async () => {
    for (const ctx of [
      { enabled: false, recipients: [] },
      new Error("rpc down"),
    ]) {
      const { db } = fakeDb([row()], ctx);
      const sender = mailer();
      const alimtalk = createFakeAlimtalkAdapter();
      await dispatchDueNotifications({
        db,
        sender,
        appUrl: APP,
        logger: silent,
        channels: createChannelRouter({
          db,
          appUrl: APP,
          alimtalk,
          logger: silent,
        }),
      });
      expect(alimtalk.sent).toHaveLength(0);
      expect(sender.send).toHaveBeenCalledTimes(1);
    }
  });

  it("상담사 알림·매핑 표에 없는 종류·메일을 고른 졸업생은 메일로 보낸다", async () => {
    const { db } = fakeDb(
      [
        row({ id: "staff", user_id: "c1", role: "counselor" }),
        row({ id: "digest", type: "recommendation_digest" }),
        row({ id: "other", user_id: "u2" }),
      ],
      {
        enabled: true,
        recipients: [
          { user_id: "u1", notify_channel: "alimtalk", phone: "010-0000-0001" },
        ],
      },
    );
    const sender = mailer();
    const alimtalk = createFakeAlimtalkAdapter();
    await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger: silent,
      channels: createChannelRouter({ db, appUrl: APP, alimtalk }),
    });
    expect(alimtalk.sent).toHaveLength(0);
    expect(sender.send).toHaveBeenCalledTimes(3);
  });

  it("미룸·건너뜀 알림은 채널을 고르지 않는다 (야간·한도는 DB 판정 그대로)", async () => {
    const { db, calls } = fakeDb([
      row({ decision: "deferred", reason: "quiet_hours" }),
      row({ id: "n2", decision: "skipped", reason: "daily_limit" }),
    ]);
    const alimtalk = createFakeAlimtalkAdapter();
    const sender = mailer();
    await dispatchDueNotifications({
      db,
      sender,
      appUrl: APP,
      logger: silent,
      channels: createChannelRouter({ db, appUrl: APP, alimtalk }),
    });
    expect(alimtalk.sent).toHaveLength(0);
    expect(sender.send).not.toHaveBeenCalled();
    expect(calls.map((c) => c.fn)).not.toContain("alimtalk_dispatch_context");
  });
});
