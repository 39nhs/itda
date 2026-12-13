"use client";

/** 질문 은행 질문 하나 등록·수정 (관리자) */
import { useId } from "react";
import { saveQuestionAction } from "@/app/(staff)/staff/interview-bank/actions";
import {
  ActionForm,
  FieldErrorText,
  SubmitButton,
} from "@/components/staff-ops/action-form";
import { checkboxClass } from "@/components/staff-ops/ui";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { t } from "@/lib/i18n";

export function QuestionForm({
  id,
  category,
  text,
  active,
  sort,
  isNew,
}: {
  id: string;
  category: string;
  text: string;
  active: boolean;
  sort: number;
  isNew: boolean;
}) {
  const uid = useId();
  return (
    <ActionForm
      action={saveQuestionAction}
      resetOnSuccess={isNew}
      aria-label={isNew ? t("staff.documents.bank.newTitle") : text}
      className="rounded-lg border p-3"
    >
      {(state) => {
        const err = state && !state.ok ? state.fieldErrors?.text : undefined;
        return (
          <>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="category" value={category} />
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-text`} className={isNew ? "" : "sr-only"}>
                {t("staff.documents.bank.text")}
              </Label>
              <Input
                id={`${uid}-text`}
                name="text"
                defaultValue={text}
                required
                minLength={5}
                maxLength={300}
                aria-invalid={!!err}
                aria-describedby={err ? `${uid}-err` : undefined}
              />
              <FieldErrorText id={`${uid}-err`} message={err} />
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <Label htmlFor={`${uid}-sort`} className="text-xs">
                  {t("staff.documents.bank.sort")}
                </Label>
                <Input
                  id={`${uid}-sort`}
                  name="sort"
                  type="number"
                  min={0}
                  max={9999}
                  defaultValue={sort}
                  className="h-8 w-20"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  id={`${uid}-active`}
                  name="active"
                  type="checkbox"
                  defaultChecked={active}
                  className={checkboxClass}
                />
                <Label htmlFor={`${uid}-active`} className="text-xs">
                  {t("staff.documents.bank.active")}
                </Label>
              </div>
              <SubmitButton
                size="sm"
                pendingLabel={t("staff.documents.common.working")}
              >
                {isNew
                  ? t("staff.documents.bank.add")
                  : t("staff.documents.bank.save")}
              </SubmitButton>
            </div>
          </>
        );
      }}
    </ActionForm>
  );
}
