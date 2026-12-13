import { InterviewEvalForm } from "@/components/documents/staff-forms";
import { Section } from "@/components/staff-core/ui";
import { getInterviewEval } from "@/lib/data/documents";
import { EVAL_KEYS } from "@/lib/documents";
import { formatKstShort } from "@/lib/datetime";
import { t } from "@/lib/i18n";

/**
 * 상담 기록 화면의 상담사 모의면접 평가표 (확장 X6, 설계서 "평가표(태도·내용·전달 각 5점)와 코멘트, 상담 기록에 저장").
 * 상담 유형이 모의면접일 때만 보인다. 담당 상담사만 고친다(나머지는 읽기만). <Suspense> 안에서 쓴다.
 */
export async function InterviewEvalSection({
  sessionId,
  canEdit,
  className,
}: {
  sessionId: string;
  canEdit: boolean;
  className?: string;
}) {
  let data: Awaited<ReturnType<typeof getInterviewEval>>;
  try {
    data = await getInterviewEval(sessionId);
  } catch {
    return null;
  }
  if (!data || data.kind !== "mock_interview") return null;
  const ev = data.eval;
  return (
    <Section
      id="interview-eval"
      title={t("staff.documents.eval.title")}
      description={t("staff.documents.eval.lead")}
      className={className}
    >
      {canEdit ? (
        <InterviewEvalForm sessionId={sessionId} current={ev} />
      ) : ev ? (
        <p className="text-sm">
          {EVAL_KEYS.map(
            (k) => `${t(`staff.documents.eval.${k}`)} ${ev[k]}`,
          ).join(" · ")}
          {ev.comment ? (
            <span className="mt-1 block whitespace-pre-wrap">{ev.comment}</span>
          ) : null}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("staff.documents.eval.none")}
        </p>
      )}
      {ev?.saved_at ? (
        <p className="text-xs text-muted-foreground">
          {t("staff.documents.eval.savedAt", {
            at: formatKstShort(ev.saved_at),
          })}
        </p>
      ) : null}
    </Section>
  );
}
