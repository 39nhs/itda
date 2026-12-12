import { SupportSection } from "@/components/support/page-parts";
import { getMyNotifyChannel } from "@/lib/integrations/data";
import { t } from "@/lib/i18n";
import { NotifyChannelForm } from "./notify-channel-form";

/**
 * 설정 화면의 "알림 받는 방법" 구역 (확장 X2). 설정 화면의 Suspense 안에서 쓴다.
 * 읽지 못하면(마이그레이션 전 등) 구역을 숨긴다.
 */
export async function NotifyChannelSection() {
  const loaded = await getMyNotifyChannel();
  if (!loaded) return null;
  return (
    <SupportSection
      id="settings-notify-channel"
      title={t("graduate.integrations.channel.title")}
      description={t("graduate.integrations.channel.description")}
    >
      <NotifyChannelForm initial={loaded} />
    </SupportSection>
  );
}
