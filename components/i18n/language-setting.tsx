import { SupportSection } from "@/components/support/page-parts";
import { getT } from "@/lib/i18n-server";
import { LanguageToggle } from "./language-toggle";

/**
 * 졸업생 설정 화면의 "화면 언어" 칸 (확장 X13). 설정 화면에 한 줄로 넣는다.
 * cookies()를 읽으므로 `<Suspense>` 안에 둔다 (졸업생 탭 화면은 레이아웃의 Suspense 안이다).
 */
export async function LanguageSettingSection() {
  const t = await getT();
  return (
    <SupportSection
      id="settings-language"
      title={t("graduate.locale.title")}
      description={t("graduate.locale.description")}
    >
      <LanguageToggle />
    </SupportSection>
  );
}
