import { describe, expect, it } from "vitest";
import {
  GRADUATE_BANNED_TERMS_EN,
  createT,
  findBannedTermsEn,
  hasOwnMessage,
  isTranslatableKey,
  listMessages,
  t,
  translate,
  translationReport,
} from "@/lib/i18n";
import { DEFAULT_LOCALE, isLocale, toLocale } from "@/lib/locale";

// 확장 X13 영어 화면: locale을 받는 t, 한국어 대체, 번역 누락 검사.
describe("locale을 받는 문구 도우미", () => {
  it("기존 t(key, values)는 그대로 한국어다", () => {
    expect(DEFAULT_LOCALE).toBe("ko");
    expect(t("common.appName")).toBe("잇다");
    expect(translate("ko", "common.appName")).toBe("잇다");
  });

  it("영어 문구를 찾고 자리표시자를 채운다", () => {
    expect(translate("en", "common.appName")).toBe("Itda");
    expect(translate("en", "graduate.nav.home")).toBe("Home");
    const en = createT("en");
    expect(en.locale).toBe("en");
    expect(en("graduate.programs.list.resultCount", { count: 3 })).toContain(
      "3",
    );
  });

  it("영어에 없는 키는 한국어로 대체한다 (상담사 문구 포함)", () => {
    expect(hasOwnMessage("en", "staff.nav.dashboard")).toBe(false);
    expect(translate("en", "staff.nav.dashboard")).toBe(
      t("staff.nav.dashboard"),
    );
  });

  it("없는 키는 어느 locale이든 키 이름을 돌려준다", () => {
    expect(translate("en", "no.such.key" as never)).toBe("no.such.key");
  });

  it("createT는 locale마다 같은 함수를 돌려준다", () => {
    expect(createT("en")).toBe(createT("en"));
    expect(createT("ko")).not.toBe(createT("en"));
  });

  it("쿠키 값처럼 믿을 수 없는 값은 한국어로 본다", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(toLocale("en")).toBe("en");
    expect(toLocale(undefined)).toBe("ko");
    expect(toLocale("EN")).toBe("ko");
  });
});

describe("영어 번역 범위와 누락 검사", () => {
  const report = translationReport("en");

  it("졸업생용 키(graduate·common·auth)만 옮길 대상이다", () => {
    expect(isTranslatableKey("graduate.nav.home")).toBe(true);
    expect(isTranslatableKey("common.appName")).toBe(true);
    expect(isTranslatableKey("auth.login.title")).toBe(true);
    expect(isTranslatableKey("staff.nav.dashboard")).toBe(false);
  });

  it("지금 있는 졸업생 핵심 문구는 영어가 있다", () => {
    expect(report.total).toBeGreaterThan(1000);
    for (const prefix of [
      "common.",
      "auth.",
      "graduate.nav.",
      "graduate.landing.",
      "graduate.onboarding.",
      "graduate.programs.",
      "graduate.support.",
    ]) {
      const missing = report.missing.filter((k) => k.startsWith(prefix));
      expect(missing, prefix).toEqual([]);
    }
  });

  it("한국어에만 있는 키는 경고만 한다 (다른 작업자가 새 키를 계속 더한다)", () => {
    if (report.missing.length > 0)
      console.warn(
        `[i18n] 영어 번역이 없는 졸업생 문구 ${report.missing.length}개 (한국어로 보임, pnpm i18n:check로 전체 목록):\n` +
          report.missing.slice(0, 20).join("\n"),
      );
    expect(report.translated + report.missing.length).toBe(report.total);
  });

  it("영어에만 있는 키나 상담사 키는 경고한다", () => {
    if (report.extra.length > 0)
      console.warn(`[i18n] 한국어에 없는 영어 키: ${report.extra.join(", ")}`);
    expect(report.extra.filter((k) => k.startsWith("staff."))).toEqual([]);
  });

  it("영어 문구의 자리표시자가 한국어와 같다 (다르면 화면에 {이름}이 그대로 보인다)", () => {
    expect(report.placeholderMismatch).toEqual([]);
  });

  it("영어 문구가 비어 있지 않다", () => {
    for (const { key, value } of listMessages("en"))
      expect(value.trim().length, key).toBeGreaterThan(0);
  });
});

describe("영어 문구 가이드 금지어", () => {
  it("검사기가 금지어를 찾는다 (대소문자 무시)", () => {
    expect(findBannedTermsEn("You are Unemployed")).toContain("unemployed");
    expect(findBannedTermsEn("Hurry, don't miss it!!!")).toEqual(
      expect.arrayContaining(["hurry", "don't miss", "!!!"]),
    );
    expect(findBannedTermsEn("How have you been? It takes 3 minutes.")).toEqual(
      [],
    );
    expect(GRADUATE_BANNED_TERMS_EN).toContain("at risk");
  });

  it("영어 졸업생 문구에 금지어가 없다", () => {
    const violations = listMessages("en")
      .map((m) => ({ key: m.key, terms: findBannedTermsEn(m.value) }))
      .filter((v) => v.terms.length > 0);
    expect(violations).toEqual([]);
  });
});
