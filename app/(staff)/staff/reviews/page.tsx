import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LoadError } from "@/components/staff-ops/load-error";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TabLinks,
  TableWrap,
} from "@/components/staff-ops/ui";
import {
  ClaimReviewButton,
  ResumeRequiredToggle,
} from "@/components/documents/staff-forms";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import { JOB_CATEGORY, SELECTION_TYPE } from "@/lib/codes";
import {
  getDocumentsStaffSettings,
  getReviewQueue,
  getSharedInterviews,
  listProgramsForResumeFlag,
  type QueueItem,
} from "@/lib/data/documents";
import { formatKstDate } from "@/lib/datetime";
import { isDueSoon, kstToday } from "@/lib/documents";
import {
  companyTypeLabel,
  lengthVerdictLabel,
  reviewStatusLabel,
} from "@/lib/documents/labels";
import { t } from "@/lib/i18n";

const title = t("staff.documents.title");

export const metadata: Metadata = { title };

type Tab = "open" | "replied" | "interviews" | "programs";

/**
 * 첨삭 대기열 (확장 X6, 설계서 "첨삭 대기열은 마감일 가까운 순"). 상담사 대시보드 대신 별도 화면.
 * 상담사: 맡은 것과 담당 졸업생의 신청. 관리자: 전부 + 서류형 프로그램 표시.
 * "공유된 모의면접" 탭: 담당 졸업생이 공유한 AI 모의면접 (상담사만, 관리자는 볼 수 없음).
 */
export default function Page({ searchParams }: PageProps<"/staff/reviews">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("staff.documents.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <ReviewsContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ReviewsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole(STAFF_ROLES, "/staff/reviews");
  const sp = await searchParams;
  const raw = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const isAdmin = user.role === "admin";
  const tabs: { value: Tab; href: string; label: string }[] = [
    {
      value: "open",
      href: "/staff/reviews",
      label: t("staff.documents.tabs.open"),
    },
    {
      value: "replied",
      href: "/staff/reviews?tab=replied",
      label: t("staff.documents.tabs.replied"),
    },
    ...(isAdmin
      ? [
          {
            value: "programs" as const,
            href: "/staff/reviews?tab=programs",
            label: t("staff.documents.tabs.programs"),
          },
        ]
      : [
          {
            value: "interviews" as const,
            href: "/staff/reviews?tab=interviews",
            label: t("staff.documents.tabs.interviews"),
          },
        ]),
  ];
  const tab: Tab = tabs.some((x) => x.value === raw) ? (raw as Tab) : "open";

  return (
    <>
      <TabLinks
        label={t("staff.documents.tabs.label")}
        current={tab}
        items={tabs}
      />
      {tab === "programs" ? (
        <ProgramsTab />
      ) : tab === "interviews" ? (
        <InterviewsTab />
      ) : (
        <QueueTab scope={tab} isAdmin={isAdmin} />
      )}
    </>
  );
}

async function QueueTab({
  scope,
  isAdmin,
}: {
  scope: "open" | "replied";
  isAdmin: boolean;
}) {
  let rows: QueueItem[];
  let alertDays: number;
  try {
    // 마감 n일 안(미배정이면 관리자 알림 기준, settings documents.review_unassigned_alert_days)을 강조한다
    [rows, { unassignedAlertDays: alertDays }] = await Promise.all([
      getReviewQueue(scope),
      getDocumentsStaffSettings(),
    ]);
  } catch (error) {
    return <LoadError error={error} />;
  }
  const today = kstToday();
  return (
    <OpsSection
      id="review-queue"
      title={
        scope === "open"
          ? t("staff.documents.queue.openTitle")
          : t("staff.documents.queue.repliedTitle")
      }
      description={
        scope === "open" ? t("staff.documents.queue.openLead") : undefined
      }
    >
      {rows.length === 0 ? (
        <OpsNotice>{t("staff.documents.queue.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.documents.col.due")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.documents.col.graduate")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.documents.col.doc")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.documents.col.status")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.documents.col.counselor")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.documents.col.actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const soon =
                  scope === "open" && isDueSoon(r.due_date, today, alertDays);
                return (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">
                      {formatKstDate(`${r.due_date}T00:00:00+09:00`)}
                      {soon ? (
                        <Badge variant="destructive" className="ml-2">
                          {r.status === "pending"
                            ? t("staff.documents.queue.soonUnassigned")
                            : t("staff.documents.queue.soon")}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <span className="flex flex-col">
                        <span>
                          {r.graduate_name ??
                            t("staff.documents.common.noName")}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {r.dept ?? "-"}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="flex flex-col">
                        <span>
                          {t(
                            r.doc_type === "resume"
                              ? "staff.documents.docType.resume"
                              : "staff.documents.docType.essay",
                          )}
                        </span>
                        <span className="max-w-64 truncate text-xs text-muted-foreground">
                          {r.title ?? "-"}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          r.status === "pending" ? "outline" : "secondary"
                        }
                      >
                        {reviewStatusLabel(r.status, "staff")}
                      </Badge>
                      {scope === "replied" ? (
                        <span className="ml-2 text-xs text-muted-foreground">
                          <KstTime value={r.replied_at} short />
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {r.counselor_name ?? t("staff.documents.queue.nobody")}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/staff/reviews/${r.id}`}
                          className="text-sm text-primary underline-offset-4 hover:underline"
                        >
                          {scope === "open" && (r.is_mine || r.can_claim)
                            ? t("staff.documents.queue.write")
                            : t("staff.documents.queue.view")}
                        </Link>
                        {r.can_claim && !isAdmin ? (
                          <ClaimReviewButton id={r.id} />
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </OpsSection>
  );
}

async function InterviewsTab() {
  let rows: Awaited<ReturnType<typeof getSharedInterviews>>;
  try {
    rows = await getSharedInterviews();
  } catch (error) {
    return <LoadError error={error} />;
  }
  return (
    <OpsSection
      id="shared-interviews"
      title={t("staff.documents.interviews.title")}
      description={t("staff.documents.interviews.lead")}
    >
      {rows.length === 0 ? (
        <OpsNotice>{t("staff.documents.interviews.empty")}</OpsNotice>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((m) => (
            <li key={m.id}>
              <details className="rounded-lg border p-4">
                <summary className="cursor-pointer text-sm">
                  <span className="font-medium">
                    {m.graduate_name ?? t("staff.documents.common.noName")}
                  </span>
                  {" · "}
                  {(m.job_tag && JOB_CATEGORY.label(m.job_tag)) ||
                    t("staff.documents.interviews.common")}
                  {" · "}
                  {companyTypeLabel(m.company_type)}
                  {" · "}
                  <KstTime value={m.shared_at ?? m.created_at} short />
                </summary>
                <ol className="mt-3 flex flex-col gap-3">
                  {m.questions.map((q, i) => {
                    const fb = m.feedback?.items.find(
                      (it) => it.question === i,
                    );
                    return (
                      <li key={i} className="flex flex-col gap-1 text-sm">
                        <span className="font-medium">
                          {i + 1}. {q.text}
                        </span>
                        <p className="rounded bg-muted p-2 whitespace-pre-wrap">
                          {m.answers[i]?.trim() ||
                            t("staff.documents.interviews.noAnswer")}
                        </p>
                        {fb ? (
                          <p className="text-xs text-muted-foreground">
                            {lengthVerdictLabel(
                              fb.length.verdict,
                              fb.length.chars,
                            )}
                            {fb.fixes.length > 0
                              ? ` · ${fb.fixes.join(" / ")}`
                              : ""}
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
                <Link
                  href={`/staff/graduates/${m.graduate_id}`}
                  className="mt-3 inline-block text-sm text-primary underline-offset-4 hover:underline"
                >
                  {t("staff.documents.interviews.graduateLink")}
                </Link>
              </details>
            </li>
          ))}
        </ul>
      )}
    </OpsSection>
  );
}

async function ProgramsTab() {
  let rows: Awaited<ReturnType<typeof listProgramsForResumeFlag>>;
  try {
    rows = await listProgramsForResumeFlag();
  } catch (error) {
    return <LoadError error={error} />;
  }
  return (
    <OpsSection
      id="resume-programs"
      title={t("staff.documents.programs.title")}
      description={`${t("staff.documents.programs.lead")} ${t("staff.ops.common.kstNote")}`}
    >
      {rows.length === 0 ? (
        <OpsNotice>{t("staff.documents.programs.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.documents.programs.col.title")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.documents.programs.col.selection")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.documents.programs.col.closes")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.documents.programs.col.required")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.documents.col.actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>{p.title}</TableCell>
                  <TableCell>
                    {SELECTION_TYPE.label(p.selection_type) ?? p.selection_type}
                  </TableCell>
                  <TableCell>
                    <KstTime value={p.apply_closes_at} short />
                  </TableCell>
                  <TableCell>
                    {p.resume_required ? (
                      <Badge>{t("staff.documents.programs.required")}</Badge>
                    ) : (
                      <Badge variant="outline">
                        {t("staff.documents.programs.optional")}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <ResumeRequiredToggle
                      programId={p.id}
                      required={p.resume_required}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </OpsSection>
  );
}
