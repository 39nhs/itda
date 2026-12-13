"use server";

/**
 * 화면 언어 고르기 (확장 X13 영어 화면). 쿠키 하나만 바꾸므로 로그인 없이도 부를 수 있다
 * (가입 전 랜딩·로그인 화면에서도 고를 수 있게). 같은 값을 두 번 보내도 결과가 같다(멱등).
 */
import { cookies } from "next/headers";
import { refresh } from "next/cache";
import {
  LOCALE_COOKIE,
  LOCALE_COOKIE_MAX_AGE,
  isLocale,
  type Locale,
} from "@/lib/locale";

export async function setLocaleAction(
  locale: Locale,
): Promise<{ ok: boolean }> {
  if (!isLocale(locale)) return { ok: false };
  const store = await cookies();
  store.set(LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: LOCALE_COOKIE_MAX_AGE,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    httpOnly: true,
  });
  refresh();
  return { ok: true };
}
