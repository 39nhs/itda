import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  PostingForm,
  WithdrawPostingButton,
} from "@/components/partners/partner-forms";
import { PartnerLoadError, PostingStatusBadge } from "@/components/partners/ui";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TableWrap,
} from "@/components/staff-ops/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toKstIsoString } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import type { PartnerOverview } from "@/lib/partners";
import { getPartnerOverview } from "@/lib/partners/data";

const title = t("partner.postings.title");

export const metadata: Metadata = { title };

/**
 * 공고 (설계서 파트너 포털 1단계 "직무, 인원, 기간, 근무지, 자격, 마감일, 선발 방식 입력 → 관리자 검토 후 게시").
 * ?edit=<id> 이면 검토 대기·수정 요청 상태의 공고를 고친다.
 */
export default function PartnerPostingsPage({
  searchParams,
}: PageProps<"/partner/postings">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("partner.postings.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <PostingsContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function PostingsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const sp = await searchParams;
  const editParam = Array.isArray(sp.edit) ? sp.edit[0] : sp.edit;
  let data: PartnerOverview;
  try {
    data = await getPartnerOverview();
  } catch (error) {
    return <PartnerLoadError error={error} />;
  }
  const editing = data.postings.find((p) => p.id === editParam) ?? null;
  const editable =
    editing &&
    (editing.status === "pending" || editing.status === "changes_requested");

  return (
    <div className="flex flex-col gap-8">
      <OpsSection id="postings-list" title={t("partner.postings.listTitle")}>
        {data.postings.length === 0 ? (
          <OpsNotice>{t("partner.postings.empty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("partner.postings.col.job")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("partner.postings.col.status")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("partner.postings.col.method")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("partner.postings.col.deadline")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("partner.postings.col.submitted")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("partner.postings.col.actions")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.postings.map((p) => {
                  const open =
                    p.status === "pending" || p.status === "changes_requested";
                  return (
                    <TableRow key={p.id}>
                      <TableHead scope="row" className="font-medium">
                        {p.job_title}
                        {p.status === "changes_requested" && p.review_reason ? (
                          <p className="mt-1 text-xs font-normal text-destructive">
                            {t("partner.dashboard.reviewReason", {
                              reason: p.review_reason,
                            })}
                          </p>
                        ) : null}
                      </TableHead>
                      <TableCell>
                        <PostingStatusBadge status={p.status} />
                      </TableCell>
                      <TableCell className="text-xs">
                        {t(`partner.selectionMethod.${p.selection_method}`)}
                      </TableCell>
                      <TableCell className="text-xs">
                        <KstTime value={p.deadline} short />
                      </TableCell>
                      <TableCell className="text-xs">
                        <KstTime value={p.submitted_at} short />
                      </TableCell>
                      <TableCell>
                        {open ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              href={`/partner/postings?edit=${p.id}`}
                              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                            >
                              {t("partner.dashboard.edit")}
                            </Link>
                            <WithdrawPostingButton postingId={p.id} />
                          </div>
                        ) : p.status === "approved" ? (
                          <Link
                            href={`/partner/applicants?posting=${p.id}`}
                            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                          >
                            {t("partner.dashboard.viewApplicants")}
                          </Link>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>

      <OpsSection
        id="posting-form"
        title={
          editable && editing
            ? t("partner.postings.editTitle", { title: editing.job_title })
            : t("partner.postings.createTitle")
        }
      >
        {editing && !editable ? (
          <OpsNotice>{t("partner.postings.locked")}</OpsNotice>
        ) : !data.partner.agreement_active ? (
          <OpsNotice tone="error">
            {t("partner.dashboard.agreementInactive")}
          </OpsNotice>
        ) : (
          <PostingForm
            posting={editable ? editing : null}
            newId={randomUUID()}
            deadlineDefault={
              editable && editing
                ? toKstIsoString(editing.deadline).slice(0, 16)
                : ""
            }
          />
        )}
      </OpsSection>
    </div>
  );
}
