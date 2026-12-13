import { connection } from "next/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";
import { getCheckinContext } from "@/lib/data/onboarding";
import { koT, type T } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { CheckinFlow } from "./checkin-flow";

export const metadata: Metadata = {
  title: koT("graduate.pages.checkin.title"),
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (v: string | string[] | undefined) =>
  Array.isArray(v) ? v[0] : v;

/**
 * 3분 체크인 (설계서 "3분 체크인 문항"). 한 화면 한 질문, 진행 막대, 중간 저장(다시 오면 이어서),
 * 첫 회만 프로필 확인, 매월은 바뀐 항목만. 제출 결과에 따라 도움 연락처 카드·상담 버튼·취업 소식 알리기로 이어진다.
 * `?from=mail|home|notification|signup` 은 checkin_started 이벤트의 진입 경로다.
 */
export default async function CheckinPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const t = await getT();
  return (
    <section
      aria-labelledby="page-title"
      className="mx-auto flex max-w-md flex-col gap-6"
    >
      <h1 id="page-title" className="text-2xl font-bold tracking-tight">
        {t("graduate.pages.checkin.title")}
      </h1>
      <Suspense fallback={<CheckinSkeleton t={t} />}>
        <CheckinContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

function CheckinSkeleton({ t }: { t: T }) {
  return (
    <div
      className="flex flex-col gap-4"
      aria-busy="true"
      aria-label={t("graduate.onboarding.common.loading")}
    >
      <Skeleton className="h-2 w-full" />
      <Skeleton className="h-7 w-48" />
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

async function CheckinContent({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const sp = await searchParams;
  await connection();
  const entry = first(sp.from) ?? "direct";
  const user = await requireRole(["graduate"], "/checkin");
  const ctx = await getCheckinContext(user.id);
  // 본인 확인·필수 동의를 마치지 않았으면 가입 화면에서 이어서
  if (!ctx || !ctx.graduate.consent_at) redirect("/signup");

  return (
    <CheckinFlow
      first={ctx.previous === null}
      graduate={ctx.graduate}
      previous={ctx.previous}
      draft={ctx.draft}
      entry={entry}
    />
  );
}
