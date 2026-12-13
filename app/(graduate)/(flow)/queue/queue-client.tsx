"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n-client";
import { pollQueueAction, type QueuePoll } from "./actions";

/** poll_seconds마다 순서를 다시 확인하고, 차례가 되면 신청 화면으로 넘어간다 */
export function QueueWaiter() {
  const t = useT();
  const router = useRouter();
  const [state, setState] = useState<QueuePoll | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let r: QueuePoll;
      try {
        r = await pollQueueAction();
      } catch {
        r = { ok: false, pollSeconds: 10 };
      }
      if (stopped) return;
      setState(r);
      if (r.ok && r.admitted) {
        router.replace("/apply");
        return;
      }
      timer = setTimeout(tick, Math.max(r.pollSeconds, 3) * 1000);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [router]);

  return (
    <div className="flex flex-col gap-4" aria-live="polite">
      {!state ? (
        <p className="text-muted-foreground">
          {t("graduate.extops.queue.checking")}
        </p>
      ) : !state.ok ? (
        <p className="text-muted-foreground">
          {t("graduate.extops.queue.error")}
        </p>
      ) : state.admitted ? (
        <>
          <p className="font-semibold">{t("graduate.extops.queue.ready")}</p>
          <Button
            size="lg"
            className="h-12 w-fit"
            onClick={() => router.replace("/apply")}
          >
            {t("graduate.extops.queue.goApply")}
          </Button>
        </>
      ) : (
        <div className="flex flex-col gap-1 rounded-xl border bg-card p-5">
          <p className="text-2xl font-bold tabular-nums">
            {t("graduate.extops.queue.ahead", { ahead: state.ahead })}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("graduate.extops.queue.wait", {
              minutes: Math.max(1, Math.ceil(state.waitSeconds / 60)),
            })}
          </p>
        </div>
      )}
    </div>
  );
}
