import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/layout/placeholder-page";
import { t } from "@/lib/i18n";

const title = t("graduate.pages.notifications.title");

export const metadata: Metadata = { title };

export default function Page() {
  return <PlaceholderPage title={title} />;
}
