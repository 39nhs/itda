import type { Metadata } from "next";
import { t } from "@/lib/i18n";

/**
 * 졸업생 화면의 홈 화면 추가(PWA) 메타데이터. public/manifest.webmanifest와 아이콘을 잇는다.
 * 상담사·관리자 화면은 PC 우선이라 넣지 않는다.
 */
export const GRADUATE_APP_METADATA: Metadata = {
  manifest: "/manifest.webmanifest",
  applicationName: t("common.appName"),
  appleWebApp: {
    capable: true,
    title: t("common.appName"),
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [
      {
        url: "/icons/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
};
