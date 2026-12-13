import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  DeleteSlotButton,
  PostingPicker,
  RequestChoiceButton,
  SlotForm,
} from "@/components/partners/partner-forms";
import { PartnerLoadError, postingOptionLabel } from "@/components/partners/ui";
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
import { formatKstShort } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import {
  choosableSlots,
  type PartnerOverview,
  type PostingApplicants,
} from "@/lib/partners";
import { getPartnerOverview, getPostingApplicants } from "@/lib/partners/data";
import { isUuid } from "@/lib/security/validation";

const title = t("partner.interviews.title");

export const metadata: Metadata = { title };

/**
 * 면접 일정 (설계서 파트너 포털 4단계): 가능한 시간 등록 → 통과자에게 시간 선택 요청 → 졸업생이 고르면 확정 메일.
 */
export default function PartnerInterviewsPage({
  searchParams,
}: PageProps<"/partner/interviews">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("partner.interviews.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <InterviewsContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function InterviewsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const sp = await searchParams;
  const param = Array.isArray(sp.posting) ? sp.posting[0] : sp.posting;
  let overview: PartnerOverview;
  try {
    overview = await getPartnerOverview();
  } catch (error) {
    return <PartnerLoadError error={error} />;
  }
  const approved = overview.postings.filter((p) => p.status === "approved");
  if (approved.length === 0)
    return <OpsNotice>{t("partner.common.noApprovedPosting")}</OpsNotice>;
  const currentId =
    param && isUuid(param) && approved.some((p) => p.id === param)
      ? param
      : (
          approved.find((p) => p.selection_method === "documents_interview") ??
          approved[0]
        ).id;

  let data: PostingApplicants;
  try {
    data = await getPostingApplicants(currentId);
  } catch (error) {
    return <PartnerLoadError error={error} />;
  }
  const picker = (
    <PostingPicker
      basePath="/partner/interviews"
      current={currentId}
      options={approved.map((p) => ({
        id: p.id,
        label: postingOptionLabel(p),
      }))}
    />
  );
  if (data.posting.selection_method !== "documents_interview")
    return (
      <div className="flex flex-col gap-6">
        {picker}
        <OpsNotice>{t("partner.interviews.documentsOnly")}</OpsNotice>
      </div>
    );

  const openSlots = choosableSlots(data.slots, new Date());
  const passed = data.applicants.filter((a) => a.doc_result === "pass");

  return (
    <div className="flex flex-col gap-8">
      {picker}

      <OpsSection id="slots" title={t("partner.interviews.slotsTitle")}>
        {data.slots.length === 0 ? (
          <OpsNotice>{t("partner.interviews.slotsEmpty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("partner.interviews.startsAt")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("partner.interviews.place")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("partner.interviews.capacity")}
                  </TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">
                      {t("partner.interviews.delete")}
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.slots.map((s) => (
                  <TableRow key={s.id}>
                    <TableHead scope="row" className="font-normal">
                      <KstTime value={s.starts_at} short />
                    </TableHead>
                    <TableCell className="text-sm">{s.place}</TableCell>
                    <TableCell className="text-sm tabular-nums">
                      {t("partner.interviews.booked", {
                        booked: s.booked,
                        capacity: s.capacity,
                      })}
                    </TableCell>
                    <TableCell>
                      {s.booked === 0 ? (
                        <DeleteSlotButton
                          slotId={s.id}
                          label={formatKstShort(s.starts_at)}
                        />
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>

      <OpsSection id="slot-add" title={t("partner.interviews.addTitle")}>
        <SlotForm postingId={currentId} />
        <p className="text-xs text-muted-foreground">
          {t("partner.common.timezone")}
        </p>
      </OpsSection>

      <OpsSection
        id="request"
        title={t("partner.interviews.requestTitle")}
        description={t("partner.interviews.requestDescription")}
      >
        {data.closed ? (
          <div>
            <RequestChoiceButton
              postingId={currentId}
              disabled={openSlots.length === 0}
            />
          </div>
        ) : (
          <OpsNotice>{t("partner.interviews.beforeClose")}</OpsNotice>
        )}
      </OpsSection>

      <OpsSection id="passed" title={t("partner.interviews.listTitle")}>
        {passed.length === 0 ? (
          <OpsNotice>{t("partner.interviews.listEmpty")}</OpsNotice>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {passed.map((a) => (
              <li key={a.application_id} className="flex flex-wrap gap-x-3">
                <span className="font-medium">
                  {a.name ?? t("partner.common.dash")}
                </span>
                <span className="text-muted-foreground">{a.dept}</span>
                <span>
                  {a.interview && a.interview_confirmed_at ? (
                    <>
                      <KstTime value={a.interview.starts_at} short /> ·{" "}
                      {a.interview.place}
                    </>
                  ) : a.interview_requested_at ? (
                    t("partner.applicants.interviewWaiting")
                  ) : (
                    t("partner.applicants.interviewNotRequested")
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </OpsSection>
    </div>
  );
}
