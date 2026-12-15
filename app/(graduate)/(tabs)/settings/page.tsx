import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { NotifyChannelSection } from "@/components/ext-integrations/notify-channel-section";
import { LogoutButton } from "@/components/layout/logout-button";
import { LanguageSettingSection } from "@/components/i18n/language-setting";
import { FollowupSettingSection } from "@/components/surveys/followup-setting";
import { requireRole } from "@/lib/auth";
import { getMySettings, getRuleNumbers } from "@/lib/data/support";
import { formatKstDateTime } from "@/lib/datetime";
import { koT, type T } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import {
  PREF_GROUPS,
  isContactStopped,
  isGroupEnabled,
  type PrefGroupId,
} from "@/lib/support/prefs";
import { fileKeepMonths } from "@/lib/support/rules";
import { ConsentForm } from "./consent-form";
import { ContactStop } from "./contact-stop";
import { PrefsForm } from "./prefs-form";
import { WithdrawButton } from "./withdraw-button";

export const metadata: Metadata = {
  title: koT("graduate.pages.settings.title"),
};

/** 설정: 알림 종류별 수신, 내 동의, 연락 중단, 탈퇴 */
export default async function SettingsPage() {
  const t = await getT();
  return (
    <div className="flex flex-col gap-8">
      <SupportPageHeader
        title={t("graduate.pages.settings.title")}
        intro={t("graduate.support.settings.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={6} t={t} />}>
        <SettingsContent />
      </Suspense>
      <LanguageSettingSection />
      <LogoutButton t={t} variant="outline" className="h-11 w-fit gap-2 px-4" />
      {/* 확장 X15: 내 정보 내려받기 */}
      <SupportSection
        id="settings-export"
        title={t("graduate.exceptions.export.settingsLink")}
        description={t("graduate.exceptions.export.settingsLinkDescription")}
      >
        <Link
          href="/settings/export"
          className="w-fit text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {t("graduate.exceptions.export.settingsLink")}
        </Link>
      </SupportSection>
      <Suspense fallback={<SupportSkeleton rows={1} t={t} />}>
        <WithdrawSection t={t} />
      </Suspense>
    </div>
  );
}

async function SettingsContent() {
  await connection();
  const user = await requireRole(["graduate"], "/settings");
  const t = await getT();
  const loaded = await getMySettings(user.id);
  if (!loaded.ok)
    return <SupportLoadError messageKey={loaded.messageKey} t={t} />;
  const { prefs, consent, consentAt } = loaded.settings;
  const stopped = isContactStopped(prefs);
  const groupValues = Object.fromEntries(
    PREF_GROUPS.map((g) => [g.id, isGroupEnabled(prefs, g)]),
  ) as Record<PrefGroupId, boolean>;

  return (
    <>
      <SupportSection
        id="settings-prefs"
        title={t("graduate.support.settings.prefs.title")}
        description={t("graduate.support.settings.prefs.description")}
      >
        <PrefsForm
          initial={groupValues}
          notificationsConsent={consent.notifications}
          disabled={stopped}
        />
      </SupportSection>

      {/* 확장 X2: 알림 받는 방법 (메일 / 카카오 알림톡) */}
      <Suspense fallback={null}>
        <NotifyChannelSection />
      </Suspense>

      <SupportSection
        id="settings-consent"
        title={t("graduate.support.settings.consent.title")}
      >
        <div className="flex flex-col gap-1 rounded-xl p-4 ring-1 ring-foreground/10">
          <p className="font-medium">
            {t("graduate.support.settings.consent.requiredLabel")}
          </p>
          <p className="text-sm text-muted-foreground">
            {consentAt
              ? t("graduate.support.settings.consent.requiredAt", {
                  when: formatKstDateTime(consentAt, t.locale),
                })
              : t("graduate.support.settings.consent.requiredMissing")}
          </p>
        </div>
        <ConsentForm initial={consent} />
      </SupportSection>

      <Suspense fallback={null}>
        <FollowupSettingSection />
      </Suspense>

      <SupportSection
        id="settings-contact"
        title={t("graduate.support.settings.contact.title")}
        description={t("graduate.support.settings.contact.description")}
      >
        <ContactStop stopped={stopped} />
      </SupportSection>
    </>
  );
}

/** 탈퇴: 확인 대화상자 → withdrawAction(개인 정보 파기, 로그인 계정 삭제) → 첫 화면. 올린 파일은 보관 기간 뒤 삭제 */
async function WithdrawSection({ t }: { t: T }) {
  const months = fileKeepMonths((await getRuleNumbers()).fileMonths);
  return (
    <SupportSection
      id="settings-withdraw"
      title={t("graduate.support.settings.withdraw.title")}
      description={t("graduate.support.settings.withdraw.description", {
        months,
      })}
    >
      <WithdrawButton fileMonths={months} />
    </SupportSection>
  );
}
