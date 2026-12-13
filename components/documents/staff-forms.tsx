"use client";

/**
 * 상담사·관리자 화면의 X6 폼: 첨삭 맡기·배정·회신, 서류형 프로그램 표시, 모의면접 평가표.
 * 모두 서버 액션(app/(staff)/staff/reviews/actions.ts)을 부르고, 같은 요청을 다시 보내도 결과가 같다.
 */
import { useId } from "react";
import {
  assignReviewAction,
  claimReviewAction,
  replyReviewAction,
  saveInterviewEvalAction,
  setResumeRequiredAction,
} from "@/app/(staff)/staff/reviews/actions";
import {
  ActionForm,
  FieldErrorText,
  SubmitButton,
} from "@/components/staff-ops/action-form";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  EVAL_KEYS,
  REVIEW_LIMITS,
  type InterviewEval,
  type Paragraph,
} from "@/lib/documents";
import { paragraphLabel } from "@/lib/documents/labels";
import { t } from "@/lib/i18n";

export function ClaimReviewButton({ id }: { id: string }) {
  return (
    <ActionForm
      action={claimReviewAction}
      aria-label={t("staff.documents.queue.claim")}
    >
      <input type="hidden" name="id" value={id} />
      <SubmitButton
        size="sm"
        pendingLabel={t("staff.documents.common.working")}
      >
        {t("staff.documents.queue.claim")}
      </SubmitButton>
    </ActionForm>
  );
}

export function AssignReviewForm({
  id,
  current,
  counselors,
}: {
  id: string;
  current: string | null;
  counselors: { id: string; name: string }[];
}) {
  const uid = useId();
  return (
    <ActionForm
      action={assignReviewAction}
      aria-label={t("staff.documents.detail.assignTitle")}
      className="flex-row flex-wrap items-end"
    >
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${uid}-c`}>
          {t("staff.documents.detail.assignTitle")}
        </Label>
        <select
          id={`${uid}-c`}
          name="counselorId"
          defaultValue={current ?? ""}
          className={nativeSelectClass}
        >
          <option value="">
            {t("staff.documents.detail.unassignedOption")}
          </option>
          {counselors.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <SubmitButton
        size="sm"
        pendingLabel={t("staff.documents.common.working")}
      >
        {t("staff.documents.detail.assign")}
      </SubmitButton>
    </ActionForm>
  );
}

/** 문단마다 코멘트 칸 + 총평 (설계서 "문단별 코멘트와 총평") */
export function ReviewReplyForm({
  id,
  paragraphs,
}: {
  id: string;
  paragraphs: Paragraph[];
}) {
  const uid = useId();
  return (
    <ActionForm
      action={replyReviewAction}
      aria-label={t("staff.documents.detail.replyTitle")}
    >
      {(state) => {
        const err = state && !state.ok ? state.fieldErrors?.summary : undefined;
        return (
          <>
            <input type="hidden" name="id" value={id} />
            <input
              type="hidden"
              name="paragraphCount"
              value={paragraphs.length}
            />
            <ol className="flex flex-col gap-3">
              {paragraphs.map((p, i) => (
                <li
                  key={i}
                  className="flex flex-col gap-1.5 rounded-lg border p-3"
                >
                  <span className="text-xs font-medium text-muted-foreground">
                    {paragraphLabel(p)}
                  </span>
                  <p className="text-sm whitespace-pre-wrap">{p.text}</p>
                  <Label htmlFor={`${uid}-c${i}`} className="text-xs">
                    {t("staff.documents.detail.commentFor", {
                      where: paragraphLabel(p),
                    })}
                  </Label>
                  <Textarea
                    id={`${uid}-c${i}`}
                    name={`comment-${i}`}
                    rows={2}
                    maxLength={REVIEW_LIMITS.comment}
                  />
                </li>
              ))}
            </ol>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-summary`}>
                {t("staff.documents.detail.summary")}
              </Label>
              <Textarea
                id={`${uid}-summary`}
                name="summary"
                rows={5}
                required
                maxLength={REVIEW_LIMITS.summary}
                aria-invalid={!!err}
                aria-describedby={err ? `${uid}-summary-err` : undefined}
              />
              <FieldErrorText id={`${uid}-summary-err`} message={err} />
            </div>
            <p className="text-xs text-muted-foreground">
              {t("staff.documents.detail.replyHint")}
            </p>
            <SubmitButton
              className="w-fit"
              pendingLabel={t("staff.documents.common.working")}
            >
              {t("staff.documents.detail.reply")}
            </SubmitButton>
          </>
        );
      }}
    </ActionForm>
  );
}

export function ResumeRequiredToggle({
  programId,
  required,
}: {
  programId: string;
  required: boolean;
}) {
  return (
    <ActionForm
      action={setResumeRequiredAction}
      aria-label={t("staff.documents.programs.toggle")}
    >
      <input type="hidden" name="programId" value={programId} />
      <input
        type="hidden"
        name="required"
        value={required ? "false" : "true"}
      />
      <SubmitButton
        size="sm"
        variant={required ? "outline" : "secondary"}
        pendingLabel={t("staff.documents.common.working")}
      >
        {required
          ? t("staff.documents.programs.turnOff")
          : t("staff.documents.programs.turnOn")}
      </SubmitButton>
    </ActionForm>
  );
}

/** 상담사 모의면접 평가표 (태도·내용·전달 각 5점 + 코멘트) — 상담 기록 화면 */
export function InterviewEvalForm({
  sessionId,
  current,
}: {
  sessionId: string;
  current: InterviewEval | null;
}) {
  const uid = useId();
  return (
    <ActionForm
      action={saveInterviewEvalAction}
      aria-label={t("staff.documents.eval.title")}
    >
      <input type="hidden" name="sessionId" value={sessionId} />
      <div className="grid gap-3 sm:grid-cols-3">
        {EVAL_KEYS.map((k) => (
          <div key={k} className="flex flex-col gap-1.5">
            <Label htmlFor={`${uid}-${k}`}>
              {t(`staff.documents.eval.${k}`)}
            </Label>
            <select
              id={`${uid}-${k}`}
              name={k}
              required
              defaultValue={current ? String(current[k]) : ""}
              className={nativeSelectClass}
            >
              <option value="" disabled>
                {t("staff.documents.eval.choose")}
              </option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {t("staff.documents.eval.point", { n })}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${uid}-comment`}>
          {t("staff.documents.eval.comment")}
        </Label>
        <Textarea
          id={`${uid}-comment`}
          name="comment"
          rows={3}
          maxLength={1000}
          defaultValue={current?.comment ?? ""}
        />
      </div>
      <SubmitButton
        className="w-fit"
        pendingLabel={t("staff.documents.common.working")}
      >
        {t("staff.documents.eval.save")}
      </SubmitButton>
    </ActionForm>
  );
}
