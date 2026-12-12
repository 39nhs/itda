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
import { t } from "@/lib/i18n";
import { notificationView } from "@/lib/support/notifications";
import { NotificationList, type NotificationItem } from "./notification-list";

const title = t("graduate.pages.notifications.title");

export const metadata: Metadata = { title };

/** 앱 안 알림함: 최신순, 종류별 문구와 링크, 읽음 처리 */
export default function NotificationsPage() {
  return (
    <div className="flex flex-col gap-6">
      <SupportPageHeader
        title={title}
        intro={t("graduate.support.notifications.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={5} />}>
        <NotificationsContent />
      </Suspense>
    </div>
  );
}

async function NotificationsContent() {
  await connection();
  const user = await requireRole(["graduate"], "/notifications");
  const loaded = await getMyNotifications(user.id, new Date());
  if (!loaded.ok) return <SupportLoadError messageKey={loaded.messageKey} />;
  if (loaded.rows.length === 0) {
    return (
      <p className="text-muted-foreground">
        {t("graduate.support.notifications.empty")}
      </p>
    );
  }
  const items: NotificationItem[] = loaded.rows.map((row) => ({
    id: row.id,
    ...notificationView(row),
    when: formatKstShort(row.scheduled_at),
    at: row.scheduled_at,
    read: row.read_at !== null,
  }));
  return <NotificationList items={items} />;
}
