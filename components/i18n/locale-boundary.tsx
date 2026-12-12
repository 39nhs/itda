import { getLocale } from "@/lib/i18n-server";
import { LocaleProvider } from "@/lib/i18n-client";
import { LOCALE_LANG_TAG } from "@/lib/locale";

/**
 * 졸업생 화면 묶음의 locale 경계. 쿠키에서 locale을 읽어 클라이언트 컴포넌트(useT)에 넘기고,
 * 화면 읽기 프로그램이 알맞은 발음을 쓰도록 `lang` 속성을 단다(루트 `<html lang="ko">`는 상담사 화면과 함께 쓴다).
 * cookies()를 읽으므로 `<Suspense>` 안에 둔다.
 */
export async function LocaleBoundary({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = await getLocale();
  return (
    <LocaleProvider locale={locale}>
      <div lang={LOCALE_LANG_TAG[locale]} className="contents">
        {children}
      </div>
    </LocaleProvider>
  );
}
