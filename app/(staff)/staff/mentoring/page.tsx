import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { jobLabel } from "@/components/mentoring/parts";
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TableWrap,
} from "@/components/staff-ops/ui";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { getStaffMentoringOverview } from "@/lib/data/mentoring";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import { REQUEST_STATES } from "@/lib/mentoring/codes";
import type { ReviewAgg, StaffOverview } from "@/lib/mentoring/parse";
import {
  inviteMentorAction,
  resolveReportAction,
  reviewMentorAction,
  saveVideoTemplateAction,
} from "./actions";

const title = t("staff.mentoring.title");

export const metadata: Metadata = { title };

/**
 * 동문 멘토링 관리 (설계서 "동문 멘토링 매칭", 확장 X12).
 * 상담사: 담당 졸업생의 재직 확인 승인·반려, 동문 초대. 관리자: 전체 + 신고 검토 + 후기·신청 집계 + 화상 링크 형식.
 */
export default function StaffMentoringPage() {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("staff.mentoring.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <Content />
      </Suspense>
    </div>
  );
}

const fmt = (n: number | null | undefined) =>
  n === null || n === undefined ? t("staff.mentoring.stats.none") : String(n);

function reviewLine(key: "menteeReviews" | "mentorReviews", agg: ReviewAgg) {
  return t(`staff.mentoring.stats.${key}`, {
    count: agg.count,
    q1: fmt(agg.avg[0]),
    q2: fmt(agg.avg[1]),
    q3: fmt(agg.avg[2]),
  });
}

async function Content() {
  await connection();
  await requireRole(["counselor", "admin"], "/staff/mentoring");
  let o: StaffOverview;
  try {
    o = await getStaffMentoringOverview();
  } catch {
    return <OpsNotice tone="error">{t("staff.mentoring.loadError")}</OpsNotice>;
  }

  return (
    <div className="flex flex-col gap-8">
      {!o.enabled ? (
        <OpsNotice>{t("staff.mentoring.disabled")}</OpsNotice>
      ) : null}

      <OpsSection
        id="mentoring-pending"
        title={t("staff.mentoring.pending.title")}
        description={t("staff.mentoring.pending.description")}
      >
        {o.pending.length === 0 ? (
          <OpsNotice>{t("staff.mentoring.pending.empty")}</OpsNotice>
        ) : (
          <ul className="flex flex-col gap-3">
            {o.pending.map((p) => (
              <li
                key={p.mentorId}
                className="flex flex-col gap-2 rounded-lg border p-4 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{p.name}</span>
                  <span className="text-muted-foreground">
                    {p.studentNo} · {p.dept}
                  </span>
                  <Badge variant="secondary">
                    {t(`staff.mentoring.source.${p.source}`)}
                  </Badge>
                </div>
                <p>
                  {[
                    jobLabel(p.job),
                    p.companyName,
                    p.years !== null
                      ? t("staff.mentoring.yearsValue", { years: p.years })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="text-muted-foreground">
                  {p.employment
                    ? t("staff.mentoring.pending.employment", {
                        company: p.employment.company,
                        jobTitle: p.employment.jobTitle ?? "",
                        date: formatKstDate(p.employment.verifiedAt),
                      })
                    : t("staff.mentoring.pending.noEmployment")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("staff.mentoring.col.submittedAt")}:{" "}
                  <KstTime value={p.submittedAt} short />
                </p>
                <div className="flex flex-wrap items-start gap-3">
                  <ActionForm action={reviewMentorAction}>
                    <input type="hidden" name="mentor_id" value={p.mentorId} />
                    <input type="hidden" name="decision" value="approve" />
                    <SubmitButton>
                      {t("staff.mentoring.pending.approve")}
                    </SubmitButton>
                  </ActionForm>
                  <ActionForm
                    action={reviewMentorAction}
                    className="flex-row flex-wrap items-end"
                  >
                    <input type="hidden" name="mentor_id" value={p.mentorId} />
                    <input type="hidden" name="decision" value="reject" />
                    <label className="flex flex-col gap-1 text-xs">
                      {t("staff.mentoring.pending.note")}
                      <Input
                        name="note"
                        required
                        maxLength={500}
                        className="w-64"
                      />
                    </label>
                    <SubmitButton variant="outline">
                      {t("staff.mentoring.pending.reject")}
                    </SubmitButton>
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        )}
      </OpsSection>

      <OpsSection
        id="mentoring-invite"
        title={t("staff.mentoring.invite.title")}
        description={t("staff.mentoring.invite.description")}
      >
        <ActionForm
          action={inviteMentorAction}
          className="flex-row flex-wrap items-end"
          resetOnSuccess
        >
          <label className="flex flex-col gap-1 text-sm">
            {t("staff.mentoring.invite.studentNo")}
            <Input name="student_no" required maxLength={20} className="w-48" />
          </label>
          <SubmitButton disabled={!o.enabled}>
            {t("staff.mentoring.invite.submit")}
          </SubmitButton>
        </ActionForm>
      </OpsSection>

      <OpsSection
        id="mentoring-mentors"
        title={t("staff.mentoring.mentors.title")}
      >
        {o.mentors.length === 0 ? (
          <OpsNotice>{t("staff.mentoring.mentors.empty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("staff.mentoring.col.name")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.mentoring.col.dept")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.mentoring.col.job")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.mentoring.col.source")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.mentoring.col.status")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.mentoring.col.accepting")}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t("staff.mentoring.col.usage")}
                  </TableHead>
                  {o.isAdmin ? (
                    <TableHead scope="col">
                      {t("staff.mentoring.col.actions")}
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {o.mentors.map((m) => (
                  <TableRow key={m.mentorId}>
                    <TableCell>{m.name}</TableCell>
                    <TableCell>{m.dept}</TableCell>
                    <TableCell>{jobLabel(m.job)}</TableCell>
                    <TableCell>
                      {t(`staff.mentoring.source.${m.source}`)}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          m.status === "suspended" ? "destructive" : "secondary"
                        }
                      >
                        {t(`staff.mentoring.status.${m.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {m.status === "approved"
                        ? m.accepting
                          ? t("staff.mentoring.accepting.on")
                          : t("staff.mentoring.accepting.off")
                        : "-"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {m.monthUsed}/{m.monthlyLimit}
                    </TableCell>
                    {o.isAdmin ? (
                      <TableCell>
                        {m.status === "suspended" ? (
                          <ActionForm action={reviewMentorAction}>
                            <input
                              type="hidden"
                              name="mentor_id"
                              value={m.mentorId}
                            />
                            <input
                              type="hidden"
                              name="decision"
                              value="approve"
                            />
                            <SubmitButton size="sm" variant="outline">
                              {t("staff.mentoring.mentors.reinstate")}
                            </SubmitButton>
                          </ActionForm>
                        ) : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>

      {o.reports ? (
        <OpsSection
          id="mentoring-reports"
          title={t("staff.mentoring.reports.title")}
          description={t("staff.mentoring.reports.description")}
        >
          {o.reports.length === 0 ? (
            <OpsNotice>{t("staff.mentoring.reports.empty")}</OpsNotice>
          ) : (
            <ul className="flex flex-col gap-3">
              {o.reports.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-col gap-2 rounded-lg border p-4 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        p.status === "open" ? "destructive" : "secondary"
                      }
                    >
                      {p.status === "open"
                        ? t("staff.mentoring.reports.open")
                        : t("staff.mentoring.reports.resolved")}
                    </Badge>
                    <span className="font-semibold">
                      {t(`staff.mentoring.reports.reason.${p.reason}`)}
                    </span>
                    <span className="text-muted-foreground">
                      {t(`staff.mentoring.reports.source.${p.source}`)} ·{" "}
                      {t("staff.mentoring.reports.reporter")}:{" "}
                      {t(
                        `staff.mentoring.reports.reporterRole.${p.reporterRole}`,
                      )}
                    </span>
                    <KstTime
                      value={p.createdAt}
                      short
                      className="text-xs text-muted-foreground"
                    />
                  </div>
                  <p>
                    {t("staff.mentoring.reports.pair", {
                      mentor: p.mentorName ?? "-",
                      mentee: p.menteeName ?? "-",
                    })}
                    {p.requestState
                      ? ` · ${t(`staff.mentoring.state.${p.requestState}`)}`
                      : ""}
                  </p>
                  {p.detail ? (
                    <p className="rounded bg-muted/40 p-2">{p.detail}</p>
                  ) : null}
                  {p.status === "resolved" ? (
                    <p className="text-muted-foreground">
                      {p.resolution
                        ? t(
                            `staff.mentoring.reports.resolution.${p.resolution}`,
                          )
                        : ""}
                      {p.resolutionNote ? ` · ${p.resolutionNote}` : ""}
                    </p>
                  ) : (
                    <ActionForm
                      action={resolveReportAction}
                      className="flex-row flex-wrap items-end"
                    >
                      <input type="hidden" name="report_id" value={p.id} />
                      <label className="flex flex-col gap-1 text-xs">
                        {t("staff.mentoring.reports.note")}
                        <Input
                          name="note"
                          required
                          maxLength={500}
                          className="w-64"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="radio"
                          name="action"
                          value="dismiss"
                          defaultChecked
                          className="size-4 accent-primary"
                        />
                        {t("staff.mentoring.reports.dismiss")}
                      </label>
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="radio"
                          name="action"
                          value="suspend_mentor"
                          className="size-4 accent-primary"
                        />
                        {t("staff.mentoring.reports.suspend")}
                      </label>
                      <SubmitButton>
                        {t("staff.mentoring.reports.submit")}
                      </SubmitButton>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
        </OpsSection>
      ) : null}

      {o.stats ? (
        <OpsSection
          id="mentoring-stats"
          title={t("staff.mentoring.stats.title")}
          description={t("staff.mentoring.stats.description")}
        >
          <div className="flex flex-col gap-2 text-sm">
            <p>
              {t("staff.mentoring.stats.thisMonth", {
                count: o.stats.requestsThisMonth,
              })}
            </p>
            <p className="font-medium">{t("staff.mentoring.stats.requests")}</p>
            <ul className="flex flex-wrap gap-2">
              {REQUEST_STATES.map((s) => (
                <li key={s}>
                  <Badge variant="outline">
                    {t(`staff.mentoring.state.${s}`)}{" "}
                    {o.stats?.requests[s] ?? 0}
                  </Badge>
                </li>
              ))}
            </ul>
            <p>{reviewLine("menteeReviews", o.stats.menteeReviews)}</p>
            <p>{reviewLine("mentorReviews", o.stats.mentorReviews)}</p>
            <p className="text-xs text-muted-foreground">
              {t("staff.mentoring.stats.questions")}
            </p>
            {o.stats.comments.length > 0 ? (
              <>
                <p className="font-medium">
                  {t("staff.mentoring.stats.comments")}
                </p>
                <ul className="flex flex-col gap-1">
                  {o.stats.comments.map((c, i) => (
                    <li key={i} className="flex gap-2">
                      <Badge variant="secondary">
                        {t(`staff.mentoring.stats.side.${c.side}`)}
                      </Badge>
                      <span>{c.comment}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        </OpsSection>
      ) : null}

      {o.isAdmin ? (
        <OpsSection
          id="mentoring-video"
          title={t("staff.mentoring.video.title")}
          description={t("staff.mentoring.video.description")}
        >
          <p className="text-sm text-muted-foreground">
            {t("staff.mentoring.video.current", {
              value: o.videoLinkTemplate || t("staff.mentoring.video.empty"),
            })}
          </p>
          <ActionForm
            action={saveVideoTemplateAction}
            className="flex-row flex-wrap items-end"
          >
            <label className="flex flex-col gap-1 text-sm">
              {t("staff.mentoring.video.label")}
              <Input
                name="template"
                defaultValue={o.videoLinkTemplate ?? ""}
                placeholder={t("staff.mentoring.video.placeholder")}
                className="w-96 max-w-full"
              />
            </label>
            <SubmitButton>{t("staff.mentoring.video.submit")}</SubmitButton>
          </ActionForm>
        </OpsSection>
      ) : null}
    </div>
  );
}
