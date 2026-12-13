"use client";

import { createContext, useContext } from "react";
import { createT, type T } from "@/lib/i18n";
import { DEFAULT_LOCALE, type Locale } from "@/lib/locale";

/**
 * 클라이언트 컴포넌트용 locale (확장 X13 영어 화면).
 *
 * - 서버의 `<LocaleBoundary>`(components/i18n/locale-boundary.tsx)가 쿠키에서 읽은 locale을 넘긴다.
 * - Provider 밖(상담사 화면 등)에서는 한국어다.
 * - 화면 코드는 `import { t } from "@/lib/i18n"` 대신 컴포넌트 안에서 `const t = useT();`를 쓰면
 *   아래 `t(key, values)` 호출을 바꾸지 않아도 된다.
 */
const LocaleContext = createContext<Locale>(DEFAULT_LOCALE);

export function LocaleProvider({
  locale,
  children,
}: {
  locale: Locale;
  children: React.ReactNode;
}) {
  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

/** locale이 묶인 t. `t.locale`은 날짜 표시에 넘긴다. */
export function useT(): T {
  return createT(useLocale());
}
