import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { createT, type T } from "@/lib/i18n";
import { LOCALE_COOKIE, toLocale, type Locale } from "@/lib/locale";

/**
 * 서버 컴포넌트·서버 액션에서 요청 단위 locale을 읽는 도우미 (확장 X13 영어 화면).
 *
 * - locale은 쿠키(`itda_locale`)에서 읽는다. 없거나 모르는 값이면 한국어.
 * - cookies()를 읽으므로 cacheComponents 규칙대로 이 함수를 부르는 컴포넌트는 `<Suspense>` 안에 둔다.
 *   졸업생 탭 화면은 레이아웃의 `<Suspense><GraduateGate>` 안이고, 흐름 화면(/, /signup, /checkin)과
 *   /login은 레이아웃이 `<LocaleBoundary>`를 `<Suspense>`로 감싼다.
 * - 화면 코드는 호출 모양을 바꾸지 않는다: `import { t } from "@/lib/i18n"` 대신
 *   `const t = await getT();`를 컴포넌트 첫 줄에 두면 아래 `t(key, values)`가 그대로 locale을 쓴다.
 * - 상담사·관리자 화면은 부르지 않는다 (한국어 그대로).
 */
export const getLocale = cache(async (): Promise<Locale> => {
  const store = await cookies();
  return toLocale(store.get(LOCALE_COOKIE)?.value);
});

/** 요청 locale이 묶인 t. `t.locale`은 날짜 표시(formatKst*(value, t.locale))에 넘긴다. */
export async function getT(): Promise<T> {
  return createT(await getLocale());
}
