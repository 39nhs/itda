"use client";

/**
 * 기업 포털(확장 X11) 폼 모음. 서버 액션은 lib/partners/actions.ts (모두 RPC, 멱등).
 * 되돌릴 수 없는 동작(최종 결과, 철회)은 확인 대화상자를 거친다.
 */
import { useId, useState } from "react";
import {
  ActionForm,
  FieldErrorText,
  SubmitButton,
} from "@/components/staff-ops/action-form";
import { ConfirmDialog } from "@/components/staff-ops/confirm-dialog";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/lib/i18n";
import {
  EMPLOYMENT_TYPES,
  POSTING_REGIONS,
  REJECT_REASONS,
  SELECTION_METHODS,
  type PostingSummary,
} from "@/lib/partners";
import {
  addSlotAction,
  deleteSlotAction,
  reportOutcomeAction,
  requestChoiceAction,
  revealContactAction,
  savePostingAction,
  setDocResultAction,
  setFinalResultAction,
  withdrawPostingAction,
} from "@/lib/partners/actions";

const P = "partner.postings.form" as const;

/** 공고 등록·수정 폼. 새 공고 id는 서버가 그릴 때 만들어 넘긴다 (두 번 보내도 한 행) */
export function PostingForm({
  posting,
  newId,
  deadlineDefault,
}: {
  posting: PostingSummary | null;
  newId: string;
  /** 마감일 datetime-local 기본값 (한국 시간, 고칠 때 지금 값) */
  deadlineDefault: string;
}) {
  const uid = useId();
  const id = posting?.id ?? newId;
  const f = (name: string) => `${uid}-${name}`;

  return (
    <ActionForm
      key={id}
      action={savePostingAction}
      resetOnSuccess={!posting}
      aria-label={
        posting
          ? t("partner.postings.editTitle", { title: posting.job_title })
          : t("partner.postings.createTitle")
      }
      className="max-w-3xl"
    >
      {(state) => {
        const err = (k: string) =>
          state && !state.ok ? state.fieldErrors?.[k] : undefined;
        const described = (k: string) => (err(k) ? f(`${k}-err`) : undefined);
        return (
          <>
            <input type="hidden" name="id" value={id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("job_title")}>{t(`${P}.jobTitle`)}</Label>
                <Input
                  id={f("job_title")}
                  name="job_title"
                  required
                  maxLength={100}
                  defaultValue={posting?.job_title ?? ""}
                  aria-invalid={!!err("job_title")}
                  aria-describedby={described("job_title")}
                />
                <FieldErrorText
                  id={f("job_title-err")}
                  message={err("job_title")}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("headcount")}>{t(`${P}.headcount`)}</Label>
                <Input
                  id={f("headcount")}
                  name="headcount"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={1000}
                  required
                  defaultValue={posting?.headcount ?? 1}
                  aria-invalid={!!err("headcount")}
                  aria-describedby={described("headcount")}
                />
                <FieldErrorText
                  id={f("headcount-err")}
                  message={err("headcount")}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("employment_type")}>
                  {t(`${P}.employmentType`)}
                </Label>
                <select
                  id={f("employment_type")}
                  name="employment_type"
                  defaultValue={posting?.employment_type ?? "intern"}
                  className={nativeSelectClass}
                >
                  {EMPLOYMENT_TYPES.map((v) => (
                    <option key={v} value={v}>
                      {t(`partner.employmentType.${v}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("selection_method")}>
                  {t(`${P}.selectionMethod`)}
                </Label>
                <select
                  id={f("selection_method")}
                  name="selection_method"
                  defaultValue={
                    posting?.selection_method ?? "documents_interview"
                  }
                  className={nativeSelectClass}
                >
                  {SELECTION_METHODS.map((v) => (
                    <option key={v} value={v}>
                      {t(`partner.selectionMethod.${v}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("starts_on")}>{t(`${P}.startsOn`)}</Label>
                <Input
                  id={f("starts_on")}
                  name="starts_on"
                  type="date"
                  defaultValue={posting?.starts_on ?? ""}
                  aria-invalid={!!err("period")}
                  aria-describedby={described("period")}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("ends_on")}>{t(`${P}.endsOn`)}</Label>
                <Input
                  id={f("ends_on")}
                  name="ends_on"
                  type="date"
                  defaultValue={posting?.ends_on ?? ""}
                  aria-invalid={!!err("period")}
                  aria-describedby={described("period")}
                />
                <FieldErrorText id={f("period-err")} message={err("period")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("location")}>{t(`${P}.location`)}</Label>
                <Input
                  id={f("location")}
                  name="location"
                  required
                  maxLength={200}
                  defaultValue={posting?.location ?? ""}
                  aria-invalid={!!err("location")}
                  aria-describedby={described("location")}
                />
                <FieldErrorText
                  id={f("location-err")}
                  message={err("location")}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("region")}>{t(`${P}.region`)}</Label>
                <select
                  id={f("region")}
                  name="region"
                  defaultValue={posting?.region ?? ""}
                  className={nativeSelectClass}
                >
                  <option value="">{t(`${P}.regionNone`)}</option>
                  {POSTING_REGIONS.map((v) => (
                    <option key={v} value={v}>
                      {t(`partner.region.${v}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("deadline")}>{t(`${P}.deadline`)}</Label>
                <Input
                  id={f("deadline")}
                  name="deadline"
                  type="datetime-local"
                  required
                  defaultValue={deadlineDefault}
                  aria-invalid={!!err("deadline")}
                  aria-describedby={described("deadline")}
                />
                <FieldErrorText
                  id={f("deadline-err")}
                  message={err("deadline")}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("job_tags")}>{t(`${P}.jobTags`)}</Label>
                <Input
                  id={f("job_tags")}
                  name="job_tags"
                  maxLength={160}
                  defaultValue={posting?.job_tags.join(", ") ?? ""}
                  aria-invalid={!!err("job_tags")}
                  aria-describedby={f("job_tags-hint")}
                />
                <p
                  id={f("job_tags-hint")}
                  className="text-xs text-muted-foreground"
                >
                  {t(`${P}.jobTagsHint`)}
                </p>
                <FieldErrorText
                  id={f("job_tags-err")}
                  message={err("job_tags")}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={f("qualifications")}>
                {t(`${P}.qualifications`)}
              </Label>
              <Textarea
                id={f("qualifications")}
                name="qualifications"
                maxLength={1000}
                defaultValue={posting?.qualifications ?? ""}
                aria-invalid={!!err("qualifications")}
                aria-describedby={f("qualifications-hint")}
              />
              <p
                id={f("qualifications-hint")}
                className="text-xs text-muted-foreground"
              >
                {t(`${P}.qualificationsHint`)}
              </p>
              <FieldErrorText
                id={f("qualifications-err")}
                message={err("qualifications")}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={f("description")}>{t(`${P}.description`)}</Label>
              <Textarea
                id={f("description")}
                name="description"
                maxLength={2000}
                defaultValue={posting?.description ?? ""}
                aria-invalid={!!err("description")}
                aria-describedby={described("description")}
              />
              <FieldErrorText
                id={f("description-err")}
                message={err("description")}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {t("partner.common.timezone")}
            </p>
            <div>
              <SubmitButton pendingLabel={t(`${P}.submitting`)}>
                {t(`${P}.submit`)}
              </SubmitButton>
            </div>
          </>
        );
      }}
    </ActionForm>
  );
}

export function WithdrawPostingButton({ postingId }: { postingId: string }) {
  return (
    <ConfirmDialog
      trigger={t("partner.postings.withdraw")}
      title={t("partner.postings.withdraw")}
      description={t("partner.postings.withdrawConfirm")}
      confirmLabel={t("partner.postings.withdraw")}
      confirmVariant="destructive"
      action={withdrawPostingAction}
      hidden={{ posting_id: postingId }}
    />
  );
}

/** 서류 통과·불통과 두 버튼 (지금 값이 눌린 상태로 보인다) */
export function DocResultButtons({
  applicationId,
  current,
  name,
  disabled,
}: {
  applicationId: string;
  current: "pass" | "fail" | null;
  name: string;
  disabled: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={`${t("partner.applicants.col.doc")} ${name}`}
      className="flex gap-1"
    >
      {(["pass", "fail"] as const).map((v) => (
        <ActionForm key={v} action={setDocResultAction} className="flex-row">
          <input type="hidden" name="application_id" value={applicationId} />
          <input type="hidden" name="result" value={v} />
          <SubmitButton
            size="sm"
            variant={current === v ? "default" : "outline"}
            disabled={disabled}
          >
            <span aria-pressed={current === v}>
              {v === "pass"
                ? t("partner.applicants.docPass")
                : t("partner.applicants.docFail")}
            </span>
          </SubmitButton>
        </ActionForm>
      ))}
    </div>
  );
}

/** 최종 결과 (합격 / 미합격 + 정해진 사유). 보내면 바꿀 수 없으므로 확인을 거친다 */
export function FinalResultForm({
  applicationId,
  name,
  canPass,
}: {
  applicationId: string;
  name: string;
  canPass: boolean;
}) {
  const uid = useId();
  const [result, setResult] = useState<"pass" | "fail">(
    canPass ? "pass" : "fail",
  );
  return (
    <ConfirmDialog
      trigger={t("partner.applicants.finalSubmit")}
      title={`${t("partner.applicants.col.final")} · ${name}`}
      description={t("partner.applicants.finalConfirm")}
      confirmLabel={t("partner.applicants.finalSubmit")}
      action={setFinalResultAction}
      hidden={{ application_id: applicationId }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">
          {t("partner.applicants.col.final")}
        </legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="result"
            value="pass"
            checked={result === "pass"}
            disabled={!canPass}
            onChange={() => setResult("pass")}
          />
          {t("partner.applicants.finalPass")}
        </label>
        {!canPass ? (
          <p className="text-xs text-muted-foreground">
            {t("partner.applicants.finalNeedsInterview")}
          </p>
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="result"
            value="fail"
            checked={result === "fail"}
            onChange={() => setResult("fail")}
          />
          {t("partner.applicants.finalFail")}
        </label>
      </fieldset>
      {result === "fail" ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${uid}-reason`}>
            {t("partner.applicants.finalReason")}
          </Label>
          <select
            id={`${uid}-reason`}
            name="reason"
            defaultValue=""
            className={nativeSelectClass}
          >
            <option value="">{t("partner.applicants.finalReasonNone")}</option>
            {REJECT_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`partner.rejectReason.${r}`)}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </ConfirmDialog>
  );
}

/** 종료 보고 (수료 여부, 정규 전환 여부) */
export function OutcomeForm({
  applicationId,
  completion,
  converted,
}: {
  applicationId: string;
  completion: "completed" | "not_completed" | null;
  converted: boolean | null;
}) {
  const uid = useId();
  return (
    <ActionForm action={reportOutcomeAction} className="gap-2">
      <input type="hidden" name="application_id" value={applicationId} />
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${uid}-c`} className="text-xs">
            {t("partner.applicants.outcomeCompletion")}
          </Label>
          <select
            id={`${uid}-c`}
            name="completion"
            defaultValue={completion ?? "completed"}
            disabled={completion != null}
            className={nativeSelectClass}
          >
            <option value="completed">
              {t("partner.applicants.outcomeCompleted")}
            </option>
            <option value="not_completed">
              {t("partner.applicants.outcomeNotCompleted")}
            </option>
          </select>
          {completion != null ? (
            <input type="hidden" name="completion" value={completion} />
          ) : null}
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${uid}-v`} className="text-xs">
            {t("partner.applicants.outcomeConverted")}
          </Label>
          <select
            id={`${uid}-v`}
            name="converted"
            defaultValue={converted == null ? "" : converted ? "yes" : "no"}
            className={nativeSelectClass}
          >
            <option value="">{t("partner.applicants.outcomeUnknown")}</option>
            <option value="yes">{t("partner.applicants.outcomeYes")}</option>
            <option value="no">{t("partner.applicants.outcomeNo")}</option>
          </select>
        </div>
        <SubmitButton size="sm" variant="outline">
          {t("partner.applicants.outcomeSubmit")}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}

/** 연락처 보기 (누를 때마다 감사 로그) */
export function RevealContact({ applicationId }: { applicationId: string }) {
  const [shown, setShown] = useState<{
    email: string | null;
    phone: string | null;
  } | null>(null);
  if (shown)
    return (
      <span className="text-sm whitespace-nowrap">
        {t("partner.applicants.contactLine", {
          email: shown.email ?? t("partner.common.dash"),
          phone: shown.phone ?? t("partner.common.dash"),
        })}
      </span>
    );
  return (
    <ActionForm
      action={revealContactAction}
      className="flex-row"
      onDone={(r) => setShown(r.data ?? null)}
    >
      <input type="hidden" name="application_id" value={applicationId} />
      <SubmitButton size="sm" variant="outline">
        {t("partner.applicants.revealContact")}
      </SubmitButton>
    </ActionForm>
  );
}

/** 면접 가능 시간 추가 */
export function SlotForm({ postingId }: { postingId: string }) {
  const uid = useId();
  const f = (n: string) => `${uid}-${n}`;
  return (
    <ActionForm action={addSlotAction} resetOnSuccess className="max-w-2xl">
      {(state) => {
        const err = (k: string) =>
          state && !state.ok ? state.fieldErrors?.[k] : undefined;
        return (
          <>
            <input type="hidden" name="posting_id" value={postingId} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("starts_at")}>
                  {t("partner.interviews.startsAt")}
                </Label>
                <Input
                  id={f("starts_at")}
                  name="starts_at"
                  type="datetime-local"
                  required
                  aria-invalid={!!err("starts_at")}
                />
                <FieldErrorText id={f("s-err")} message={err("starts_at")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("minutes")}>
                  {t("partner.interviews.minutes")}
                </Label>
                <Input
                  id={f("minutes")}
                  name="minutes"
                  type="number"
                  inputMode="numeric"
                  min={10}
                  max={480}
                  step={5}
                  defaultValue={30}
                  required
                  aria-invalid={!!err("minutes")}
                />
                <FieldErrorText id={f("m-err")} message={err("minutes")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("place")}>
                  {t("partner.interviews.place")}
                </Label>
                <Input
                  id={f("place")}
                  name="place"
                  required
                  maxLength={200}
                  aria-invalid={!!err("place")}
                />
                <FieldErrorText id={f("p-err")} message={err("place")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("capacity")}>
                  {t("partner.interviews.capacity")}
                </Label>
                <Input
                  id={f("capacity")}
                  name="capacity"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={20}
                  defaultValue={1}
                  aria-invalid={!!err("capacity")}
                />
                <FieldErrorText id={f("c-err")} message={err("capacity")} />
              </div>
            </div>
            <div>
              <SubmitButton pendingLabel={t("partner.interviews.adding")}>
                {t("partner.interviews.add")}
              </SubmitButton>
            </div>
          </>
        );
      }}
    </ActionForm>
  );
}

export function DeleteSlotButton({
  slotId,
  label,
}: {
  slotId: string;
  label: string;
}) {
  return (
    <ActionForm action={deleteSlotAction} className="flex-row">
      <input type="hidden" name="slot_id" value={slotId} />
      <SubmitButton size="sm" variant="outline">
        <span aria-hidden>{t("partner.interviews.delete")}</span>
        <span className="sr-only">
          {t("partner.interviews.delete")} {label}
        </span>
      </SubmitButton>
    </ActionForm>
  );
}

export function RequestChoiceButton({
  postingId,
  disabled,
}: {
  postingId: string;
  disabled: boolean;
}) {
  return (
    <ActionForm action={requestChoiceAction} className="flex-row">
      <input type="hidden" name="posting_id" value={postingId} />
      <SubmitButton disabled={disabled}>
        {t("partner.interviews.requestButton")}
      </SubmitButton>
    </ActionForm>
  );
}

/** 공고 고르기 (지원자·면접 화면 위). 링크 대신 select를 쓰면 공고가 많아도 한 줄이다 */
export function PostingPicker({
  basePath,
  options,
  current,
}: {
  basePath: string;
  options: { id: string; label: string }[];
  current: string | null;
}) {
  const uid = useId();
  return (
    <form
      action={basePath}
      method="get"
      className="flex flex-wrap items-end gap-2"
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${uid}-posting`}>
          {t("partner.common.choosePosting")}
        </Label>
        <select
          id={`${uid}-posting`}
          name="posting"
          defaultValue={current ?? ""}
          className={nativeSelectClass}
        >
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" variant="outline" size="sm">
        {t("partner.common.choosePosting")}
      </Button>
    </form>
  );
}
