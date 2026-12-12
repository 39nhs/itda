import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { SelectionExceptions } from "@/components/exceptions/selection-exceptions";
import { Badge } from "@/components/ui/badge";
import { LoadError } from "@/components/staff-ops/load-error";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
} from "@/components/staff-ops/ui";
import { requireRole, STAFF_ROLES } from "@/lib/auth";
import { PROGRAM_STATUS, PROGRAM_TYPE, SELECTION_TYPE } from "@/lib/codes";
import {
  getSelectionPageData,
  type SelectionPageData,
} from "@/lib/data/staff-ops";
import { t } from "@/lib/i18n";
import {
  buildApplicantRows,
  canRecordAttendance,
  countDrafts,
  publishWarnings,
  selectionPhase,
} from "@/lib/staff-ops/selection";
import {
  AppealsList,
  ApplicantTable,
  AttendanceTable,
  PublishButton,
  RunSelectionButton,
} from "./selection-client";

const title = t("staff.pages.selection.title");

export const metadata: Metadata = { title };

export default function Page({
  params,
}: PageProps<"/staff/selection/[programId]">) {
  return (
    <div className="flex flex-col gap-8">
      <Suspense
        fallback={
          <>
            <OpsPageHeader
              title={title}
              description={t("staff.ops.selection.description")}
            />
            <OpsLoading />
          </>
        }
      >
        <SelectionContent params={params} />
      </Suspense>
    </div>
  );
}

async function SelectionContent({
  params,
}: {
  params: Promise<{ programId: string }>;
}) {
  const { programId } = await params;
  const user = await requireRole(STAFF_ROLES, `/staff/selection/${programId}`);
  let data: SelectionPageData;
  try {
    data = await getSelectionPageData(programId, user);
  } catch (error) {
    return (
      <>
        <OpsPageHeader title={title} />
        <LoadError error={error} />
      </>
    );
  }
  if (data.kind === "not_found") notFound();
  if (data.kind === "forbidden") {
    return (
      <>
        <OpsPageHeader title={`${title}: ${data.program.title}`} />
        <OpsNotice tone="error">
          {t("staff.ops.selection.notOperator")}
        </OpsNotice>
      </>
    );
  }

  const { program, run, drafts, applications, profiles, appeals } = data;
  const phase = selectionPhase(program.selection_type, run);
  const rows = buildApplicantRows(applications, drafts, profiles);
  const counts = countDrafts(drafts);
  const eligibleCount = drafts.filter((d) => d.eligible).length;
  const warnings = publishWarnings(counts, program.capacity, eligibleCount);
  const attendanceRows = rows.filter((r) => canRecordAttendance(r.status));
  const isReferral = program.selection_type === "referral";

  return (
    <>
      <OpsPageHeader
        title={`${title}: ${program.title}`}
        description={t("staff.ops.selection.description")}
      >
        {user.role === "admin" ? (
          <Link
            href="/staff/programs"
            className="text-sm text-primary underline-offset-4 hover:underline"
          >
            {t("staff.ops.selection.backToPrograms")}
          </Link>
        ) : null}
      </OpsPageHeader>

      <OpsSection
        id="program-info"
        title={t("staff.ops.selection.programInfo")}
      >
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem label={t("staff.ops.programs.col.type")}>
            {PROGRAM_TYPE.label(program.type) ?? program.type} ·{" "}
            {SELECTION_TYPE.label(program.selection_type) ??
              program.selection_type}
            {program.status !== "active" ? (
              <Badge variant="secondary" className="ml-2">
                {PROGRAM_STATUS.label(program.status)}
              </Badge>
            ) : null}
          </InfoItem>
          <InfoItem label={t("staff.ops.selection.capacity")}>
            {t("staff.ops.common.people", { count: program.capacity })}
          </InfoItem>
          <InfoItem label={t("staff.ops.selection.waitlistLimit")}>
            {program.waitlist_limit === null
              ? t("staff.ops.selection.noLimit")
              : t("staff.ops.common.people", { count: program.waitlist_limit })}
          </InfoItem>
          <InfoItem label={t("staff.ops.selection.applyPeriod")}>
            <KstTime value={program.apply_opens_at} short /> ~{" "}
            <KstTime value={program.apply_closes_at} short />
          </InfoItem>
          <InfoItem label={t("staff.ops.selection.programPeriod")}>
            <KstTime value={program.starts_at} short /> ~{" "}
            <KstTime value={program.ends_at} short />
          </InfoItem>
          <InfoItem label={t("staff.ops.selection.confirmHours")}>
            {t("staff.ops.selection.hours", { hours: program.confirm_hours })}
          </InfoItem>
        </dl>
        <p className="text-xs text-muted-foreground">
          {t("staff.ops.common.kstNote")}
        </p>
      </OpsSection>

      {phase !== "first_come" ? (
        <section
          aria-labelledby="selection-status"
          className="flex flex-col gap-3 rounded-lg border p-4"
        >
          <h2 id="selection-status" className="sr-only">
            {t("staff.ops.selection.statusTitle")}
          </h2>
          <p className="font-medium">
            {t(`staff.ops.selection.phase.${phase}`)}
          </p>
          {run ? (
            <div className="flex flex-col gap-1 text-sm text-muted-foreground">
              <p>
                {t("staff.ops.selection.runInfo", { count: run.run_count })}{" "}
                <KstTime value={run.run_at} />
              </p>
              <p>{t("staff.ops.selection.counts", counts)}</p>
              <p>
                {t("staff.ops.selection.seed")}:{" "}
                <code className="font-mono text-xs">{run.seed}</code>
                {run.lottery_used
                  ? ` · ${t("staff.ops.selection.lotteryUsed")}`
                  : null}
              </p>
              {run.published_at ? (
                <p>
                  {t("staff.ops.selection.publishedAt")}{" "}
                  <KstTime value={run.published_at} />
                </p>
              ) : null}
            </div>
          ) : null}
          {phase !== "published" ? (
            <div className="flex flex-wrap items-center gap-2">
              <RunSelectionButton
                programId={program.id}
                rerun={phase === "drafted"}
              />
              {phase === "drafted" ? (
                <PublishButton
                  programId={program.id}
                  counts={counts}
                  capacity={program.capacity}
                  warnings={warnings}
                />
              ) : null}
            </div>
          ) : null}
          {phase !== "published" ? (
            <p className="text-xs text-muted-foreground">
              {t("staff.ops.selection.runHint")}
            </p>
          ) : null}
        </section>
      ) : (
        <OpsNotice>{t("staff.ops.selection.phase.first_come")}</OpsNotice>
      )}

      <OpsSection
        id="applicants"
        title={t("staff.ops.selection.applicants")}
        description={`${t("staff.ops.selection.applicantsCaption")} · ${t("staff.ops.selection.scorePartsLong")}`}
      >
        <ApplicantTable
          rows={rows}
          canAdjust={phase === "drafted"}
          isReferral={isReferral}
          showDesiredJobs={user.role === "counselor"}
        />
      </OpsSection>

      {phase === "published" ? (
        // 확장 X15: 결과 정정·기업 사정 취소·선발 결과 이의 신청
        <SelectionExceptions
          programId={program.id}
          applicants={rows.map((r) => ({
            id: r.id,
            name: r.name,
            status: r.status,
            waitlistNo: r.waitlist_no,
          }))}
        />
      ) : null}

      <OpsSection
        id="attendance"
        title={t("staff.ops.selection.attendance")}
        description={t("staff.ops.selection.attendanceHint")}
      >
        <AttendanceTable rows={attendanceRows} />
      </OpsSection>

      <OpsSection
        id="appeals"
        title={t("staff.ops.selection.appeals")}
        description={t("staff.ops.selection.appealsHint")}
      >
        <AppealsList appeals={appeals} />
      </OpsSection>
    </>
  );
}

function InfoItem({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
