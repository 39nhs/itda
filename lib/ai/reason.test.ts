import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  writeRecommendationReason,
  type RecommendationReasonInput,
} from "./reason";
import { fakeCreateMessage } from "./testing";

const INPUT: RecommendationReasonInput = {
  jobs: ["마케팅"],
  stage: "서류 준비",
  programTitle: "가상기업 마케팅 인턴십",
  programType: "인턴십",
  matchedFactors: ["희망 직무 일치", "준비 단계 일치"],
  fallbackText: "희망 직무와 준비 단계에 맞는 인턴십이에요.",
  userId: "grad-1",
};

const GOOD =
  "희망하신 마케팅 직무와 같고, 지금 서류 준비 단계에 맞는 인턴십이에요.";

describe("writeRecommendationReason", () => {
  it("검증을 통과한 한 문장을 'AI가 작성'으로 표시해 돌려준다", async () => {
    const fake = fakeCreateMessage(`"${GOOD}"`);
    const result = await writeRecommendationReason(INPUT, {
      apiKey: "k",
      createMessage: fake.createMessage,
    });
    expect(result).toMatchObject({ text: GOOD, aiGenerated: true });
  });

  it("프롬프트에 일치 항목과 금지 규칙을 담는다", async () => {
    const fake = fakeCreateMessage(GOOD);
    await writeRecommendationReason(INPUT, {
      apiKey: "k",
      createMessage: fake.createMessage,
    });
    const params = fake.sent[0];
    expect(params.messages[0].content).toContain(
      "일치 항목: 희망 직무 일치, 준비 단계 일치",
    );
    expect(params.messages[0].content).toContain(
      "프로그램: 가상기업 마케팅 인턴십 (인턴십)",
    );
    expect(params.system).toContain("40자");
    expect(params.system).toContain("미취업");
    expect(params.system).toContain("합격·불합격");
  });

  it("체크인 자유 입력에 섞인 졸업생 개인정보는 지우고 보낸다", async () => {
    const fake = fakeCreateMessage(GOOD);
    await writeRecommendationReason(
      {
        ...INPUT,
        stage: "서류 준비 (김가상, 010-1234-5678)",
        pii: { graduateName: "김가상" },
      },
      { apiKey: "k", createMessage: fake.createMessage },
    );
    const body = JSON.stringify(fake.sent[0]);
    expect(body).not.toContain("김가상");
    expect(body).not.toContain("010-1234-5678");
  });

  it.each([
    ["너무 짧음", "좋아요."],
    ["너무 김", "가".repeat(80) + "이에요."],
    [
      "두 문장",
      "마케팅 직무와 같아요. 서류 준비 단계에도 맞는 프로그램이에요.",
    ],
    [
      "쓰지 않는 말",
      "미취업 상태에서 바로 시작하기 좋은 인턴십 프로그램이에요.",
    ],
    ["합격 판단", "희망 직무와 같아 합격 가능성이 높은 인턴십이에요."],
    ["줄바꿈", "희망 직무와 같은 인턴십이에요\n준비 단계에도 맞아요"],
  ])(
    "응답이 규칙에 맞지 않으면(%s) 템플릿 문장을 쓴다",
    async (_label, reply) => {
      const fake = fakeCreateMessage(reply);
      const result = await writeRecommendationReason(INPUT, {
        apiKey: "k",
        createMessage: fake.createMessage,
      });
      expect(result).toEqual({
        text: INPUT.fallbackText,
        aiGenerated: false,
        fallbackReason: "invalid_response",
      });
    },
  );

  it("하루 한도를 넘으면 호출하지 않고 템플릿 문장을 쓴다", async () => {
    const fake = fakeCreateMessage(GOOD);
    const result = await writeRecommendationReason(
      { ...INPUT, quota: { usedToday: 5, limit: 5 } },
      { apiKey: "k", createMessage: fake.createMessage },
    );
    expect(result).toMatchObject({
      text: INPUT.fallbackText,
      aiGenerated: false,
      fallbackReason: "daily_limit",
    });
    expect(fake.sent).toHaveLength(0);
  });
});
