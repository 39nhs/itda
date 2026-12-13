import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  DocResultButtons,
  FinalResultForm,
  OutcomeForm,
  PostingPicker,
  RevealContact,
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
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import {
  canChangeDoc,
  canPass,
  type Applicant,
  type PartnerOverview,
  type PostingApplicants,
  type SelectionMethod,
} from "@/lib/partners";
import { getPartnerOverview, getPostingApplicants } from "@/lib/partners/data";
import { isUuid } from "@/lib/security/validation";

const title = t("partner.applicants.title");

export const metadata: Metadata = { title };

/**
 * 지원자 (설계서 파트너 포털 3·5·6단계): 마감 뒤 동의한 지원자의 이름·학과·이력서 버전, 서류 통과·불통과,
 * 최종 결과(불합격 사유는 정해진 항목 중), 종료 보고. 연락처는 면접 확정 뒤 "연락처 보기"로만.
 */
export default function PartnerApplicantsPage({
  searchParams,
}: PageProps<"/partner/applicants">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("partner.applicants.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <ApplicantsContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ApplicantsContent({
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
      : approved[0].id;

  let data: PostingApplicants;
  try {
    data = await getPostingApplicants(currentId);
  } catch (error) {
    return <PartnerLoadError error={error} />;
  }
  const stats = data.posting.stats;
  const prog = data.posting.program;
  const hidden = stats ? stats.applied - stats.consented : 0;

  return (
    <div className="flex flex-col gap-6">
      <PostingPicker
        basePath="/partner/applicants"
        current={currentId}
        options={approved.map((p) => ({
          id: p.id,
          label: postingOptionLabel(p),
        }))}
      />
      {!data.closed || !prog ? (
        <OpsNotice>
          {t("partner.applicants.beforeClose", {
            at: prog
              ? formatKstDate(prog.apply_closes_at)
              : t("partner.common.dash"),
            applied: stats?.applied ?? 0,
            consented: stats?.consented ?? 0,
          })}
        </OpsNotice>
      ) : (
        <OpsSection
          id="applicants-list"
          title={data.posting.job_title}
          description={t("partner.applicants.resultDue", {
            at: formatKstDate(prog.result_due_at),
          })}
        >
          {hidden > 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("partner.applicants.hiddenCount", { count: hidden })}
            </p>
          ) : null}
          {data.applicants.length === 0 ? (
            <OpsNotice>{t("partner.applicants.empty")}</OpsNotice>
          ) : (
            <ApplicantTable
              applicants={data.applicants}
              method={data.posting.selection_method}
            />
          )}
          <p className="text-xs text-muted-foreground">
            {t("partner.applicants.contactNote")} {t("partner.common.timezone")}
          </p>
        </OpsSection>
      )}
    </div>
  );
}

function ApplicantTable({
  applicants,
  method,
}: {
  applicants: Applicant[];
  method: SelectionMethod;
}) {
  const withInterview = method === "documents_interview";
  return (
    <TableWrap>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">
              {t("partner.applicants.col.name")}
            </TableHead>
            <TableHead scope="col">
              {t("partner.applicants.col.dept")}
            </TableHead>
            <TableHead scope="col">
              {t("partner.applicants.col.resumes")}
            </TableHead>
            <TableHead scope="col">{t("partner.applicants.col.doc")}</TableHead>
            {withInterview ? (
              <TableHead scope="col">
                {t("partner.applicants.col.interview")}
              </TableHead>
            ) : null}
            <TableHead scope="col">
              {t("partner.applicants.col.final")}
            </TableHead>
            <TableHead scope="col">
              {t("partner.applicants.col.outcome")}
            </TableHead>
            <TableHead scope="col">
              {t("partner.applicants.col.contact")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {applicants.map((a) => {
            const name = a.name ?? t("partner.common.dash");
            return (
              <TableRow key={a.application_id}>
                <TableHead scope="row" className="font-medium">
                  {name}
                </TableHead>
                <TableCell className="text-sm">
                  {a.dept ?? t("partner.common.dash")}
                </TableCell>
                <TableCell className="text-xs">
                  {a.resumes.length === 0 ? (
                    <span className="text-muted-foreground">
                      {t("partner.applicants.noResume")}
                    </span>
                  ) : (
                    <ul className="flex flex-col gap-0.5">
                      {a.resumes.map((r, i) => (
                        <li key={r.id ?? i}>
                          {t("partner.applicants.resumeVersion", {
                            title:
                              r.title ??
                              (r.version != null
                                ? `${t("partner.applicants.resumeUntitled")} ${r.version}`
                                : t("partner.applicants.resumeUntitled")),
                            at: r.updated_at ? formatKstDate(r.updated_at) : "",
                          })}
                        </li>
                      ))}
                    </ul>
                  )}
                </TableCell>
                <TableCell>
                  <DocResultButtons
                    applicationId={a.application_id}
                    current={a.doc_result}
                    name={name}
                    disabled={!canChangeDoc(a)}
                  />
                </TableCell>
                {withInterview ? (
                  <TableCell className="text-xs">
                    {a.interview ? (
                      <span className="flex flex-col">
                        <KstTime value={a.interview.starts_at} short />
                        <span className="text-muted-foreground">
                          {a.interview.place}
                        </span>
                      </span>
                    ) : a.doc_result === "pass" ? (
                      a.interview_requested_at ? (
                        t("partner.applicants.interviewWaiting")
                      ) : (
                        t("partner.applicants.interviewNotRequested")
                      )
                    ) : (
                      t("partner.applicants.interviewNone")
                    )}
                  </TableCell>
                ) : null}
                <TableCell>
                  {a.final_result ? (
                    <span className="flex flex-col gap-0.5">
                      <Badge
                        variant={
                          a.final_result === "pass" ? "default" : "outline"
                        }
                      >
                        {a.final_result === "pass"
                          ? t("partner.applicants.finalPass")
                          : t("partner.applicants.finalFail")}
                      </Badge>
                      {a.reject_reason ? (
                        <span className="text-xs text-muted-foreground">
                          {t(`partner.rejectReason.${a.reject_reason}`)}
                        </span>
                      ) : null}
                    </span>
                  ) : a.status === "submitted" && a.doc_result != null ? (
                    <FinalResultForm
                      applicationId={a.application_id}
                      name={name}
                      canPass={canPass(a, method)}
                    />
                  ) : (
                    t("partner.common.dash")
                  )}
                </TableCell>
                <TableCell>
                  {a.final_result === "pass" ? (
                    <OutcomeForm
                      applicationId={a.application_id}
                      completion={a.completion}
                      converted={a.converted}
                    />
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {t("partner.applicants.outcomeAfterPass")}
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  {a.contact_available ? (
                    <RevealContact applicationId={a.application_id} />
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {t("partner.applicants.contactHidden")}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableWrap>
  );
}
