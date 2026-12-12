import { describe, expect, it, vi } from "vitest";
import {
  createResendSender,
  RESEND_ENDPOINT,
  senderConfigFromEnv,
  type EmailMessage,
} from "./resend";

const MSG: EmailMessage = {
  to: "grad@example.test",
  subject: "제목",
  text: "본문",
  html: "<p>본문</p>",
  idempotencyKey: "notification:1:0",
};

function fakeFetch(status = 200, body: unknown = { id: "re_123" }) {
  // 인자 타입을 fetch와 맞춰 mock.calls[i][1]로 보낸 요청을 읽는다.
  return vi.fn<
    (url: string | URL | Request, init?: RequestInit) => Promise<Response>
  >(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
}

const sentBody = (f: ReturnType<typeof fakeFetch>) =>
  JSON.parse(String(f.mock.calls[0][1]?.body)) as {
    to: string[];
    subject: string;
    from: string;
  };

describe("Resend 발송기", () => {
  it("RESEND_API_KEY가 없으면 보내지 않고 skipped(no_api_key)", async () => {
    const f = fakeFetch();
    const sender = createResendSender({ ...senderConfigFromEnv({}), fetch: f });
    expect(await sender.send(MSG)).toEqual({
      status: "skipped",
      reason: "no_api_key",
    });
    expect(f).not.toHaveBeenCalled();
  });

  it("production이면 받는 사람에게 보내고 Idempotency-Key를 붙인다", async () => {
    const f = fakeFetch();
    const sender = createResendSender({
      apiKey: "re_key",
      from: "잇다 <noreply@example.test>",
      appEnv: "production",
      testRecipient: "team@example.test",
      fetch: f,
    });
    expect(await sender.send(MSG)).toEqual({
      status: "sent",
      providerId: "re_123",
    });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(RESEND_ENDPOINT);
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer re_key");
    expect(headers["Idempotency-Key"]).toBe("notification:1:0");
    expect(sentBody(f)).toMatchObject({
      to: ["grad@example.test"],
      subject: "제목",
    });
  });

  it("staging(production이 아님)에서는 팀 주소(NOTIFY_TEST_RECIPIENT)로만 보낸다", async () => {
    const f = fakeFetch();
    const sender = createResendSender({
      ...senderConfigFromEnv({
        RESEND_API_KEY: "re_key",
        APP_ENV: "preview",
        NOTIFY_TEST_RECIPIENT: "team@example.test",
      }),
      fetch: f,
    });
    await sender.send(MSG);
    const body = sentBody(f);
    expect(body.to).toEqual(["team@example.test"]);
    expect(body.subject).toBe("[테스트·preview] 제목");
    expect(JSON.stringify(body)).not.toContain("grad@example.test");
  });

  it("staging에 팀 주소가 없으면 보내지 않는다", async () => {
    const f = fakeFetch();
    const sender = createResendSender({
      ...senderConfigFromEnv({ RESEND_API_KEY: "re_key", APP_ENV: "local" }),
      fetch: f,
    });
    expect(await sender.send(MSG)).toEqual({
      status: "skipped",
      reason: "no_test_recipient",
    });
    expect(f).not.toHaveBeenCalled();
  });

  const prod = (f: ReturnType<typeof fakeFetch> | typeof fetch) =>
    createResendSender({
      apiKey: "k",
      from: "a@example.test",
      appEnv: "production",
      fetch: f,
    });

  it("받는 주소 오류(422 validation_error, to)는 반송(permanent)으로 본다", async () => {
    const f = fakeFetch(422, {
      name: "validation_error",
      message: "Invalid `to` field.",
    });
    expect(await prod(f).send(MSG)).toEqual({
      status: "failed",
      reason: "http_422:validation_error",
      permanent: true,
    });
  });

  it("서버 오류·한도 초과·네트워크 오류는 일시 실패(재시도)로 본다", async () => {
    expect(
      await prod(fakeFetch(500, { name: "internal_server_error" })).send(MSG),
    ).toMatchObject({
      status: "failed",
      permanent: false,
    });
    expect(
      await prod(fakeFetch(429, { name: "rate_limit_exceeded" })).send(MSG),
    ).toMatchObject({
      status: "failed",
      reason: "http_429:rate_limit_exceeded",
      permanent: false,
    });
    const broken = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await prod(broken).send(MSG)).toEqual({
      status: "failed",
      reason: "network_error",
      permanent: false,
    });
  });
});
