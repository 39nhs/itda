"use server";

/**
 * 자주 묻는 질문 도우미 서버 액션 (확장 X13). 로그인한 사용자만(한도를 사용자별로 세기 때문).
 * 설계서 FAQ 목록만 근거로 답하고, 목록 밖이거나 실패하면 상담 예약을 안내한다.
 * 기능 스위치 ai_faq_assistant, 하루 한도 ai.faq_assistant_daily_limit.
 */
import { getCurrentUser } from "@/lib/auth";
import { answerFaqQuestion, FAQ_QUESTION_MAX } from "@/lib/ai/faq-assistant";
import { runReserved, type ReserveErrorCode } from "@/lib/ai/ext-quota";
import { reservationRpc } from "@/lib/data/ext-ai";
import { getRuleNumbers } from "@/lib/data/support";
import { t, type MessageKey } from "@/lib/i18n";
import { buildFaqItems } from "@/lib/support/faq";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type FaqAssistantState =
  | {
      status: "answer";
      answer: string;
      sources: { id: string; question: string }[];
      remaining: number;
    }
  | { status: "counsel"; remaining: number }
  | { status: "error"; message: string };

const errorState = (code: ReserveErrorCode): FaqAssistantState => ({
  status: "error",
  message: t(`graduate.ai.common.errors.${code}` as MessageKey),
});

export async function faqAssistantAction(
  question: string,
): Promise<FaqAssistantState> {
  if (!isSupabaseConfigured()) return errorState("unknown");
  const user = await getCurrentUser();
  if (!user || !user.isActive) return errorState("not_authenticated");

  const q = String(question ?? "").trim();
  if (!q) return { status: "error", message: t("graduate.ai.faq.empty") };
  if (q.length > FAQ_QUESTION_MAX) {
    return {
      status: "error",
      message: t("graduate.ai.faq.tooLong", { max: FAQ_QUESTION_MAX }),
    };
  }

  const supabase = await createServerSupabaseClient();
  const [rules, gradRes] = await Promise.all([
    getRuleNumbers(),
    supabase
      .from("graduates")
      .select("student_no")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);
  const faq = buildFaqItems(rules).map(({ id, question, answer }) => ({
    id,
    question,
    answer,
  }));
  const studentNo = (gradRes.data as { student_no?: unknown } | null)
    ?.student_no;

  const r = await runReserved(
    reservationRpc(supabase),
    "faq_assistant",
    (deps) =>
      answerFaqQuestion(
        {
          question: q,
          faq,
          userId: user.id,
          pii: {
            graduateName: user.name ?? undefined,
            studentIds: typeof studentNo === "string" ? [studentNo] : [],
          },
        },
        deps,
      ),
  );
  if (!r.ok) return errorState(r.code);
  if (r.result.kind === "counsel")
    return { status: "counsel", remaining: r.remaining };
  return {
    status: "answer",
    answer: r.result.answer,
    sources: r.result.sources.map((s) => ({ id: s.id, question: s.question })),
    remaining: r.remaining,
  };
}
