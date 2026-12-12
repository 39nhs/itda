import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadError } from "@/components/staff-ops/load-error";
import {
  OpsLoading,
  OpsPageHeader,
  OpsSection,
  TabLinks,
} from "@/components/staff-ops/ui";
import { requireRole } from "@/lib/auth";
import { getProgramsPageData, listJobPostings } from "@/lib/data/staff-ops";
import { t } from "@/lib/i18n";
import {
  JobPostingsPanel,
  NewProgramButton,
  ProgramsTable,
  type ProgramListItem,
} from "./programs-client";

const title = t("staff.pages.programs.title");

export const metadata: Metadata = { title };

type Tab = "programs" | "jobs";

export default function Page({ searchParams }: PageProps<"/staff/programs">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("staff.ops.programs.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <ProgramsContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ProgramsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole(["admin"], "/staff/programs");
  const sp = await searchParams;
  const tab: Tab = sp.tab === "jobs" ? "jobs" : "programs";

  return (
    <>
      <TabLinks
        label={t("staff.ops.programs.tabs.label")}
        current={tab}
        items={[
          {
            value: "programs",
            href: "/staff/programs",
            label: t("staff.ops.programs.tabs.programs"),
          },
          {
            value: "jobs",
            href: "/staff/programs?tab=jobs",
            label: t("staff.ops.programs.tabs.jobs"),
          },
        ]}
      />
      {tab === "jobs" ? <JobsTab /> : <ProgramsTab />}
    </>
  );
}

async function ProgramsTab() {
  let data: Awaited<ReturnType<typeof getProgramsPageData>>;
  try {
    data = await getProgramsPageData();
  } catch (error) {
    return <LoadError error={error} />;
  }
  const nameBy = new Map(
    data.counselors.map((c) => [c.id, c.name ?? c.email ?? c.id]),
  );
  const items: ProgramListItem[] = data.programs.map((p) => {
    const s = data.stats.get(p.id);
    const operatorIds = data.operators.get(p.id) ?? [];
    return {
      program: p,
      applied: s?.applied_count ?? 0,
      ratio: s ? Number(s.ratio) : 0,
      wish: s?.wish_count ?? 0,
      operatorIds,
      operatorNames: operatorIds.map((id) => nameBy.get(id) ?? id),
    };
  });
  return (
    <OpsSection
      id="program-list"
      title={t("staff.ops.programs.list")}
      description={`${t("staff.ops.programs.rules")} ${t("staff.ops.common.kstNote")}`}
      actions={<NewProgramButton />}
    >
      <ProgramsTable
        items={items}
        counselors={data.counselors
          .filter((c) => c.is_active)
          .map((c) => ({
            id: c.id,
            name: c.name ?? c.email ?? c.id,
          }))}
      />
    </OpsSection>
  );
}

async function JobsTab() {
  let postings: Awaited<ReturnType<typeof listJobPostings>>;
  try {
    postings = await listJobPostings();
  } catch (error) {
    return <LoadError error={error} />;
  }
  return <JobPostingsPanel postings={postings} />;
}
