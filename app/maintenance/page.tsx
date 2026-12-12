import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { readSiteStatus } from "@/lib/data/ext-ops";
import { formatKstShort } from "@/lib/datetime";
import { t } from "@/lib/i18n";

export const metadata: Metadata = {
  title: t("graduate.extops.maintenance.pageTitle"),
  robots: { index: false, follow: false },
};

/**
 * 점검 안내 (X14 점검 모드). proxy가 점검 중인 화면 대신 이리로 보낸다. 로그인 전에도 열린다.
 * 문구는 관리자가 시스템 메뉴에서 적은 안내 문구를 그대로 보여 준다(저장 전에 금지어 검사).
 */
export default function MaintenancePage() {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto flex w-full max-w-screen-sm flex-1 flex-col justify-center gap-6 px-4 py-12 outline-none"
    >
      <Suspense fallback={null}>
        <MaintenanceContent />
      </Suspense>
    </main>
  );
}

const linkClass =
  "inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

async function MaintenanceContent() {
  await connection();
  const { maintenance } = await readSiteStatus();
  if (maintenance.scope === "off") {
    return (
      <>
        <h1 className="text-2xl font-bold tracking-tight">
          {t("graduate.extops.maintenance.pageTitle")}
        </h1>
        <p className="text-muted-foreground">
          {t("graduate.extops.maintenance.notNow")}
        </p>
        <Link href="/" className={linkClass}>
          {t("graduate.extops.maintenance.home")}
        </Link>
      </>
    );
  }
  const all = maintenance.scope === "all";
  return (
    <>
      <h1 className="text-2xl leading-snug font-bold tracking-tight text-balance">
        {all
          ? t("graduate.extops.maintenance.allTitle")
          : t("graduate.extops.maintenance.applyTitle")}
      </h1>
      {maintenance.message ? (
        <p className="text-base leading-relaxed whitespace-pre-line">
          {maintenance.message}
        </p>
      ) : null}
      <p className="text-sm leading-relaxed text-muted-foreground">
        {all
          ? t("graduate.extops.maintenance.allBody")
          : t("graduate.extops.maintenance.applyBody")}
      </p>
      {maintenance.endsAt ? (
        <p className="text-sm font-medium">
          <time dateTime={maintenance.endsAt}>
            {t("graduate.extops.maintenance.endsAt", {
              time: formatKstShort(maintenance.endsAt),
            })}
          </time>
        </p>
      ) : null}
      <div className="flex flex-wrap gap-4">
        {all ? (
          <Link href="/login" className={linkClass}>
            {t("graduate.extops.maintenance.login")}
          </Link>
        ) : (
          <Link href="/home" className={linkClass}>
            {t("graduate.extops.maintenance.home")}
          </Link>
        )}
      </div>
    </>
  );
}
