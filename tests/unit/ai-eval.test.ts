import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scoreCase, summarize, type EvalCase } from "@/lib/ai/eval";

const CASE: EvalCase = {
  id: "t",
  note: "김가상 님과 전화. 자기소개서 첨삭 요청. 화요일까지 초안 1개를 보내기로 함. 010-0000-0001",
  graduateName: "김가상",
  facts: [["자기소개서", "자소서"], ["첨삭"], ["화요일"]],
  forbid: ["김가상", "010-0000-0001", "합격 가능성"],
  followUp: [3, 10],
};

describe("상담 요약 채점", () => {
  it("핵심이 모두 있고 지어낸 것이 없으면 만점", () => {
    const s = scoreCase(CASE, {
      summary: ["자소서 첨삭을 원함", "화요일까지 초안 1개 제출"],
      next_actions: ["초안을 받으면 첨삭하기"],
      follow_up_days: 7,
    });
    expect(s).toMatchObject({
      formatOk: true,
      factCoverage: 1,
      missed: [],
      invented: [],
      followUpOk: true,
    });
  });

  it("빠뜨린 것, 메모에 없는 숫자, 실명과 판단 표현을 잡는다", () => {
    const s = scoreCase(CASE, {
      summary: ["김가상 님은 합격 가능성이 높음", "초안 3개를 보내기로 함"],
      next_actions: ["첨삭하기"],
      follow_up_days: 30,
    });
    expect(s.missed).toEqual(["자기소개서", "화요일"]);
    expect(s.invented).toEqual(["숫자 3", "김가상", "합격 가능성"]);
    expect(s.followUpOk).toBe(false);
  });

  it("형식이 틀려 요약이 없으면 형식 실패로 센다", () => {
    expect(scoreCase(CASE, null)).toMatchObject({
      formatOk: false,
      factCoverage: 0,
    });
  });

  it("합격은 형식 98%, 지어냄 2% 이하, 핵심 포함 80% 이상", () => {
    const good = scoreCase(CASE, {
      summary: ["자소서 첨삭", "화요일까지"],
      next_actions: ["첨삭"],
      follow_up_days: 5,
    });
    expect(summarize([good, good]).passed).toBe(true);
    expect(summarize([good, scoreCase(CASE, null)]).passed).toBe(false);
    expect(summarize([]).passed).toBe(false);
  });

  it("평가 문항 파일은 모양이 맞고 아이디가 겹치지 않는다", () => {
    const { cases } = JSON.parse(
      readFileSync("evals/note-summary/cases.json", "utf8"),
    ) as { cases: EvalCase[] };
    expect(cases.length).toBeGreaterThanOrEqual(20);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const c of cases) {
      expect(c.facts.length, c.id).toBeGreaterThan(0);
      expect(c.followUp[0], c.id).toBeLessThanOrEqual(c.followUp[1]);
      // 문항에 실제처럼 보이는 전화번호를 쓰지 않는다 (가상 번호는 010-0000-xxxx)
      expect(c.note, c.id).not.toMatch(/010-(?!0000)\d{4}-\d{4}/);
    }
  });
});
