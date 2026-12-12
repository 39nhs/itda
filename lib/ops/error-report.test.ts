import { describe, expect, it, vi } from "vitest";
import type { RpcClient } from "@/lib/security/rpc";
import {
  buildSentryEnvelope,
  errorFingerprint,
  isControlFlowError,
  normalizeError,
  parseSentryDsn,
  reportServerError,
  scrubText,
} from "./error-report";

describe("개인정보 지우기", () => {
  it("이메일·전화번호·uuid·긴 숫자를 자리표시자로", () => {
    expect(
      scrubText(
        "user a.b@example.test 010-1234-5678 id 0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d no 20231234",
      ),
    ).toBe("user <email> <phone> id <uuid> no <n>");
  });
  it("같은 종류의 오류는 같은 지문", async () => {
    const a = normalizeError(
      new Error("row 0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d not found"),
      {
        source: "render /staff/graduates/[id]",
        path: "/staff/graduates/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d?tab=x",
      },
    );
    const b = normalizeError(
      new Error("row 11111111-2222-4333-8444-555555555555 not found"),
      {
        source: "render /staff/graduates/[id]",
      },
    );
    expect(a.path).toBe("/staff/graduates/<uuid>");
    expect(await errorFingerprint(a)).toBe(await errorFingerprint(b));
    expect(await errorFingerprint(a)).toMatch(/^[0-9a-f]{32}$/);
    const c = normalizeError(new Error("other"), { source: "action" });
    expect(await errorFingerprint(c)).not.toBe(await errorFingerprint(a));
  });
  it("redirect·notFound 같은 흐름 제어는 오류가 아니다", () => {
    expect(
      isControlFlowError(
        Object.assign(new Error("NEXT_REDIRECT"), {
          digest: "NEXT_REDIRECT;replace;/login;307;",
        }),
      ),
    ).toBe(true);
    expect(isControlFlowError({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" })).toBe(
      true,
    );
    expect(isControlFlowError(new Error("boom"))).toBe(false);
  });
});

describe("Sentry 수신 주소와 envelope", () => {
  it("DSN을 읽는다", () => {
    expect(parseSentryDsn("https://abc123@o1.ingest.sentry.io/4507")).toEqual({
      endpoint: "https://o1.ingest.sentry.io/api/4507/envelope/",
      publicKey: "abc123",
      dsn: "https://abc123@o1.ingest.sentry.io/4507",
    });
    expect(
      parseSentryDsn("https://k@sentry.example.ac.kr/sub/7")?.endpoint,
    ).toBe("https://sentry.example.ac.kr/sub/api/7/envelope/");
    expect(parseSentryDsn("not a dsn")).toBeNull();
    expect(parseSentryDsn("https://o1.ingest.sentry.io/1")).toBeNull();
    expect(parseSentryDsn("")).toBeNull();
  });
  it("envelope는 세 줄(머리, 항목 머리, 이벤트)이고 지문이 들어간다", () => {
    const n = normalizeError(new Error("boom 01012345678"), {
      source: "action",
    });
    const body = buildSentryEnvelope(n, {
      eventId: "a".repeat(32),
      fingerprint: "f".repeat(32),
      dsn: "https://k@h/1",
      timestamp: new Date("2027-03-02T00:00:00Z"),
      environment: "production",
    });
    const [h, item, ev] = body
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(h).toMatchObject({ event_id: "a".repeat(32), dsn: "https://k@h/1" });
    expect(item).toMatchObject({ type: "event" });
    expect(ev).toMatchObject({
      level: "error",
      environment: "production",
      fingerprint: ["f".repeat(32)],
      exception: { values: [{ type: "Error", value: "boom <phone>" }] },
    });
  });
});

describe("보고 (reportServerError)", () => {
  const rpcOk = (data: unknown) => {
    const rpc = vi.fn(async () => ({ data, error: null }));
    return { client: { rpc } as unknown as RpcClient, rpc };
  };

  it("DSN이 없으면 DB에 기록하고 알림 예약 여부를 돌려준다", async () => {
    const { client, rpc } = rpcOk({ id: 1, count: 6, alerted: true });
    const r = await reportServerError(
      new Error("db down"),
      { source: "render /x", method: "GET" },
      {
        rpc: () => client,
      },
    );
    expect(r).toMatchObject({ via: "internal", alerted: true });
    expect(rpc).toHaveBeenCalledWith(
      "record_error_event",
      expect.objectContaining({ p_source: "render /x", p_message: "db down" }),
    );
  });

  it("DSN이 있으면 Sentry로 보내고 DB에는 쓰지 않는다. Sentry가 실패하면 DB로", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    const { client, rpc } = rpcOk({ alerted: false });
    const r = await reportServerError(
      new Error("x"),
      { source: "action" },
      {
        sentryDsn: "https://k@o1.ingest.sentry.io/1",
        fetch: f as unknown as typeof fetch,
        rpc: () => client,
      },
    );
    expect(r.via).toBe("sentry");
    expect(rpc).not.toHaveBeenCalled();
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://o1.ingest.sentry.io/api/1/envelope/");
    expect((init.headers as Record<string, string>)["x-sentry-auth"]).toContain(
      "sentry_key=k",
    );

    const failing = vi.fn(async () => new Response("", { status: 429 }));
    const r2 = await reportServerError(
      new Error("x"),
      { source: "action" },
      {
        sentryDsn: "https://k@o1.ingest.sentry.io/1",
        fetch: failing as unknown as typeof fetch,
        rpc: () => client,
      },
    );
    expect(r2.via).toBe("internal");
  });

  it("흐름 제어는 건너뛰고, 기록 실패는 던지지 않는다", async () => {
    expect(
      (
        await reportServerError(
          { digest: "NEXT_REDIRECT;x" },
          { source: "render" },
        )
      ).via,
    ).toBe("skipped");
    const log = vi.fn();
    const broken = {
      rpc: vi.fn(async () => {
        throw new Error("net");
      }),
    } as unknown as RpcClient;
    expect(
      (
        await reportServerError(
          new Error("x"),
          { source: "s" },
          { rpc: () => broken, log },
        )
      ).via,
    ).toBe("failed");
    expect(log).toHaveBeenCalled();
    expect(
      (
        await reportServerError(
          new Error("x"),
          { source: "s" },
          { rpc: () => null },
        )
      ).via,
    ).toBe("skipped");
  });
});
