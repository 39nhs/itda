/**
 * 상담사 졸업생 상세의 응원 메시지 칸 (설계서 "동기부여 장치 > 응원 메시지", 확장 X7). 서버 컴포넌트.
 * 졸업생 상세 화면에는 이 컴포넌트 한 줄만 더한다. 담당 상담사가 아니면(RPC forbidden) 아무것도 그리지 않는다.
 */
import { Suspense } from "react";
import { Section } from "@/components/staff-core/ui";
import { getCheerContext } from "@/lib/data/community";
import { t } from "@/lib/i18n";
import { CheerForm } from "./cheer-form";

export function CheerMessageSection({ graduateId }: { graduateId: string }) {
  return (
    <Suspense fallback={null}>
      <CheerContent graduateId={graduateId} />
    </Suspense>
  );
}

async function CheerContent({ graduateId }: { graduateId: string }) {
  const ctx = await getCheerContext(graduateId).catch(() => null);
  if (!ctx) return null;
  return (
    <Section
      id="cheer-title"
      title={t("staff.community.cheer.title")}
      description={t("staff.community.cheer.description")}
    >
      <CheerForm graduateId={graduateId} context={ctx} />
    </Section>
  );
}
