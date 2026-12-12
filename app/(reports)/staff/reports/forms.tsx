"use client";

/** 학과 리포트 화면의 입력 폼 (확장 X5). 서버 액션은 ./actions.ts */
import { useCallback } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { ITEM_REGION } from "@/lib/codes";
import { t } from "@/lib/i18n";
import type { ActionResult } from "@/lib/staff-ops/errors";
import {
  exportEmploymentStatsAction,
  regenerateReportsAction,
  reviewRecommendationAction,
  submitRecommendationAction,
  upsertProfessorAction,
  type EmploymentExport,
} from "./actions";

function Field({
  id,
  label,
  hint,
  required,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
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
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** 추천 요청 입력 (교수) */
export function RecommendForm({
  depts,
  defaultDept,
}: {
  depts: string[];
  defaultDept: string | null;
}) {
  const r = "staff.reports.recommend" as const;
  return (
    <ActionForm
      action={submitRecommendationAction}
      resetOnSuccess
      className="max-w-2xl"
      aria-label={t(`${r}.title`)}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="rec-dept" label={t(`${r}.dept`)} required>
          <select
            id="rec-dept"
            name="dept"
            className={nativeSelectClass}
            defaultValue={defaultDept ?? depts[0]}
            required
          >
            {depts.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </Field>
        <Field id="rec-region" label={t(`${r}.region`)}>
          <select
            id="rec-region"
            name="region"
            className={nativeSelectClass}
            defaultValue=""
          >
            <option value="">{t(`${r}.regionNone`)}</option>
            {ITEM_REGION.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field id="rec-company" label={t(`${r}.company`)} required>
          <Input id="rec-company" name="company" maxLength={100} required />
        </Field>
        <Field id="rec-title" label={t(`${r}.jobTitle`)} required>
          <Input id="rec-title" name="title" maxLength={100} required />
        </Field>
        <Field id="rec-url" label={t(`${r}.sourceUrl`)}>
          <Input
            id="rec-url"
            name="source_url"
            type="url"
            maxLength={500}
            placeholder="https://"
          />
        </Field>
        <Field id="rec-deadline" label={t(`${r}.deadline`)}>
          <Input id="rec-deadline" name="deadline" type="date" />
        </Field>
      </div>
      <Field id="rec-tags" label={t(`${r}.tags`)} hint={t(`${r}.tagsHint`)}>
        <Input id="rec-tags" name="tags" aria-describedby="rec-tags-hint" />
      </Field>
      <Field id="rec-note" label={t(`${r}.note`)} hint={t(`${r}.noteHint`)}>
        <Textarea
          id="rec-note"
          name="note"
          maxLength={500}
          aria-describedby="rec-note-hint"
        />
      </Field>
      <div>
        <SubmitButton pendingLabel={t(`${r}.pending`)}>
          {t(`${r}.submit`)}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}

/** 추천 요청 검토 (관리자): 승인 버튼과 반려(사유) */
export function ReviewForm({ id }: { id: string }) {
  const r = "staff.reports.recommend" as const;
  return (
    <div className="flex flex-col gap-2">
      <ActionForm action={reviewRecommendationAction}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="decision" value="approved" />
        <div>
          <SubmitButton size="sm">{t(`${r}.approve`)}</SubmitButton>
        </div>
      </ActionForm>
      <ActionForm action={reviewRecommendationAction} resetOnSuccess>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="decision" value="rejected" />
        <Label htmlFor={`reject-${id}`} className="sr-only">
          {t(`${r}.reasonLabel`)}
        </Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id={`reject-${id}`}
            name="reason"
            maxLength={500}
            placeholder={t(`${r}.reasonPlaceholder`)}
            className="min-w-48 flex-1"
          />
          <SubmitButton size="sm" variant="outline">
            {t(`${r}.reject`)}
          </SubmitButton>
        </div>
      </ActionForm>
    </div>
  );
}

/** 교수 계정·학과 지정 (관리자) */
export function ProfessorForm() {
  const p = "staff.reports.professors" as const;
  return (
    <ActionForm
      action={upsertProfessorAction}
      resetOnSuccess
      className="max-w-2xl"
      aria-label={t(`${p}.title`)}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="prof-email" label={t(`${p}.email`)} required>
          <Input
            id="prof-email"
            name="email"
            type="email"
            maxLength={254}
            required
          />
        </Field>
        <Field
          id="prof-depts"
          label={t(`${p}.depts`)}
          hint={t(`${p}.deptsHint`)}
        >
          <Input
            id="prof-depts"
            name="depts"
            aria-describedby="prof-depts-hint"
          />
        </Field>
      </div>
      <div>
        <SubmitButton pendingLabel={t(`${p}.pending`)}>
          {t(`${p}.submit`)}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}

/** 지난달 리포트 다시 만들기 (관리자) */
export function RegenerateForm() {
  return (
    <ActionForm action={regenerateReportsAction}>
      <div>
        <SubmitButton
          variant="outline"
          pendingLabel={t("staff.reports.regenerate.pending")}
        >
          {t("staff.reports.regenerate.submit")}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}

/** 취업통계 대응 CSV 내려받기 (관리자). 서버 액션이 만든 CSV를 브라우저에서 파일로 저장한다. */
export function EmploymentExportForm({
  fromDate,
  toDate,
}: {
  fromDate: string;
  toDate: string;
}) {
  const e = "staff.reports.employmentExport" as const;
  const onDone = useCallback(
    (result: ActionResult<EmploymentExport> & { ok: true }) => {
      const file = result.data;
      if (!file) return;
      const blob = new Blob([file.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [],
  );
  return (
    <ActionForm
      action={exportEmploymentStatsAction}
      onDone={onDone}
      resetOnSuccess
      className="max-w-xl"
      aria-label={t(`${e}.title`)}
    >
      <div className="flex flex-wrap gap-3">
        <Field id="emp-from" label={t(`${e}.from`)}>
          <Input
            id="emp-from"
            name="from"
            type="date"
            defaultValue={fromDate}
            className="w-40"
          />
        </Field>
        <Field id="emp-to" label={t(`${e}.to`)}>
          <Input
            id="emp-to"
            name="to"
            type="date"
            defaultValue={toDate}
            className="w-40"
          />
        </Field>
      </div>
      <Field id="emp-reason" label={t(`${e}.reason`)} required>
        <Textarea
          id="emp-reason"
          name="reason"
          required
          minLength={2}
          maxLength={200}
          placeholder={t(`${e}.reasonPlaceholder`)}
        />
      </Field>
      <div>
        <SubmitButton pendingLabel={t(`${e}.pending`)}>
          {t(`${e}.submit`)}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
