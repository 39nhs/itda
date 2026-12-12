import { Suspense } from "react";
import { INTERVIEW_QUESTION_COUNT } from "@/lib/ai/ext-prompts";
import { loadAiExtQuota } from "@/lib/data/ext-ai";
import { t } from "@/lib/i18n";
import { InterviewQuestionsPanel } from "./interview-questions-panel";

/**
 * 프로그램 상세(졸업생)의 "면접 예상 질문" (확장 X13). 프로그램 상세 화면에 한 줄로 넣는다.
 * 기능 스위치 ai_interview_questions가 꺼져 있으면 그리지 않는다. 하루 한도는 버튼 옆에 보여 준다.
 */
export function InterviewQuestions({ programId }: { programId: string }) {
  return (
    <Suspense fallback={null}>
      <Content programId={programId} />
    </Suspense>
  );
}

async function Content({ programId }: { programId: string }) {
  const quota = await loadAiExtQuota("interview_questions");
  if (!quota?.enabled) return null;
  return (
    <section aria-labelledby="interview-title" className="flex flex-col gap-2">
      <h2 id="interview-title" className="text-base font-semibold">
        {t("graduate.ai.interview.title")}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t("graduate.ai.interview.lead", { count: INTERVIEW_QUESTION_COUNT })}
      </p>
      <InterviewQuestionsPanel
        programId={programId}
        initialRemaining={quota.remaining}
      />
    </section>
  );
}
