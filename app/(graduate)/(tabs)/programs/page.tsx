import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ProgramFiltersForm } from "@/components/programs/program-filters";
import { ProgramList } from "@/components/programs/program-list";
import { ListSkeleton } from "@/components/programs/skeletons";
import { requireRole } from "@/lib/auth";
import { getProgramList } from "@/lib/data/programs";
import { t } from "@/lib/i18n";
import { parseProgramFilters } from "@/lib/programs/filters";

const title = t("graduate.pages.programs.title");

export const metadata: Metadata = { title };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** 프로그램 목록: 유형·직무·마감 거르기, 추천순, 카드마다 실시간 경쟁률·남은 자리·배지, 담기 버튼 */
export default function ProgramsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 id="page-title" className="text-2xl font-bold tracking-tight">
          {title}
        </h1>
        <p className="text-muted-foreground">
          {t("graduate.programs.list.lead")}
        </p>
      </div>
      <Suspense fallback={<ListSkeleton />}>
        <ProgramsContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function ProgramsContent({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await connection();
  const user = await requireRole(["graduate"], "/programs");
  const filters = parseProgramFilters(await searchParams);
  const data = await getProgramList(user.id);
  return (
    <>
      <ProgramFiltersForm filters={filters} />
      <ProgramList
        cards={data.cards}
        filters={filters}
        serverNow={data.serverNow}
        wishCount={data.wishCount}
        wishlistLimit={data.rules.wishlistLimit}
      />
    </>
  );
}
