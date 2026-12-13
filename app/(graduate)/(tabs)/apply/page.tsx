import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ApplyResumeSection } from "@/components/documents/apply-resume-section";
import { APPLY_FAQ_IDS, FaqPopover } from "@/components/help/faq-popover";
import { ApplyBoard } from "@/components/programs/apply-board";
import { ListSkeleton } from "@/components/programs/skeletons";
import { requireRole } from "@/lib/auth";
import { getApplyPage } from "@/lib/data/programs";
import { isUuid } from "@/lib/security/validation";
import { koT } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";

export const metadata: Metadata = {
  title: koT("graduate.pages.apply.title"),
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** 신청 (수강신청): 서버 시각 카운트다운, 담기 목록에서 한 번에 신청, 결과 즉시 표시 */
export default async function ApplyPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const t = await getT();
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <h1 id="page-title" className="text-2xl font-bold tracking-tight">
            {t("graduate.pages.apply.title")}
          </h1>
          <Suspense fallback={null}>
            <FaqPopover
              ids={APPLY_FAQ_IDS}
              label={t("graduate.programs.apply.faqLink")}
            />
          </Suspense>
        </div>
        <p className="text-muted-foreground">
          {t("graduate.programs.apply.lead")}
        </p>
      </div>
      <Suspense fallback={<ListSkeleton count={2} t={t} />}>
        <ApplyContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function ApplyContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const user = await requireRole(["graduate"], "/apply");
  const sp = await searchParams;
  const raw = Array.isArray(sp.program) ? sp.program[0] : sp.program;
  const preselectId = isUuid(raw) ? raw : null;
  const data = await getApplyPage(user.id, preselectId);
  return (
    <>
      {/* X6 신청서 첨부: 서류형 프로그램은 이력서 버전을 붙여야 신청된다 */}
      <ApplyResumeSection userId={user.id} preselectId={preselectId} />
      <ApplyBoard
        cards={data.cards}
        activeSelective={data.activeSelective}
        penalties={data.penalties}
        approvalStatus={data.profile?.approval_status ?? null}
        serverNow={data.serverNow}
        preselectId={preselectId}
      />
    </>
  );
}
