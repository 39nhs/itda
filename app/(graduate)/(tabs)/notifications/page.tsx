import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { requireRole } from "@/lib/auth";
import { getMyNotifications } from "@/lib/data/support";
import { formatKstShort } from "@/lib/datetime";
import { koT } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { notificationView } from "@/lib/support/notifications";
import { NotificationList, type NotificationItem } from "./notification-list";

export const metadata: Metadata = {
  title: koT("graduate.pages.notifications.title"),
};

/** 앱 안 알림함: 최신순, 종류별 문구와 링크, 읽음 처리 */
export default async function NotificationsPage() {
  const t = await getT();
  return (
    <div className="flex flex-col gap-6">
      <SupportPageHeader
        title={t("graduate.pages.notifications.title")}
        intro={t("graduate.support.notifications.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={5} t={t} />}>
        <NotificationsContent />
      </Suspense>
    </div>
  );
}

async function NotificationsContent() {
  await connection();
  const user = await requireRole(["graduate"], "/notifications");
  const t = await getT();
  const loaded = await getMyNotifications(user.id, new Date());
  if (!loaded.ok)
    return <SupportLoadError messageKey={loaded.messageKey} t={t} />;
  if (loaded.rows.length === 0) {
    return (
      <p className="text-muted-foreground">
        {t("graduate.support.notifications.empty")}
      </p>
    );
  }
  const items: NotificationItem[] = loaded.rows.map((row) => ({
    id: row.id,
    ...notificationView(row, t),
    when: formatKstShort(row.scheduled_at, t.locale),
    at: row.scheduled_at,
    read: row.read_at !== null,
  }));
  return <NotificationList items={items} />;
}
