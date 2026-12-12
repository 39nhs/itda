import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import {
  KstTime,
  LoadingNotice,
  Notice,
  PageHeader,
  Section,
} from "@/components/staff-core/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatKstShort } from "@/lib/datetime";
import { loadOutreach } from "@/lib/data/staff-core";
import { t } from "@/lib/i18n";
import {
  getOutreachTemplate,
  isOutreachTemplateKey,
  listOutreachTemplates,
} from "@/lib/staff-core/outreach";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { OutreachClient } from "./outreach-client";

const title = t("staff.pages.outreach.title");

export const metadata: Metadata = { title };

export default function Page() {
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-6">
      <PageHeader
        title={title}
        description={t("staff.core.outreach.description")}
      />
      <Suspense fallback={<LoadingNotice />}>
        <OutreachContent />
      </Suspense>
    </section>
  );
}

async function OutreachContent() {
  await connection();
  if (!isSupabaseConfigured())
    return <Notice>{t("staff.core.common.notConfigured")}</Notice>;
  let data: Awaited<ReturnType<typeof loadOutreach>>;
  try {
    data = await loadOutreach();
  } catch (e) {
    unstable_rethrow(e);
    return <Notice tone="error">{t("staff.core.common.loadFailed")}</Notice>;
  }
  if (data.user.role !== "counselor") {
    return <Notice>{t("staff.core.outreach.counselorOnly")}</Notice>;
  }

  return (
    <div className="flex flex-col gap-6">
      <OutreachClient
        templates={listOutreachTemplates()}
        initialBatchId={randomUUID()}
        counselorName={data.user.name ?? ""}
      />
      <Section
        id="results-title"
        title={t("staff.core.outreach.results.title")}
      >
        {data.results.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("staff.core.outreach.results.empty")}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.core.outreach.results.sentAt")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.outreach.results.template")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.outreach.results.recipients")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.outreach.results.pending")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.outreach.results.sent")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.outreach.results.failed")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.core.outreach.results.skipped")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.results.map((r) => (
                <TableRow key={r.batchId}>
                  <TableCell>
                    <KstTime value={r.createdAt} format={formatKstShort} />
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <span className="font-medium">
                      {isOutreachTemplateKey(r.template)
                        ? getOutreachTemplate(r.template).label
                        : r.template}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {r.subject}
                    </span>
                  </TableCell>
                  <TableCell>{r.recipientCount}</TableCell>
                  <TableCell>{r.statusCounts.pending}</TableCell>
                  <TableCell>{r.statusCounts.sent}</TableCell>
                  <TableCell
                    className={
                      r.statusCounts.failed > 0
                        ? "font-semibold text-destructive"
                        : undefined
                    }
                  >
                    {r.statusCounts.failed}
                  </TableCell>
                  <TableCell>{r.statusCounts.skipped}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
      <p className="text-xs text-muted-foreground">
        {t("staff.core.common.kst")}
      </p>
    </div>
  );
}
