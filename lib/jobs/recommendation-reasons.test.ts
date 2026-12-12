import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { recommendationReasonCacheKey } from "@/lib/ai";
import { fakeCreateMessage } from "@/lib/ai/testing";
import type { JobDb } from "./db";
import {
  fillRecommendationReasons,
  reasonKeyPrefix,
  scoredItemFromCandidate,
  type ReasonCandidate,
} from "./recommendation-reasons";

const G = "11111111-1111-4111-8111-111111111111";
const P = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

function candidate(over: Partial<ReasonCandidate> = {}): ReasonCandidate {
  return {
    recommendation_id: "rec-1",
    graduate_id: G,
    item_id: P,
    cache_key: `${reasonKeyPrefix()}${G}:${P}:${C}`,
    current_reason: "템플릿 문장이에요.",
    desired_jobs: ["마케팅"],
    stage: "documents",
    needs: ["job_training"],
    desired_region: "any",
    desired_employment_type: null,
    program_title: "가상 마케팅 교육",
    program_type: "training",
    job_tags: ["마케팅", "기획"],
    program_region: "capital",
    program_employment_type: null,
    ai_calls_today: 0,
    ai_daily_limit: 30,
    ...over,
  };
}

function fakeDb(rows: ReasonCandidate[]) {
  const rpcs: { fn: string; args?: Record<string, unknown> }[] = [];
  const inserts: { table: string; row: Record<string, unknown> }[] = [];
  const db: JobDb = {
    async rpc<T>(fn: string, args?: Record<string, unknown>) {
      rpcs.push({ fn, args });
      return (fn === "prepare_recommendation_reasons" ? rows : null) as T;
    },
    async insert(table, row) {
      inserts.push({ table, row });
    },
  };
  return {
    db,
    rpcs,
    inserts,
    saves: () => rpcs.filter((r) => r.fn === "save_recommendation_reason"),
  };
}

describe("추천 이유 AI 문장 채우기", () => {
  it("SQL이 만드는 캐시 키는 lib/ai recommendationReasonCacheKey와 같다", () => {
    expect(`${reasonKeyPrefix()}${G}:${P}:${C}`).toBe(
      recommendationReasonCacheKey({
        graduateId: G,
        programId: P,
        checkinVersion: C,
      }),
    );
    expect(`${reasonKeyPrefix()}${G}:${P}:none`).toBe(
      recommendationReasonCacheKey({
        graduateId: G,
        programId: P,
        checkinVersion: "none",
      }),
    );
  });

  it("DB 코드에서 일치 요소를 다시 만든다 (직무·단계·도움·지역)", () => {
    const item = scoredItemFromCandidate(candidate());
    expect(item.kind).toBe("교육");
    expect(item.factors.map((f) => f.code)).toEqual([
      "job_match",
      "stage",
      "need",
      "region",
    ]);
    expect(item.factors[0].values).toEqual(["마케팅"]);
  });

  it("AI 문장을 캐시 키와 함께 저장하고 AI 호출 기록(본문 없이)을 ai_calls에 남긴다", async () => {
    const { db, saves, inserts } = fakeDb([candidate()]);
    const fake = fakeCreateMessage(
      "희망하신 마케팅 직무와 같고, 서류 준비 단계에 맞는 교육 프로그램이에요.",
    );
    const res = await fillRecommendationReasons({
      db,
      ai: { apiKey: "k", createMessage: fake.createMessage },
    });
    expect(res).toMatchObject({ candidates: 1, aiWritten: 1 });
    expect(saves()[0].args).toMatchObject({
      p_recommendation_id: "rec-1",
      p_cache_key: candidate().cache_key,
      p_reason: expect.stringContaining("마케팅"),
    });
    expect(inserts).toHaveLength(1);
    expect(inserts[0].table).toBe("ai_calls");
    expect(inserts[0].row).toMatchObject({
      user_id: G,
      purpose: "recommendation_reason",
      tokens_in: 100,
    });
    expect(Object.keys(inserts[0].row).sort()).toEqual([
      "created_at",
      "purpose",
      "tokens_in",
      "tokens_out",
      "user_id",
    ]);
    // 보낸 프롬프트에 일치 항목이 들어간다
    expect(JSON.stringify(fake.sent[0])).toContain("희망 직무 일치(마케팅)");
  });

  it("AI 키가 없으면 기존 문장은 그대로 두고, 문장이 없으면 템플릿을 넣되 캐시하지 않는다", async () => {
    const { db, saves } = fakeDb([
      candidate(),
      candidate({ recommendation_id: "rec-2", current_reason: null }),
    ]);
    const res = await fillRecommendationReasons({ db, ai: { apiKey: "" } });
    expect(res).toMatchObject({
      aiWritten: 0,
      kept: 1,
      templateWritten: 1,
      failures: { no_api_key: 2 },
    });
    expect(saves()).toHaveLength(1);
    expect(saves()[0].args).toEqual({
      p_recommendation_id: "rec-2",
      p_reason: expect.stringMatching(/교육 프로그램이에요\.$/),
    });
  });

  it("사용자 하루 호출 한도를 넘으면 AI를 부르지 않는다", async () => {
    const { db } = fakeDb([candidate({ ai_calls_today: 30 })]);
    const fake = fakeCreateMessage("문장");
    const res = await fillRecommendationReasons({
      db,
      ai: { apiKey: "k", createMessage: fake.createMessage },
    });
    expect(fake.sent).toHaveLength(0);
    expect(res.failures).toEqual({ daily_limit: 1 });
  });
});
