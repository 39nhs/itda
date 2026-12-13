"use client";

import { ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n-client";
import { cn } from "@/lib/utils";
import { markNotificationsReadAction } from "./actions";

export type NotificationItem = {
  id: string;
  title: string;
  body: string;
  href: string | null;
  /** "12월 13일 (일) 15:05 KST" */
  when: string;
  at: string;
  read: boolean;
};

/** 알림 목록. 누르면 읽음으로 표시하고 관련 화면으로 간다. */
export function NotificationList({ items }: { items: NotificationItem[] }) {
  const t = useT();
  const router = useRouter();
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const isRead = (n: NotificationItem) => n.read || readIds.has(n.id);
  const unread = items.filter((n) => !isRead(n));

  function open(n: NotificationItem) {
    setReadIds((prev) => new Set(prev).add(n.id));
    startTransition(async () => {
      if (!n.read) await markNotificationsReadAction([n.id]);
      if (n.href) router.push(n.href);
    });
  }

  function markAll() {
    setError(null);
    startTransition(async () => {
      const r = await markNotificationsReadAction(null);
      if (!r.ok) {
        setError(r.message);
        return;
      }
      setReadIds(new Set(items.map((n) => n.id)));
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {unread.length > 0
            ? t("graduate.support.notifications.unreadCount", {
                count: unread.length,
              })
            : t("graduate.support.notifications.allRead")}
        </p>
        {unread.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={markAll}
            disabled={pending}
          >
            {pending
              ? t("graduate.support.notifications.markingAll")
              : t("graduate.support.notifications.markAll")}
          </Button>
        ) : null}
      </div>
      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      <ul className="flex flex-col divide-y rounded-xl ring-1 ring-foreground/10">
        {items.map((n) => {
          const read = isRead(n);
          const content = (
            <>
              <span className="flex flex-1 flex-col gap-1 text-left">
                <span className="flex items-center gap-2">
                  {!read ? (
                    <span
                      className="size-2 shrink-0 rounded-full bg-primary"
                      aria-hidden
                    />
                  ) : null}
                  <span
                    className={cn(
                      "font-medium",
                      read && "text-muted-foreground",
                    )}
                  >
                    {n.title}
                  </span>
                  {!read ? (
                    <span className="sr-only">
                      ({t("graduate.support.notifications.unread")})
                    </span>
                  ) : null}
                </span>
                <span className="text-sm text-muted-foreground">{n.body}</span>
                <time dateTime={n.at} className="text-xs text-muted-foreground">
                  {n.when}
                </time>
              </span>
              {n.href ? (
                <ChevronRight
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
              ) : null}
            </>
          );
          return (
            <li key={n.id} className={cn(!read && "bg-primary/5")}>
              {n.href || !read ? (
                <button
                  type="button"
                  onClick={() => open(n)}
                  className="flex min-h-11 w-full items-center gap-3 px-4 py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {content}
                </button>
              ) : (
                <div className="flex items-center gap-3 px-4 py-3">
                  {content}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
