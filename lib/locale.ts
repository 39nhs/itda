/**
 * 화면 언어(locale) 정의. 졸업생 화면만 영어를 고를 수 있다 (설계서 비기능 "언어": 한국어 + 영어(유학생 졸업생)).
 * 상담사·관리자 화면은 한국어 그대로다.
 *
 * 문구(lib/i18n.ts)와 시각 표시(lib/datetime.ts)가 함께 쓰므로 둘 다에 의존하지 않는 작은 모듈로 둔다.
 */

export const LOCALES = ["ko", "en"] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "ko";

/** 언어 선택을 담는 쿠키 이름 (lib/i18n-server.ts가 읽고, lib/actions/locale.ts가 쓴다). */
export const LOCALE_COOKIE = "itda_locale";

/** 쿠키 수명: 1년 (임의 값). */
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function isLocale(value: unknown): value is Locale {
  return (
    typeof value === "string" && (LOCALES as readonly string[]).includes(value)
  );
}

/** 쿠키 값처럼 믿을 수 없는 값을 locale로 바꾼다. 모르는 값이면 기본(ko). */
export function toLocale(value: unknown): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

/** `<html lang>`·`<div lang>`에 넣을 BCP 47 태그. */
export const LOCALE_LANG_TAG: Record<Locale, string> = { ko: "ko", en: "en" };
