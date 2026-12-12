"use client";

/**
 * 외부 지원사업 등록·수정 폼과 "확인 완료" 버튼.
 * 새 제도는 서버가 화면을 그릴 때 id를 미리 만들어 보낸다 (같은 폼을 두 번 보내도 한 행 — upsert_policy 멱등).
 * 저장하면 서버 액션의 refresh()로 새 id가 내려와 폼이 비워진다.
 */
import Link from "next/link";
import { useId } from "react";
import {
  ActionForm,
  FieldErrorText,
  SubmitButton,
} from "@/components/staff-ops/action-form";
import { checkboxClass, nativeSelectClass } from "@/components/staff-ops/ui";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DESIRED_REGION } from "@/lib/codes";
import { t } from "@/lib/i18n";
import {
  GUIDE_MODES,
  MAX_POLICY_QUESTIONS,
  POLICY_REGIONS,
  type PolicyRow,
} from "@/lib/policies";
import { markPolicyCheckedAction, savePolicyAction } from "./actions";

export function PolicyForm({
  policy,
  newId,
  today,
}: {
  policy: PolicyRow | null;
  /** 새 제도용 id (서버가 만듦) */
  newId: string;
  today: string;
}) {
  const uid = useId();
  const id = policy?.id ?? newId;
  const f = (name: string) => `${uid}-${name}`;

  return (
    <ActionForm
      key={id}
      action={savePolicyAction}
      resetOnSuccess={!policy}
      aria-label={
        policy
          ? t("staff.policies.editTitle", { name: policy.name })
          : t("staff.policies.createTitle")
      }
      className="max-w-3xl"
    >
      {(state) => {
        const err = (k: string) =>
          state && !state.ok ? state.fieldErrors?.[k] : undefined;
        return (
          <>
            <input type="hidden" name="id" value={id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("name")}>
                  {t("staff.policies.form.name")}
                </Label>
                <Input
                  id={f("name")}
                  name="name"
                  required
                  maxLength={100}
                  defaultValue={policy?.name ?? ""}
                  aria-invalid={!!err("name")}
                  aria-describedby={err("name") ? f("name-err") : undefined}
                />
                <FieldErrorText id={f("name-err")} message={err("name")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("agency")}>
                  {t("staff.policies.form.agency")}
                </Label>
                <Input
                  id={f("agency")}
                  name="agency"
                  required
                  maxLength={100}
                  defaultValue={policy?.agency ?? ""}
                  aria-invalid={!!err("agency")}
                  aria-describedby={err("agency") ? f("agency-err") : undefined}
                />
                <FieldErrorText id={f("agency-err")} message={err("agency")} />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={f("mode")}>
                {t("staff.policies.form.guideMode")}
              </Label>
              <select
                id={f("mode")}
                name="guide_mode"
                defaultValue={policy?.guide_mode ?? "region_list"}
                className={nativeSelectClass}
              >
                {GUIDE_MODES.map((m) => (
                  <option key={m} value={m}>
                    {t(`staff.policies.modes.${m}`)}
                  </option>
                ))}
              </select>
            </div>

            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 text-sm font-medium">
                {t("staff.policies.form.regions")}
              </legend>
              <div className="flex flex-wrap gap-4">
                {POLICY_REGIONS.map((r) => (
                  <label key={r} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="regions"
                      value={r}
                      defaultChecked={policy?.regions.includes(r) ?? false}
                      className={checkboxClass}
                    />
                    {DESIRED_REGION.label(r)}
                  </label>
                ))}
              </div>
              <FieldErrorText id={f("regions-err")} message={err("regions")} />
            </fieldset>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">
                {t("staff.policies.form.questions")}
              </legend>
              {Array.from({ length: MAX_POLICY_QUESTIONS }, (_, i) => {
                const q = policy?.questions[i];
                return (
                  <div key={i} className="flex flex-wrap items-end gap-2">
                    <div className="flex min-w-64 flex-1 flex-col gap-1">
                      <Label htmlFor={f(`q${i}`)} className="text-xs">
                        {t("staff.policies.form.questionText", { n: i + 1 })}
                      </Label>
                      <Input
                        id={f(`q${i}`)}
                        name={`question_text_${i}`}
                        maxLength={200}
                        defaultValue={q?.text ?? ""}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={f(`e${i}`)} className="text-xs">
                        {t("staff.policies.form.expect")}
                      </Label>
                      <select
                        id={f(`e${i}`)}
                        name={`question_expect_${i}`}
                        defaultValue={q?.expect ?? "yes"}
                        className={nativeSelectClass}
                      >
                        <option value="yes">
                          {t("staff.policies.form.expectYes")}
                        </option>
                        <option value="no">
                          {t("staff.policies.form.expectNo")}
                        </option>
                      </select>
                    </div>
                  </div>
                );
              })}
              <FieldErrorText
                id={f("questions-err")}
                message={err("questions")}
              />
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={f("details")}>
                {t("staff.policies.form.details")}
              </Label>
              <Textarea
                id={f("details")}
                name="details"
                rows={4}
                maxLength={2000}
                defaultValue={policy?.details ?? ""}
              />
              <FieldErrorText id={f("details-err")} message={err("details")} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("checked")}>
                  {t("staff.policies.form.lastChecked")}
                </Label>
                <Input
                  id={f("checked")}
                  name="last_checked_at"
                  type="date"
                  required
                  max={today}
                  defaultValue={policy?.last_checked_at ?? today}
                  aria-invalid={!!err("last_checked_at")}
                />
                <FieldErrorText
                  id={f("checked-err")}
                  message={err("last_checked_at")}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("url")}>
                  {t("staff.policies.form.officialUrl")}
                </Label>
                <Input
                  id={f("url")}
                  name="official_url"
                  type="url"
                  required
                  maxLength={500}
                  placeholder="https://"
                  defaultValue={policy?.official_url ?? ""}
                  aria-invalid={!!err("official_url")}
                />
                <FieldErrorText
                  id={f("url-err")}
                  message={err("official_url")}
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input type="hidden" name="active" value="false" />
              <input
                type="checkbox"
                name="active"
                value="true"
                defaultChecked={policy?.active ?? true}
                className={checkboxClass}
              />
              {t("staff.policies.form.active")}
            </label>

            <div className="flex flex-wrap items-center gap-3">
              <SubmitButton pendingLabel={t("staff.policies.form.saving")}>
                {t("staff.policies.form.save")}
              </SubmitButton>
              {policy ? (
                <Link
                  href="/staff/policies"
                  className="text-sm text-muted-foreground underline-offset-4 hover:underline"
                >
                  {t("staff.policies.cancelEdit")}
                </Link>
              ) : null}
            </div>
          </>
        );
      }}
    </ActionForm>
  );
}

export function MarkCheckedButton({ id, name }: { id: string; name: string }) {
  return (
    <ActionForm action={markPolicyCheckedAction} className="flex-row">
      <input type="hidden" name="id" value={id} />
      <SubmitButton size="sm" variant="outline">
        <span aria-hidden>{t("staff.policies.markChecked")}</span>
        <span className="sr-only">
          {t("staff.policies.markChecked")} {name}
        </span>
      </SubmitButton>
    </ActionForm>
  );
}
