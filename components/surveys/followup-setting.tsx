import { SupportSection } from "@/components/support/page-parts";
import { getMyFollowups } from "@/lib/data/surveys";
import { getT } from "@/lib/i18n-server";
import { FollowupToggle } from "./followup-toggle";

/**
 * 설정 화면의 "회사 생활 체크" 끄기·켜기 (X4 사후관리). 설정 화면의 Suspense 안에서 쓴다.
 * 알림 수신 묶음(lib/support/prefs.ts)과 달리 끄면 남은 사후관리 자체를 멈추므로 따로 둔다.
 */
export async function FollowupSettingSection() {
  const loaded = await getMyFollowups();
  if (!loaded.ok) return null;
  const t = await getT();
  return (
    <SupportSection
      id="settings-followup"
      title={t("graduate.surveys.setting.title")}
      description={t("graduate.surveys.setting.description")}
    >
      <FollowupToggle enabled={loaded.data.enabled} />
    </SupportSection>
  );
}
