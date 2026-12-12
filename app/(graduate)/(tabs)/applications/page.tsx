import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ResultAppealSection } from "@/components/exceptions/result-appeal-section";
import { ApplicationsBoard } from "@/components/programs/applications-board";
import { ListSkeleton } from "@/components/programs/skeletons";
import { requireRole } from "@/lib/auth";
import { getMyApplications } from "@/lib/data/programs";
import { koT } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";

export const metadata: Metadata = {
  title: koT("graduate.pages.applications.title"),
};

/** 내 신청 현황: 상태별 카드, 대기 순번, 확정 버튼과 남은 시간, 취소, 일정 겹침 선택, 선발 점수 구성, 신청 제한·이의 신청 */
export default async function ApplicationsPage() {
  const t = await getT();
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 id="page-title" className="text-2xl font-bold tracking-tight">
          {t("graduate.pages.applications.title")}
        </h1>
        <p className="text-muted-foreground">
          {t("graduate.programs.applications.lead")}
        </p>
      </div>
      <Suspense fallback={<ListSkeleton count={2} t={t} />}>
        <ApplicationsContent />
      </Suspense>
    </section>
  );
}

async function ApplicationsContent() {
  await connection();
  const user = await requireRole(["graduate"], "/applications");
  const data = await getMyApplications(user.id);
  return (
    <>
      <ApplicationsBoard
        items={data.items}
        penalties={data.penalties}
        appeals={data.appeals}
        openPrograms={data.openPrograms}
        rules={data.rules}
        serverNow={data.serverNow}
        userId={user.id}
      />
      {/* 확장 X15: 선발 결과 이의 신청·결과 정정 안내 */}
      <ResultAppealSection userId={user.id} />
    </>
  );
}
