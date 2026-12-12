"use client";

import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import { ConfirmDialog } from "@/components/staff-ops/confirm-dialog";
import {
  KstTime,
  OpsNotice,
  TableWrap,
  nativeSelectClass,
} from "@/components/staff-ops/ui";
import { Label } from "@/components/ui/label";
import { APPLICATION_STATUS, JOB_CATEGORY } from "@/lib/codes";
import type { AppealRow } from "@/lib/data/staff-ops";
import { t } from "@/lib/i18n";
import {
  SCORE_PARTS,
  type ApplicantRow,
  type DraftCounts,
} from "@/lib/staff-ops/selection";
import {
  adjustSelectionAction,
  answerAppealAction,
  publishResultsAction,
  recordAttendanceAction,
  runSelectionAction,
} from "./actions";

export function RunSelectionButton({
  programId,
  rerun,
}: {
  programId: string;
  rerun: boolean;
}) {
  return (
    <ActionForm action={runSelectionAction} className="flex-row">
      <input type="hidden" name="program_id" value={programId} />
      <SubmitButton
        variant={rerun ? "outline" : "default"}
        pendingLabel={t("staff.ops.common.saving")}
      >
        {rerun ? t("staff.ops.selection.rerun") : t("staff.ops.selection.run")}
      </SubmitButton>
    </ActionForm>
  );
}

export function PublishButton({
  programId,
  counts,
  capacity,
  warnings,
}: {
  programId: string;
  counts: DraftCounts;
  capacity: number;
  warnings: ("over_capacity" | "no_selection" | "pending_left")[];
}) {
  const blocked =
    warnings.includes("over_capacity") || warnings.includes("no_selection");
  return (
    <ConfirmDialog
      trigger={t("staff.ops.selection.publish")}
      triggerVariant="default"
      title={t("staff.ops.selection.publishTitle")}
      description={t("staff.ops.selection.publishBody", counts)}
      confirmLabel={t("staff.ops.selection.publishConfirm")}
      action={publishResultsAction}
      hidden={{ program_id: programId }}
      confirmDisabled={blocked}
    >
      <ul className="flex flex-col gap-1 text-sm">
        {warnings.includes("over_capacity") ? (
          <li className="text-destructive">
            {t("staff.ops.selection.publishOverCapacity", {
              selected: counts.selected,
              capacity,
            })}
          </li>
        ) : null}
        {warnings.includes("no_selection") ? (
          <li className="text-destructive">
            {t("staff.ops.selection.publishNoSelection")}
          </li>
        ) : null}
        {warnings.includes("pending_left") ? (
          <li>
            {t("staff.ops.selection.publishPendingNote", {
              pending: counts.pending,
            })}
          </li>
        ) : null}
      </ul>
    </ConfirmDialog>
  );
}

function ScoreBreakdown({ row }: { row: ApplicantRow }) {
  const d = row.score_detail;
  if (!d)
    return (
      <span className="text-muted-foreground">
        {t("staff.ops.common.dash")}
      </span>
    );
  return (
    <ul className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      {SCORE_PARTS.map((part) => (
        <li key={part} className="whitespace-nowrap">
          {t(`staff.ops.selection.scoreParts.${part}`)} {d[part] ?? 0}
        </li>
      ))}
    </ul>
  );
}

function DraftBadge({ row }: { row: ApplicantRow }) {
  const draft = row.draft;
  if (!draft)
    return (
      <span className="text-muted-foreground">
        {t("staff.ops.common.dash")}
      </span>
    );
  const variant =
    draft.status === "selected"
      ? "default"
      : draft.status === "rejected"
        ? "outline"
        : "secondary";
  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap gap-1">
        <Badge variant={variant}>
          {t(`staff.ops.selection.draftStatus.${draft.status}`)}
        </Badge>
        {draft.waitlist_no ? (
          <span className="text-xs">
            {t("staff.ops.selection.waitlistNo", { no: draft.waitlist_no })}
          </span>
        ) : null}
        {!draft.eligible ? (
          <Badge variant="destructive">
            {t("staff.ops.selection.ineligible")}
          </Badge>
        ) : null}
        {draft.adjusted ? (
          <Badge variant="outline">{t("staff.ops.selection.adjusted")}</Badge>
        ) : null}
      </div>
      {draft.adjusted && draft.adjust_reason ? (
        <span className="max-w-56 text-xs text-muted-foreground">
          {t("staff.ops.selection.adjustReason", {
            reason: draft.adjust_reason,
          })}
        </span>
      ) : null}
    </div>
  );
}

function displayName(row: { name: string | null }) {
  return row.name ?? t("staff.ops.common.dash");
}

function AdjustDialog({
  row,
  isReferral,
}: {
  row: ApplicantRow;
  isReferral: boolean;
}) {
  const name = displayName(row);
  if (isReferral && row.draft?.status === "pending") {
    return (
      <ConfirmDialog
        trigger={t("staff.ops.selection.pick")}
        triggerVariant="default"
        title={t("staff.ops.selection.pickTitle", { name })}
        description={t("staff.ops.selection.pickBody")}
        confirmLabel={t("staff.ops.selection.pick")}
        action={adjustSelectionAction}
        hidden={{ application_id: row.id, status: "selected" }}
        reasonLabel={t("staff.ops.selection.pickReason")}
      />
    );
  }
  const options = (["selected", "waitlisted", "rejected"] as const).filter(
    (s) => s !== row.draft?.status,
  );
  const selectId = `adjust-status-${row.id}`;
  return (
    <ConfirmDialog
      trigger={t("staff.ops.selection.adjust")}
      title={t("staff.ops.selection.adjustTitle", { name })}
      description={t("staff.ops.selection.adjustBody")}
      confirmLabel={t("staff.ops.common.save")}
      action={adjustSelectionAction}
      hidden={{ application_id: row.id }}
      reasonLabel={t("staff.ops.common.reason")}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={selectId}>
          {t("staff.ops.selection.adjustStatus")}
        </Label>
        <select
          id={selectId}
          name="status"
          required
          className={nativeSelectClass}
          defaultValue={options[0]}
        >
          {options.map((s) => (
            <option key={s} value={s}>
              {t(`staff.ops.selection.draftStatus.${s}`)}
            </option>
          ))}
        </select>
      </div>
    </ConfirmDialog>
  );
}

export function ApplicantTable({
  rows,
  canAdjust,
  isReferral,
  showDesiredJobs,
}: {
  rows: ApplicantRow[];
  canAdjust: boolean;
  isReferral: boolean;
  showDesiredJobs: boolean;
}) {
  if (rows.length === 0)
    return <OpsNotice>{t("staff.ops.selection.noApplicants")}</OpsNotice>;
  return (
    <TableWrap>
      <Table>
        <TableCaption className="sr-only">
          {t("staff.ops.selection.applicantsCaption")}
        </TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">
              {t("staff.ops.selection.col.rank")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.selection.col.name")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.selection.col.dept")}
            </TableHead>
            {showDesiredJobs ? (
              <TableHead scope="col">
                {t("staff.ops.selection.col.desiredJobs")}
              </TableHead>
            ) : null}
            <TableHead scope="col" className="text-right">
              {t("staff.ops.selection.col.score")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.selection.col.breakdown")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.selection.col.draft")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.selection.col.status")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.selection.col.appliedAt")}
            </TableHead>
            {canAdjust ? (
              <TableHead scope="col">
                {t("staff.ops.selection.col.actions")}
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell>
                {row.draft?.rank ?? t("staff.ops.common.dash")}
              </TableCell>
              <TableHead scope="row" className="font-medium">
                {displayName(row)}
              </TableHead>
              <TableCell>{row.dept ?? t("staff.ops.common.dash")}</TableCell>
              {showDesiredJobs ? (
                <TableCell className="text-xs">
                  {row.desiredJobs.length > 0
                    ? row.desiredJobs
                        .map((j) => JOB_CATEGORY.label(j) ?? j)
                        .join(", ")
                    : t("staff.ops.common.dash")}
                </TableCell>
              ) : null}
              <TableCell className="text-right font-semibold tabular-nums">
                {row.scoreValue ?? t("staff.ops.common.dash")}
              </TableCell>
              <TableCell>
                <ScoreBreakdown row={row} />
                {row.score_detail?.basis?.eligibility_messages?.length ? (
                  <p className="mt-1 text-xs text-destructive">
                    {row.score_detail.basis.eligibility_messages.join(", ")}
                  </p>
                ) : null}
              </TableCell>
              <TableCell>
                <DraftBadge row={row} />
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {APPLICATION_STATUS.label(row.status) ?? row.status}
                {row.status === "waitlisted" && row.waitlist_no
                  ? ` · ${t("staff.ops.selection.waitlistNo", { no: row.waitlist_no })}`
                  : null}
              </TableCell>
              <TableCell className="text-xs">
                <KstTime value={row.applied_at} short />
              </TableCell>
              {canAdjust ? (
                <TableCell>
                  {row.draft && row.status === "submitted" ? (
                    <AdjustDialog row={row} isReferral={isReferral} />
                  ) : null}
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableWrap>
  );
}

export function AttendanceTable({ rows }: { rows: ApplicantRow[] }) {
  if (rows.length === 0)
    return <OpsNotice>{t("staff.ops.selection.noAttendance")}</OpsNotice>;
  return (
    <TableWrap>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">
              {t("staff.ops.selection.col.name")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.selection.col.dept")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.selection.col.status")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.selection.attendance")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableHead scope="row" className="font-medium">
                {displayName(row)}
              </TableHead>
              <TableCell>{row.dept ?? t("staff.ops.common.dash")}</TableCell>
              <TableCell>
                {APPLICATION_STATUS.label(row.status) ?? row.status}
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-2">
                  <ActionForm
                    action={recordAttendanceAction}
                    className="flex-row"
                    aria-label={`${displayName(row)} ${t("staff.ops.selection.completed")}`}
                  >
                    <input type="hidden" name="application_id" value={row.id} />
                    <input type="hidden" name="status" value="completed" />
                    <SubmitButton
                      size="sm"
                      variant={
                        row.status === "completed" ? "default" : "outline"
                      }
                      disabled={row.status === "completed"}
                    >
                      {t("staff.ops.selection.completed")}
                    </SubmitButton>
                  </ActionForm>
                  <ConfirmDialog
                    trigger={t("staff.ops.selection.noShow")}
                    triggerVariant={
                      row.status === "no_show" ? "destructive" : "outline"
                    }
                    triggerDisabled={row.status === "no_show"}
                    title={t("staff.ops.selection.noShowTitle", {
                      name: displayName(row),
                    })}
                    description={t("staff.ops.selection.noShowBody")}
                    confirmLabel={t("staff.ops.selection.noShow")}
                    confirmVariant="destructive"
                    action={recordAttendanceAction}
                    hidden={{ application_id: row.id, status: "no_show" }}
                  />
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableWrap>
  );
}

export function AppealsList({ appeals }: { appeals: AppealRow[] }) {
  if (appeals.length === 0)
    return <OpsNotice>{t("staff.ops.selection.noAppeals")}</OpsNotice>;
  return (
    <ul className="flex flex-col gap-3">
      {appeals.map((a) => (
        <li
          key={a.appeal_id}
          className="flex flex-col gap-2 rounded-lg border p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">
              {a.graduate_name ?? t("staff.ops.common.dash")} ·{" "}
              <KstTime value={a.created_at} short />
            </p>
            <Badge variant={a.status === "pending" ? "secondary" : "outline"}>
              {t(`staff.ops.selection.appealStatus.${a.status}`)}
            </Badge>
          </div>
          <p className="text-sm whitespace-pre-wrap">
            <span className="sr-only">
              {t("staff.ops.selection.appealReason")}:{" "}
            </span>
            {a.reason}
          </p>
          {a.file_url ? (
            <p className="text-xs text-muted-foreground">
              {t("staff.ops.selection.appealFile")}
            </p>
          ) : null}
          {a.status !== "pending" && a.answer_reason ? (
            <p className="text-xs text-muted-foreground">
              {t("staff.ops.selection.answered", { reason: a.answer_reason })}
            </p>
          ) : null}
          {a.status === "pending" ? (
            <div>
              <ConfirmDialog
                trigger={t("staff.ops.selection.answer")}
                title={t("staff.ops.selection.answerTitle")}
                description={a.reason}
                confirmLabel={t("staff.ops.common.save")}
                action={answerAppealAction}
                hidden={{ appeal_id: a.appeal_id }}
                reasonLabel={t("staff.ops.selection.answerReason")}
              >
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">
                    {t("staff.ops.selection.decision")}
                  </legend>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="decision"
                      value="accepted"
                      required
                      className="accent-primary"
                    />
                    {t("staff.ops.selection.accept")}
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="decision"
                      value="rejected"
                      required
                      className="accent-primary"
                    />
                    {t("staff.ops.selection.reject")}
                  </label>
                </fieldset>
              </ConfirmDialog>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
