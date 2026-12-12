import { describe, expect, it } from "vitest";
import {
  BANNED_TERMS,
  GRADUATE_BANNED_TERMS,
  audienceOfKey,
  findBannedTerms,
  listMessages,
} from "@/lib/i18n";

// 설계서 "문구 가이드": 화면에 쓰지 않는 말과 졸업생 화면 금지어를 messages/ko.json 전체에서 검사한다.
describe("문구 가이드 금지어", () => {
  const all = listMessages();

  it("문구 파일에 검사할 문구가 있다", () => {
    expect(all.length).toBeGreaterThan(10);
  });

  it("검사기가 금지어를 실제로 찾아낸다 (띄어쓰기 무시)", () => {
    expect(findBannedTerms("장기 미취업 상태입니다", "staff")).toContain(
      "장기 미취업",
    );
    expect(findBannedTerms("관리대상 명단", "staff")).toContain("관리 대상");
    expect(findBannedTerms("위험도: 긴급", "graduate")).toContain("위험도");
    expect(findBannedTerms("위험도: 긴급", "staff")).toEqual([]);
    expect(findBannedTerms("놓치지 마세요!!!", "graduate")).toEqual(
      expect.arrayContaining(["놓치지 마세요", "!!!"]),
    );
    expect(
      findBannedTerms("요즘 어떻게 지내세요? 3분이면 돼요", "graduate"),
    ).toEqual([]);
  });

  it("졸업생 금지어 목록은 모든 화면 금지어와 위험도·미취업을 포함한다", () => {
    for (const term of BANNED_TERMS)
      expect(GRADUATE_BANNED_TERMS).toContain(term);
    expect(GRADUATE_BANNED_TERMS).toContain("위험도");
    expect(GRADUATE_BANNED_TERMS).toContain("미취업");
  });

  it("staff.* 밖의 키(졸업생에게 보이는 문구)에 졸업생 금지어가 없다", () => {
    const graduateMessages = all.filter(
      (m) => audienceOfKey(m.key) === "graduate",
    );
    expect(graduateMessages.length).toBeGreaterThan(0);
    const violations = graduateMessages
      .map((m) => ({ key: m.key, terms: findBannedTerms(m.value, "graduate") }))
      .filter((v) => v.terms.length > 0);
    expect(violations).toEqual([]);
  });

  it("상담사·관리자 문구에도 모든 화면 금지어가 없다", () => {
    const violations = all
      .filter((m) => audienceOfKey(m.key) === "staff")
      .map((m) => ({ key: m.key, terms: findBannedTerms(m.value, "staff") }))
      .filter((v) => v.terms.length > 0);
    expect(violations).toEqual([]);
  });

  it("키 이름이 staff.로 시작할 때만 상담사 문구로 본다", () => {
    expect(audienceOfKey("staff.nav.dashboard")).toBe("staff");
    expect(audienceOfKey("graduate.nav.home")).toBe("graduate");
    expect(audienceOfKey("common.appName")).toBe("graduate");
    expect(audienceOfKey("auth.login.title")).toBe("graduate");
    expect(audienceOfKey("staffing.x")).toBe("graduate");
  });
});
