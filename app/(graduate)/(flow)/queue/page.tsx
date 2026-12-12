import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { koT } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { QueueWaiter } from "./queue-client";

export const metadata: Metadata = {
  title: koT("graduate.extops.queue.pageTitle"),
};

/**
 * 접속 대기열 대기 화면 (X14). 대기열이 켜져 있으면 proxy가 통행증 없는 /apply 진입을 이리로 보낸다.
 * 대기열 설계(임의): 켠 시각부터 interval_seconds마다 batch_size명씩 번호표 순서대로 들여보낸다 (RPC queue_poll).
 */
export default async function QueuePage() {
  const t = await getT();
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-5">
      <h1
        id="page-title"
        className="text-2xl leading-snug font-bold tracking-tight text-balance"
      >
        {t("graduate.extops.queue.title")}
      </h1>
      <p className="leading-relaxed text-muted-foreground">
        {t("graduate.extops.queue.body")}
      </p>
      <Suspense fallback={null}>
        <QueueGate />
      </Suspense>
    </section>
  );
}

async function QueueGate() {
  await connection();
  await requireUser("/queue");
  return <QueueWaiter />;
}
