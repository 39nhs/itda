import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import Anthropic from "@anthropic-ai/sdk";
import {
  callClaude,
  DEFAULT_MODEL,
  resolveModel,
  type AiCallRecord,
  type CreateMessage,
} from "./client";
import { writeRecommendationReason } from "./reason";
import { summarizeNote } from "./summarize";
import { fakeCreateMessage } from "./testing";

const REASON_INPUT = {
  jobs: ["개발"],
  stage: "면접 준비",
  programTitle: "가상 개발 캠프",
  programType: "취업캠프",
  matchedFactors: ["희망 직무 일치"],
  fallbackText: "희망 직무에 맞는 취업캠프예요.",
  userId: "grad-1",
};

const REQUEST = {
  purpose: "note_summary" as const,
  userId: "u1",
  system: "s",
  user: "u",
  maxTokens: 100,
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("resolveModel", () => {
  it("ANTHROPIC_MODEL이 있으면 그것을, 없으면 기본 모델을 쓴다", () => {
    expect(resolveModel({})).toBe(DEFAULT_MODEL);
    expect(resolveModel({ ANTHROPIC_MODEL: "  " })).toBe(DEFAULT_MODEL);
    expect(resolveModel({ ANTHROPIC_MODEL: "claude-haiku-5-5" })).toBe(
      "claude-haiku-5-5",
    );
    expect(DEFAULT_MODEL).toBe("claude-sonnet-5-5");
  });
});

describe("callClaude", () => {
  it("보낼 본문에 개인정보가 남아 있으면 보내지 않는다", async () => {
    const fake = fakeCreateMessage("ok");
    const res = await callClaude(
      { ...REQUEST, user: "연락처 010-1234-5678" },
      { apiKey: "k", createMessage: fake.createMessage },
    );
    expect(res).toEqual({ ok: false, reason: "pii_detected" });
    expect(fake.sent).toHaveLength(0);
  });

  it("거절(refusal)과 잘린 응답은 실패로 돌려준다", async () => {
    for (const [stop_reason, reason] of [
      ["refusal", "refusal"],
      ["max_tokens", "truncated"],
    ] as const) {
      const fake = fakeCreateMessage(() => ({ stop_reason }));
      expect(
        await callClaude(REQUEST, {
          apiKey: "k",
          createMessage: fake.createMessage,
        }),
      ).toEqual({
        ok: false,
        reason,
      });
    }
  });

  it("text 블록만 모으고 thinking 블록은 버린다", async () => {
    const fake = fakeCreateMessage(() => ({
      content: [
        { type: "thinking", thinking: "", signature: "x" },
        { type: "text", text: "답", citations: null },
      ] as unknown as Anthropic.Beta.BetaMessage["content"],
    }));
    expect(
      await callClaude(REQUEST, {
        apiKey: "k",
        createMessage: fake.createMessage,
      }),
    ).toMatchObject({
      ok: true,
      text: "답",
    });
  });

  it("시간 제한을 넘기면 끊고 timeout으로 돌려준다", async () => {
    vi.useFakeTimers();
    let aborted = false;
    const hang: CreateMessage = (_params, { signal }) =>
      new Promise(() => {
        signal.addEventListener("abort", () => (aborted = true));
      });
    const records: AiCallRecord[] = [];
    const pending = callClaude(REQUEST, {
      apiKey: "k",
      createMessage: hang,
      timeoutMs: 5_000,
      onCall: (r) => void records.push(r),
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toEqual({ ok: false, reason: "timeout" });
    expect(aborted).toBe(true);
    expect(records).toMatchObject([{ ok: false, tokensIn: 0, tokensOut: 0 }]);
  });

  it("기록 콜백이 실패해도 결과는 그대로다", async () => {
    const fake = fakeCreateMessage("답");
    const res = await callClaude(REQUEST, {
      apiKey: "k",
      createMessage: fake.createMessage,
      onCall: () => {
        throw new Error("db down");
      },
    });
    expect(res).toMatchObject({ ok: true, text: "답" });
  });
});

// 계획서 "AI 장애 테스트": API 키를 끊고 요약·추천 실행 → 템플릿 문장으로 대체, 오류 없음.
describe("AI 장애", () => {
  it("API 키가 없으면 호출하지 않고 대체 결과를 돌려준다", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const fake = fakeCreateMessage("쓰이면 안 됨");

    const summary = await summarizeNote(
      { note: "메모", userId: "c1" },
      { createMessage: fake.createMessage },
    );
    const reason = await writeRecommendationReason(REASON_INPUT, {
      createMessage: fake.createMessage,
    });

    expect(summary).toEqual({
      summary: null,
      aiGenerated: false,
      fallbackReason: "no_api_key",
    });
    expect(reason).toEqual({
      text: REASON_INPUT.fallbackText,
      aiGenerated: false,
      fallbackReason: "no_api_key",
    });
    expect(fake.sent).toHaveLength(0);
  });

  it("SDK 기본 호출이 실제로 실패해도(잘못된 키, 연결 불가) 예외 없이 대체 결과를 돌려준다", async () => {
    // 네트워크 없이 실패하도록 닿을 수 없는 주소로 보낸다.
    vi.stubEnv("ANTHROPIC_BASE_URL", "http://127.0.0.1:9");
    const summary = await summarizeNote(
      { note: "메모", userId: "c1" },
      { apiKey: "invalid", timeoutMs: 5_000 },
    );
    expect(summary).toMatchObject({ summary: null, aiGenerated: false });
    expect(["api_error", "timeout"]).toContain(
      summary.aiGenerated ? "" : summary.fallbackReason,
    );
  });

  it.each([
    [
      "인증 오류",
      () =>
        new Anthropic.AuthenticationError(
          401,
          undefined,
          "invalid x-api-key",
          new Headers(),
        ),
    ],
    [
      "요청 한도",
      () =>
        new Anthropic.RateLimitError(
          429,
          undefined,
          "rate limited",
          new Headers(),
        ),
    ],
    [
      "연결 오류",
      () => new Anthropic.APIConnectionError({ message: "offline" }),
    ],
    ["알 수 없는 오류", () => new Error("boom")],
  ])("%s가 나도 예외 없이 대체 결과를 돌려준다", async (_label, makeError) => {
    const failing: CreateMessage = async () => {
      throw makeError();
    };
    const summary = await summarizeNote(
      { note: "메모", userId: "c1" },
      { apiKey: "k", createMessage: failing },
    );
    const reason = await writeRecommendationReason(REASON_INPUT, {
      apiKey: "k",
      createMessage: failing,
    });
    expect(summary).toEqual({
      summary: null,
      aiGenerated: false,
      fallbackReason: "api_error",
    });
    expect(reason).toEqual({
      text: REASON_INPUT.fallbackText,
      aiGenerated: false,
      fallbackReason: "api_error",
    });
  });
});
