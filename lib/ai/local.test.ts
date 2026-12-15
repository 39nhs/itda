import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { callClaude, type AiCallRecord } from "./client";
import { checkDocumentWithAi } from "./documents";
import { EXAMPLE_MODEL } from "./example";
import { DEMO_ESSAY, DEMO_NOTE, MOCK_FIXTURES } from "./mock";
import {
  DEFAULT_LOCAL_BASE_URL,
  localConfigFromEnv,
  resolveProvider,
  resolveTimeoutMs,
} from "./provider";
import { summarizeNote } from "./summarize";
import { essayParagraphs } from "@/lib/documents";

/** 로컬 AI: 모델 선택, OpenAI 호환 서버 호출(진짜 HTTP로 띄운 가짜 서버), 목업 */

type Body = {
  model: string;
  messages: { role: string; content: string }[];
  response_format?: { type: string; json_schema: { schema: unknown } };
  reasoning_effort?: string;
};

const GOOD = JSON.stringify({
  summary: ["자기소개서 첨삭을 원함"],
  next_actions: ["첨삭 예약 잡기"],
  follow_up_days: 14,
});

let server: Server | null = null;

async function readBody(req: IncomingMessage): Promise<Body> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Body;
}

/** 답(글 또는 HTTP 상태)을 정해 둔 가짜 모델 서버를 띄우고 환경변수를 맞춘다 */
async function startServer(reply: {
  text?: string;
  status?: number;
  finish?: string;
  delayMs?: number;
}) {
  const seen: { url: string; auth: string | undefined; body: Body }[] = [];
  server = createServer(async (req, res) => {
    seen.push({
      url: req.url ?? "",
      auth: req.headers.authorization,
      body: await readBody(req),
    });
    if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));
    res.writeHead(reply.status ?? 200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: reply.finish ?? "stop",
            message: { role: "assistant", content: reply.text ?? "" },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 30 },
      }),
    );
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  vi.stubEnv("AI_PROVIDER", "local");
  vi.stubEnv("LOCAL_AI_BASE_URL", `http://127.0.0.1:${port}/v1/`);
  vi.stubEnv("LOCAL_AI_MODEL", "local-27b");
  return seen;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  if (server) {
    server.closeAllConnections();
    await new Promise((r) => server!.close(r));
    server = null;
  }
});

const REQUEST = {
  purpose: "note_summary" as const,
  userId: "u1",
  system: "s",
  user: "u",
  maxTokens: 100,
};

describe("모델 선택", () => {
  it("비우면 claude, 모르는 값은 off", () => {
    expect(resolveProvider({})).toBe("claude");
    expect(resolveProvider({ AI_PROVIDER: " LOCAL " })).toBe("local");
    expect(resolveProvider({ AI_PROVIDER: "gpt" })).toBe("off");
  });

  it("목업은 local·preview라고 적은 환경에서만 쓴다 (비어 있으면 끔)", () => {
    for (const APP_ENV of ["local", "preview"])
      expect(resolveProvider({ AI_PROVIDER: "mock", APP_ENV })).toBe("mock");
    for (const APP_ENV of [
      "production",
      "Production",
      "staging",
      "",
      undefined,
    ])
      expect(resolveProvider({ AI_PROVIDER: "mock", APP_ENV })).toBe("off");
  });

  it("용도별 모델이 있으면 그 용도에만 쓴다", () => {
    const env = {
      LOCAL_AI_MODEL: "base-27b",
      LOCAL_AI_MODEL_NOTE_SUMMARY: "tuned-14b",
    };
    expect(localConfigFromEnv("note_summary", env)?.model).toBe("tuned-14b");
    expect(localConfigFromEnv("faq_assistant", env)).toEqual({
      baseUrl: DEFAULT_LOCAL_BASE_URL,
      model: "base-27b",
      apiKey: null,
    });
    expect(localConfigFromEnv("faq_assistant", {})).toBeNull();
  });

  it("시간 제한은 1초~10분 사이 정수만 받는다", () => {
    expect(resolveTimeoutMs(20_000, {})).toBe(20_000);
    expect(resolveTimeoutMs(20_000, { AI_TIMEOUT_MS: "45000" })).toBe(45_000);
    for (const bad of ["0", "abc", "999999999", "1.5"])
      expect(resolveTimeoutMs(20_000, { AI_TIMEOUT_MS: bad })).toBe(20_000);
  });

  it("off이거나 로컬 모델 이름이 없으면 부르지 않는다", async () => {
    vi.stubEnv("AI_PROVIDER", "off");
    expect(await callClaude(REQUEST)).toEqual({ ok: false, reason: "ai_off" });
    vi.stubEnv("AI_PROVIDER", "local");
    vi.stubEnv("LOCAL_AI_MODEL", "");
    expect(await callClaude(REQUEST)).toEqual({ ok: false, reason: "ai_off" });
  });
});

describe("로컬 모델 서버", () => {
  it("API 키 없이 상담 요약이 나오고, 이름은 가명으로 보낸 뒤 되돌린다", async () => {
    const seen = await startServer({ text: GOOD });
    const calls: AiCallRecord[] = [];
    const res = await summarizeNote(
      {
        note: "김가상 님이 자기소개서 첨삭을 원함. 연락처 010-1234-5678",
        userId: "c1",
        graduateName: "김가상",
      },
      { onCall: (r) => void calls.push(r) },
    );
    expect(res).toMatchObject({ aiGenerated: true, model: "local-27b" });

    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("/v1/chat/completions");
    expect(seen[0].auth).toBeUndefined();
    const { body } = seen[0];
    expect(body.model).toBe("local-27b");
    expect(body.reasoning_effort).toBe("none");
    expect(body.response_format?.type).toBe("json_schema");
    expect(body.messages.map((m) => m.role)).toEqual(["system", "user"]);
    const sent = JSON.stringify(body.messages);
    expect(sent).not.toContain("김가상");
    expect(sent).not.toContain("010-1234-5678");
    expect(calls).toMatchObject([
      { model: "local-27b", tokensIn: 120, tokensOut: 30, ok: true },
    ]);
  });

  it("로컬이어도 개인정보가 남아 있으면 보내지 않는다", async () => {
    const seen = await startServer({ text: "ok" });
    expect(
      await callClaude({ ...REQUEST, user: "연락처 010-1234-5678" }),
    ).toEqual({ ok: false, reason: "pii_detected" });
    expect(seen).toHaveLength(0);
  });

  it("생각 과정이 섞여 오면 떼어 낸다", async () => {
    await startServer({ text: `<think>\n음…\n</think>\n\n${GOOD}` });
    expect(await callClaude(REQUEST)).toMatchObject({ ok: true, text: GOOD });
  });

  it("잘못된 형식이면 요약 없이 대체 결과로 간다", async () => {
    await startServer({ text: "요약해 드릴게요!" });
    expect(await summarizeNote({ note: "메모", userId: "c1" })).toEqual({
      summary: null,
      aiGenerated: false,
      fallbackReason: "invalid_response",
    });
  });

  it("잘린 답, 빈 답, 서버 오류를 구분한다", async () => {
    await startServer({ text: GOOD, finish: "length" });
    expect(await callClaude(REQUEST)).toMatchObject({ reason: "truncated" });
    server!.close();
    await startServer({ text: "" });
    expect(await callClaude(REQUEST)).toMatchObject({
      reason: "empty_response",
    });
    server!.close();
    await startServer({ status: 500 });
    expect(await callClaude(REQUEST)).toMatchObject({ reason: "api_error" });
  });

  it("서버가 꺼져 있으면 api_error", async () => {
    vi.stubEnv("AI_PROVIDER", "local");
    vi.stubEnv("LOCAL_AI_BASE_URL", "http://127.0.0.1:1/v1");
    vi.stubEnv("LOCAL_AI_MODEL", "m");
    const onCall = vi.fn();
    expect(await callClaude(REQUEST, { onCall })).toEqual({
      ok: false,
      reason: "api_error",
    });
    // 모델에 닿지 못했으니 하루 한도에 세지 않는다
    expect(onCall).not.toHaveBeenCalled();
  });

  it("시간 제한을 넘기면 timeout", async () => {
    await startServer({ text: GOOD, delayMs: 2_000 });
    const onCall = vi.fn();
    expect(await callClaude(REQUEST, { timeoutMs: 50, onCall })).toEqual({
      ok: false,
      reason: "timeout",
    });
    expect(onCall).toHaveBeenCalledTimes(1);
  });
});

describe("목업", () => {
  it("저장해 둔 데모 메모면 예시를 돌려주고, 호출 기록은 남기지 않는다", async () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    vi.stubEnv("APP_ENV", "local");
    const onCall = vi.fn();
    const res = await summarizeNote(
      { note: DEMO_NOTE, userId: "c1", graduateName: "김하늘" },
      { onCall },
    );
    expect(res).toMatchObject({ aiGenerated: true, model: EXAMPLE_MODEL });
    expect(res.summary?.summary).toHaveLength(3);
    expect(onCall).not.toHaveBeenCalled();
  });

  it("다른 메모면 AI가 없을 때와 같다", async () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    vi.stubEnv("APP_ENV", "local");
    expect(
      await summarizeNote({ note: `${DEMO_NOTE} 추가`, userId: "c1" }),
    ).toEqual({
      summary: null,
      aiGenerated: false,
      fallbackReason: "no_example",
    });
  });

  it("데모 자기소개서는 희망 직무가 달라도 예시가 나온다", async () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    vi.stubEnv("APP_ENV", "local");
    for (const jobTag of [null, "marketing"]) {
      const res = await checkDocumentWithAi({
        kind: "essay",
        jobTag,
        question: DEMO_ESSAY.question,
        paragraphs: essayParagraphs(DEMO_ESSAY.answer),
        userId: "g1",
      });
      expect(res).toMatchObject({ ok: true, model: EXAMPLE_MODEL });
      // 예시 3개가 모두 길이·금지 표현 검사를 통과한다
      if (res.ok) expect(res.items).toHaveLength(3);
    }
  });

  it("데모 안내 문서의 글과 저장해 둔 입력이 같다", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("docs/demo.md", "utf8").replace(/\r/g, "")).toContain(
      DEMO_NOTE,
    );
    expect(
      readFileSync("docs/local-ai.md", "utf8").replace(/\r/g, ""),
    ).toContain(DEMO_ESSAY.answer);
    expect(MOCK_FIXTURES.length).toBeGreaterThan(0);
  });
});
