import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import type { MenuFeature } from "@/lib/features/menu";
import { getOpenFeatures } from "@/lib/features/open";
import { getT } from "@/lib/i18n-server";

/**
 * 기능 스위치가 꺼져 있으면 화면 대신 안내를 보여 준다. 각 확장의 layout.tsx가 감싼다.
 * 스위치를 읽지 못하면 화면을 그대로 열고, 화면이 자기 오류 안내를 보여 준다.
 * 화면을 감추는 용도다. 데이터 접근 권한은 RLS와 각 RPC가 지킨다.
 */
export function FeatureGate({
  feature,
  children,
}: {
  feature: MenuFeature;
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={null}>
      <Gate feature={feature}>{children}</Gate>
    </Suspense>
  );
}

async function Gate({
  feature,
  children,
}: {
  feature: MenuFeature;
  children: React.ReactNode;
}) {
  await connection();
  const open = await getOpenFeatures().catch(() => null);
  if (open === null || open.includes(feature)) return <>{children}</>;
  const t = await getT();
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-xl font-bold">{t("common.featureClosed.title")}</h1>
      <p className="text-sm text-muted-foreground">
        {t("common.featureClosed.description")}
      </p>
      <Link
        href="/"
        className="w-fit text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        {t("common.featureClosed.back")}
      </Link>
    </div>
  );
}
