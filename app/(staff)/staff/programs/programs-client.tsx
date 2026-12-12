"use client";

import Link from "next/link";
import { useId } from "react";
import { ProgramTagSuggest } from "@/components/ext-ai/program-tag-suggest";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  ActionForm,
  FieldErrorText,
  SubmitButton,
} from "@/components/staff-ops/action-form";
import {
  ConfirmDialog,
  FormDialog,
} from "@/components/staff-ops/confirm-dialog";
import {
  KstTime,
  OpsNotice,
  OpsSection,
  TableWrap,
  checkboxClass,
  nativeSelectClass,
} from "@/components/staff-ops/ui";
import {
  DEGREE,
  ITEM_EMPLOYMENT_TYPE,
  ITEM_REGION,
  JOB_CATEGORY,
  PROGRAM_STATUS,
  PROGRAM_TYPE,
  SELECTION_TYPE,
} from "@/lib/codes";
import type { JobPostingRow, ProgramRow } from "@/lib/data/staff-ops";
import { t } from "@/lib/i18n";
import {
  RESIDENCE_STATUS_CODES,
  residenceLabel,
} from "@/lib/scoring/residence";
import type { ActionResult } from "@/lib/staff-ops/errors";
import {
  PROGRAM_DATE_FIELDS,
  programToFormValues,
  toKstLocalInput,
  type ProgramDateField,
  type ProgramFormValues,
} from "@/lib/staff-ops/program-form";
import { formatRatio } from "@/lib/staff-ops/stats";
import {
  cancelProgramAction,
  cloneProgramAction,
  pauseProgramAction,
  saveJobPostingAction,
  saveProgramAction,
  setOperatorsAction,
} from "./actions";

export type ProgramListItem = {
  program: ProgramRow;
  applied: number;
  ratio: number;
  wish: number;
  operatorIds: string[];
  operatorNames: string[];
};

type Counselor = { id: string; name: string };

const DATE_LABELS: Record<ProgramDateField, string> = {
  wish_opens_at: t("staff.ops.programs.fields.wishOpensAt"),
  apply_opens_at: t("staff.ops.programs.fields.applyOpensAt"),
  apply_closes_at: t("staff.ops.programs.fields.applyClosesAt"),
  cancel_deadline: t("staff.ops.programs.fields.cancelDeadline"),
  starts_at: t("staff.ops.programs.fields.startsAt"),
  ends_at: t("staff.ops.programs.fields.endsAt"),
};

const REQUIRED_DATES = new Set<ProgramDateField>([
  "apply_opens_at",
  "apply_closes_at",
]);

// ─────────────── 작은 입력 조각 ───────────────

function TextField({
  name,
  label,
  defaultValue,
  required,
  type = "text",
  hint,
  errors,
  inputMode,
  min,
}: {
  name: string;
  label: string;
  defaultValue?: string;
  required?: boolean;
  type?: string;
  hint?: string;
  errors?: Record<string, string>;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  min?: number;
}) {
  const id = useId();
  const error = errors?.[name];
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span className="text-destructive" aria-hidden>
            *
          </span>
        ) : null}
      </Label>
      <Input
        id={id}
        name={name}
        type={type}
        defaultValue={defaultValue}
        required={required}
        inputMode={inputMode}
        min={min}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <FieldErrorText id={`${id}-error`} message={error} />
    </div>
  );
}

function SelectField({
  name,
  label,
  options,
  defaultValue,
  required,
  errors,
  emptyLabel,
}: {
  name: string;
  label: string;
  options: readonly { value: string; label: string }[];
  defaultValue?: string;
  required?: boolean;
  errors?: Record<string, string>;
  emptyLabel?: string;
}) {
  const id = useId();
  const error = errors?.[name];
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span className="text-destructive" aria-hidden>
            *
          </span>
        ) : null}
      </Label>
      <select
        id={id}
        name={name}
        defaultValue={defaultValue ?? ""}
        required={required}
        className={nativeSelectClass}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      >
        {emptyLabel !== undefined || !required ? (
          <option value="">
            {emptyLabel ?? t("staff.ops.programs.fields.notSelected")}
          </option>
        ) : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <FieldErrorText id={`${id}-error`} message={error} />
    </div>
  );
}

function CheckboxGroup({
  name,
  legend,
  options,
  selected,
  hint,
}: {
  name: string;
  legend: string;
  options: readonly { value: string; label: string }[];
  selected: readonly string[];
  hint?: string;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {options.map((o) => (
          <label key={o.value} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name={name}
              value={o.value}
              defaultChecked={selected.includes(o.value)}
              className={checkboxClass}
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function DateFields({
  values,
  errors,
  fields = PROGRAM_DATE_FIELDS,
}: {
  values: Partial<Record<ProgramDateField, string>>;
  errors?: Record<string, string>;
  fields?: readonly ProgramDateField[];
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {fields.map((f) => (
        <TextField
          key={f}
          name={f}
          type="datetime-local"
          label={DATE_LABELS[f]}
          defaultValue={values[f] ?? ""}
          required={REQUIRED_DATES.has(f)}
          errors={errors}
        />
      ))}
    </div>
  );
}

function errorsOf(
  state: ActionResult | null,
): Record<string, string> | undefined {
  return state && !state.ok ? state.fieldErrors : undefined;
}

// ─────────────── 프로그램 등록·수정 폼 ───────────────

const EMPTY_VALUES: ProgramFormValues = {
  job_tags_list: "",
  elig_degrees_list: "",
};

export function ProgramForm({
  values = EMPTY_VALUES,
  onDone,
}: {
  values?: ProgramFormValues;
  onDone: () => void;
}) {
  const jobTags = values.job_tags_list ? values.job_tags_list.split(",") : [];
  const degrees = values.elig_degrees_list
    ? values.elig_degrees_list.split(",")
    : [];
  return (
    <ActionForm action={saveProgramAction} onDone={onDone}>
      {(state) => {
        const errors = errorsOf(state);
        return (
          <>
            {values.id ? (
              <input type="hidden" name="id" value={values.id} />
            ) : null}
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 font-semibold">
                {t("staff.ops.programs.fields.basic")}
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <SelectField
                  name="type"
                  label={t("staff.ops.programs.fields.type")}
                  options={PROGRAM_TYPE.options}
                  defaultValue={values.type}
                  required
                  emptyLabel={t("staff.ops.programs.fields.notSelected")}
                  errors={errors}
                />
                <TextField
                  name="title"
                  label={t("staff.ops.programs.fields.title")}
                  defaultValue={values.title}
                  required
                  errors={errors}
                />
                <TextField
                  name="org_name"
                  label={t("staff.ops.programs.fields.orgName")}
                  defaultValue={values.org_name}
                />
                <TextField
                  name="location"
                  label={t("staff.ops.programs.fields.location")}
                  defaultValue={values.location}
                />
                <SelectField
                  name="region"
                  label={t("staff.ops.programs.fields.region")}
                  options={ITEM_REGION.options}
                  defaultValue={values.region}
                  errors={errors}
                />
                <SelectField
                  name="employment_type"
                  label={t("staff.ops.programs.fields.employmentType")}
                  options={ITEM_EMPLOYMENT_TYPE.options}
                  defaultValue={values.employment_type}
                  errors={errors}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="program-description">
                  {t("staff.ops.programs.fields.description")}
                </Label>
                <Textarea
                  id="program-description"
                  name="description"
                  defaultValue={values.description}
                  maxLength={2000}
                />
              </div>
              <CheckboxGroup
                name="job_tags"
                legend={t("staff.ops.programs.fields.jobTags")}
                hint={t("staff.ops.programs.fields.jobTagsHint")}
                options={JOB_CATEGORY.options}
                selected={jobTags}
              />
              <ProgramTagSuggest />
            </fieldset>

            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 font-semibold">
                {t("staff.ops.programs.fields.selection")}
              </legend>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <SelectField
                  name="selection_type"
                  label={t("staff.ops.programs.fields.selectionType")}
                  options={SELECTION_TYPE.options}
                  defaultValue={values.selection_type}
                  required
                  emptyLabel={t("staff.ops.programs.fields.notSelected")}
                  errors={errors}
                />
                <TextField
                  name="capacity"
                  type="number"
                  min={1}
                  inputMode="numeric"
                  label={t("staff.ops.programs.fields.capacity")}
                  defaultValue={values.capacity}
                  required
                  errors={errors}
                />
                <TextField
                  name="waitlist_limit"
                  type="number"
                  min={0}
                  inputMode="numeric"
                  label={t("staff.ops.programs.fields.waitlistLimit")}
                  hint={t("staff.ops.programs.fields.waitlistLimitHint")}
                  defaultValue={values.waitlist_limit}
                  errors={errors}
                />
                <TextField
                  name="confirm_hours"
                  type="number"
                  min={1}
                  inputMode="numeric"
                  label={t("staff.ops.programs.fields.confirmHours")}
                  hint={t("staff.ops.programs.fields.confirmHoursHint")}
                  defaultValue={values.confirm_hours}
                  errors={errors}
                />
              </div>
            </fieldset>

            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 font-semibold">
                {t("staff.ops.programs.fields.schedule")}
              </legend>
              <DateFields
                values={values as Partial<Record<ProgramDateField, string>>}
                errors={errors}
              />
            </fieldset>

            <fieldset className="flex flex-col gap-3">
              <legend className="mb-1 font-semibold">
                {t("staff.ops.programs.fields.eligibility")}
              </legend>
              <p className="text-xs text-muted-foreground">
                {t("staff.ops.programs.fields.eligibilityHint")}
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <TextField
                  name="elig_grad_years"
                  label={t("staff.ops.programs.fields.gradYears")}
                  hint={t("staff.ops.programs.fields.gradYearsHint")}
                  defaultValue={values.elig_grad_years}
                  errors={errors}
                />
                <TextField
                  name="elig_grad_within_months"
                  type="number"
                  min={1}
                  inputMode="numeric"
                  label={t("staff.ops.programs.fields.gradWithinMonths")}
                  defaultValue={values.elig_grad_within_months}
                  errors={errors}
                />
                <TextField
                  name="elig_depts"
                  label={t("staff.ops.programs.fields.depts")}
                  hint={t("staff.ops.programs.fields.deptsHint")}
                  defaultValue={values.elig_depts}
                />
              </div>
              <CheckboxGroup
                name="elig_degrees"
                legend={t("staff.ops.programs.fields.degrees")}
                options={DEGREE.options}
                selected={degrees}
              />
              {/* 확장 X15: 체류 자격 조건 (외국인 유학생). 고르지 않으면 조건 없음 */}
              <CheckboxGroup
                name="elig_residence"
                legend={t("staff.exceptions.programForm.residence")}
                options={RESIDENCE_STATUS_CODES.map((c) => ({
                  value: c,
                  label: residenceLabel(c),
                }))}
                selected={
                  values.elig_residence_list
                    ? values.elig_residence_list.split(",")
                    : []
                }
                hint={t("staff.exceptions.programForm.residenceHint")}
              />
            </fieldset>

            <div className="flex justify-end">
              <SubmitButton pendingLabel={t("staff.ops.common.saving")}>
                {t("staff.ops.common.save")}
              </SubmitButton>
            </div>
          </>
        );
      }}
    </ActionForm>
  );
}

export function NewProgramButton() {
  return (
    <FormDialog
      trigger={t("staff.ops.programs.new")}
      triggerVariant="default"
      triggerSize="default"
      title={t("staff.ops.programs.newTitle")}
      description={t("staff.ops.programs.rules")}
      wide
    >
      {(close) => <ProgramForm onDone={close} />}
    </FormDialog>
  );
}

// ─────────────── 목록 ───────────────

function CloneForm({
  program,
  onDone,
}: {
  program: ProgramRow;
  onDone: () => void;
}) {
  return (
    <ActionForm action={cloneProgramAction} onDone={onDone}>
      {(state) => (
        <>
          <input type="hidden" name="program_id" value={program.id} />
          <TextField
            name="title"
            label={t("staff.ops.programs.cloneNewTitle")}
            errors={errorsOf(state)}
          />
          <DateFields values={{}} errors={errorsOf(state)} />
          <div className="flex justify-end">
            <SubmitButton pendingLabel={t("staff.ops.common.saving")}>
              {t("staff.ops.programs.clone")}
            </SubmitButton>
          </div>
        </>
      )}
    </ActionForm>
  );
}

function OperatorsForm({
  item,
  counselors,
  onDone,
}: {
  item: ProgramListItem;
  counselors: Counselor[];
  onDone: () => void;
}) {
  if (counselors.length === 0)
    return <OpsNotice>{t("staff.ops.programs.noCounselors")}</OpsNotice>;
  return (
    <ActionForm action={setOperatorsAction} onDone={onDone}>
      <input type="hidden" name="program_id" value={item.program.id} />
      <CheckboxGroup
        name="counselor_ids"
        legend={t("staff.ops.programs.col.operators")}
        options={counselors.map((c) => ({ value: c.id, label: c.name }))}
        selected={item.operatorIds}
      />
      <div className="flex justify-end">
        <SubmitButton pendingLabel={t("staff.ops.common.saving")}>
          {t("staff.ops.common.save")}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}

function ProgramActions({
  item,
  counselors,
}: {
  item: ProgramListItem;
  counselors: Counselor[];
}) {
  const p = item.program;
  const cancelled = p.status === "cancelled";
  return (
    <div className="flex flex-wrap gap-1.5">
      {p.selection_type !== "first_come" || item.applied > 0 ? (
        <Link
          href={`/staff/selection/${p.id}`}
          className="inline-flex h-7 items-center rounded-md px-2 text-[0.8rem] font-medium text-primary underline-offset-4 hover:underline"
        >
          {t("staff.ops.programs.selectionLink")}
        </Link>
      ) : null}
      {!cancelled ? (
        <FormDialog
          trigger={t("staff.ops.common.edit")}
          title={t("staff.ops.programs.editTitle")}
          wide
        >
          {(close) => (
            <ProgramForm values={programToFormValues(p)} onDone={close} />
          )}
        </FormDialog>
      ) : null}
      <FormDialog
        trigger={t("staff.ops.programs.clone")}
        title={t("staff.ops.programs.cloneTitle", { title: p.title })}
        description={t("staff.ops.programs.cloneBody")}
        wide
      >
        {(close) => <CloneForm program={p} onDone={close} />}
      </FormDialog>
      <FormDialog
        trigger={t("staff.ops.programs.operators")}
        title={t("staff.ops.programs.operatorsTitle", { title: p.title })}
        description={t("staff.ops.programs.operatorsBody")}
      >
        {(close) => (
          <OperatorsForm item={item} counselors={counselors} onDone={close} />
        )}
      </FormDialog>
      {!cancelled ? (
        <ActionForm action={pauseProgramAction} className="flex-row">
          <input type="hidden" name="program_id" value={p.id} />
          <input
            type="hidden"
            name="paused"
            value={p.status === "paused" ? "false" : "true"}
          />
          <SubmitButton size="sm" variant="outline">
            {p.status === "paused"
              ? t("staff.ops.programs.resume")
              : t("staff.ops.programs.pause")}
          </SubmitButton>
        </ActionForm>
      ) : null}
      {!cancelled ? (
        <ConfirmDialog
          trigger={t("staff.ops.programs.cancel")}
          triggerVariant="destructive"
          title={t("staff.ops.programs.cancelTitle", { title: p.title })}
          description={t("staff.ops.programs.cancelBody")}
          confirmLabel={t("staff.ops.programs.cancelConfirm")}
          confirmVariant="destructive"
          action={cancelProgramAction}
          hidden={{ program_id: p.id }}
          reasonLabel={t("staff.ops.programs.cancelReason")}
        />
      ) : null}
    </div>
  );
}

export function ProgramsTable({
  items,
  counselors,
}: {
  items: ProgramListItem[];
  counselors: Counselor[];
}) {
  if (items.length === 0)
    return <OpsNotice>{t("staff.ops.programs.empty")}</OpsNotice>;
  return (
    <TableWrap>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">
              {t("staff.ops.programs.col.title")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.programs.col.status")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.programs.col.apply")}
            </TableHead>
            <TableHead scope="col" className="text-right">
              {t("staff.ops.programs.col.capacity")}
            </TableHead>
            <TableHead scope="col" className="text-right">
              {t("staff.ops.programs.col.applied")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.programs.col.operators")}
            </TableHead>
            <TableHead scope="col">
              {t("staff.ops.programs.col.actions")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => {
            const p = item.program;
            return (
              <TableRow key={p.id}>
                <TableHead
                  scope="row"
                  className="min-w-48 font-normal whitespace-normal"
                >
                  <span className="font-medium">{p.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {PROGRAM_TYPE.label(p.type) ?? p.type} ·{" "}
                    {SELECTION_TYPE.label(p.selection_type) ?? p.selection_type}
                  </span>
                </TableHead>
                <TableCell>
                  <Badge
                    variant={
                      p.status === "active"
                        ? "secondary"
                        : p.status === "paused"
                          ? "outline"
                          : "destructive"
                    }
                  >
                    {PROGRAM_STATUS.label(p.status) ?? p.status}
                  </Badge>
                </TableCell>
                <TableCell className="text-xs">
                  <KstTime value={p.apply_opens_at} short />
                  <br />~ <KstTime value={p.apply_closes_at} short />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {p.capacity}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {item.applied}
                  <span className="block text-xs text-muted-foreground">
                    {formatRatio(item.ratio)}
                  </span>
                </TableCell>
                <TableCell className="text-xs">
                  {item.operatorNames.length > 0
                    ? item.operatorNames.join(", ")
                    : t("staff.ops.programs.noOperators")}
                </TableCell>
                <TableCell>
                  <ProgramActions item={item} counselors={counselors} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableWrap>
  );
}

// ─────────────── 채용공고 ───────────────

function JobPostingForm({
  posting,
  onDone,
}: {
  posting?: JobPostingRow;
  onDone: () => void;
}) {
  return (
    <ActionForm action={saveJobPostingAction} onDone={onDone}>
      {(state) => {
        const errors = errorsOf(state);
        return (
          <>
            {posting ? (
              <input type="hidden" name="id" value={posting.id} />
            ) : null}
            <TextField
              name="company"
              label={t("staff.ops.programs.jobs.fields.company")}
              defaultValue={posting?.company}
              required
              errors={errors}
            />
            <TextField
              name="title"
              label={t("staff.ops.programs.jobs.fields.title")}
              defaultValue={posting?.title}
              required
              errors={errors}
            />
            <SelectField
              name="region"
              label={t("staff.ops.programs.jobs.fields.region")}
              options={ITEM_REGION.options}
              defaultValue={posting?.region ?? ""}
              errors={errors}
            />
            <TextField
              name="deadline"
              type="datetime-local"
              label={t("staff.ops.programs.jobs.fields.deadline")}
              defaultValue={toKstLocalInput(posting?.deadline)}
              errors={errors}
            />
            <TextField
              name="source_url"
              type="url"
              label={t("staff.ops.programs.jobs.fields.sourceUrl")}
              hint={t("staff.ops.programs.jobs.fields.sourceUrlHint")}
              defaultValue={posting?.source_url ?? ""}
              errors={errors}
            />
            <CheckboxGroup
              name="tags"
              legend={t("staff.ops.programs.jobs.fields.tags")}
              options={JOB_CATEGORY.options}
              selected={posting?.tags ?? []}
            />
            <div className="flex justify-end">
              <SubmitButton pendingLabel={t("staff.ops.common.saving")}>
                {t("staff.ops.common.save")}
              </SubmitButton>
            </div>
          </>
        );
      }}
    </ActionForm>
  );
}

export function JobPostingsPanel({ postings }: { postings: JobPostingRow[] }) {
  return (
    <OpsSection
      id="job-postings"
      title={t("staff.ops.programs.tabs.jobs")}
      description={t("staff.ops.common.kstNote")}
      actions={
        <FormDialog
          trigger={t("staff.ops.programs.jobs.new")}
          triggerVariant="default"
          triggerSize="default"
          title={t("staff.ops.programs.jobs.newTitle")}
        >
          {(close) => <JobPostingForm onDone={close} />}
        </FormDialog>
      }
    >
      {postings.length === 0 ? (
        <OpsNotice>{t("staff.ops.programs.jobs.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.ops.programs.jobs.col.company")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.programs.jobs.col.title")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.programs.jobs.col.tags")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.programs.jobs.col.region")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.programs.jobs.col.deadline")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.ops.programs.jobs.col.actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {postings.map((j) => (
                <TableRow key={j.id}>
                  <TableCell>{j.company}</TableCell>
                  <TableHead
                    scope="row"
                    className="font-normal whitespace-normal"
                  >
                    {j.source_url ? (
                      <a
                        href={j.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary underline-offset-4 hover:underline"
                      >
                        {j.title}
                      </a>
                    ) : (
                      j.title
                    )}
                  </TableHead>
                  <TableCell className="text-xs">
                    {j.tags.length > 0
                      ? j.tags
                          .map((tag) => JOB_CATEGORY.label(tag) ?? tag)
                          .join(", ")
                      : t("staff.ops.common.dash")}
                  </TableCell>
                  <TableCell>
                    {j.region
                      ? (ITEM_REGION.label(j.region) ?? j.region)
                      : t("staff.ops.common.dash")}
                  </TableCell>
                  <TableCell className="text-xs">
                    <KstTime value={j.deadline} short />
                  </TableCell>
                  <TableCell>
                    <FormDialog
                      trigger={t("staff.ops.common.edit")}
                      title={t("staff.ops.programs.jobs.editTitle")}
                    >
                      {(close) => <JobPostingForm posting={j} onDone={close} />}
                    </FormDialog>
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
