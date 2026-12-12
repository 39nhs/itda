import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { requireRole } from "@/lib/auth";
import { koT, type MessageKey } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";

export const metadata: Metadata = {
  title: koT("graduate.exceptions.export.title"),
};

const E = "graduate.exceptions.export";

const ERRORS: Record<string, MessageKey> = {
  rate_limited: `${E}.errors.rateLimited`,
  not_registered: `${E}.errors.notRegistered`,
};

const linkClass =
  "inline-flex min-h-11 items-center justify-center rounded-lg border px-4 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50";

/** 내 정보 내려받기 (확장 X15): 내 프로필·체크인·신청 기록을 JSON/CSV로 */
export default async function ExportPage({
  searchParams,
}: PageProps<"/settings/export">) {
  const t = await getT();
  return (
    <div className="flex flex-col gap-8">
      <SupportPageHeader title={t(`${E}.title`)} intro={t(`${E}.lead`)} />
      <Suspense fallback={<SupportSkeleton rows={3} t={t} />}>
        <ExportContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ExportContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  await requireRole(["graduate"], "/settings/export");
  const t = await getT();
  const sp = await searchParams;
  const error = typeof sp.error === "string" ? sp.error : null;
  const href = (format: string, part: string) =>
    `/settings/export/download?format=${format}&part=${part}`;
  return (
    <>
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm"
        >
          {t(ERRORS[error] ?? `${E}.errors.unknown`)}
        </p>
      ) : null}
      <SupportSection
        id="export-json"
        title={t(`${E}.json`)}
        description={t(`${E}.jsonHint`)}
      >
        <div>
          <a href={href("json", "all")} download className={linkClass}>
            {t(`${E}.json`)}
          </a>
        </div>
      </SupportSection>
      <SupportSection
        id="export-csv"
        title={t(`${E}.csvTitle`)}
        description={t(`${E}.csvHint`)}
      >
        <div className="flex flex-wrap gap-2">
          <a href={href("csv", "profile")} download className={linkClass}>
            {t(`${E}.csvProfile`)}
          </a>
          <a href={href("csv", "checkins")} download className={linkClass}>
            {t(`${E}.csvCheckins`)}
          </a>
          <a href={href("csv", "applications")} download className={linkClass}>
            {t(`${E}.csvApplications`)}
          </a>
        </div>
      </SupportSection>
      <div className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p>{t(`${E}.note`)}</p>
        <p>{t(`${E}.timeNote`)}</p>
      </div>
      <Link
        href="/settings"
        className="w-fit text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        {t(`${E}.back`)}
      </Link>
    </>
  );
}
