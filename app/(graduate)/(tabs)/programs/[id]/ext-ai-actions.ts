"use server";

/**
 * 면접 예상 질문 서버 액션 (확장 X13, 졸업생). 저장하지 않는다.
 * 기능 스위치 ai_interview_questions, 하루 한도 ai.interview_questions_daily_limit.
 */
import { getCurrentUser } from "@/lib/auth";
import { runReserved, type ReserveErrorCode } from "@/lib/ai/ext-quota";
import {
  pickInterviewJobs,
  writeInterviewQuestions,
} from "@/lib/ai/interview-questions";
import { PROGRAM_TYPE } from "@/lib/codes";
import { reservationRpc } from "@/lib/data/ext-ai";
import { t, type MessageKey } from "@/lib/i18n";
import { isUuid } from "@/lib/security/validation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type InterviewQuestionsState =
  | {
      status: "ok";
      questions: { question: string; points: string[] }[];
      remaining: number;
    }
  | { status: "error"; message: string; showPractice: boolean };

const errorState = (code: ReserveErrorCode): InterviewQuestionsState => ({
  status: "error",
  message: t(`graduate.ai.common.errors.${code}` as MessageKey),
  showPractice: false,
});

const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

export async function interviewQuestionsAction(
  programId: string,
): Promise<InterviewQuestionsState> {
  if (!isSupabaseConfigured()) return errorState("unknown");
  const user = await getCurrentUser();
  if (!user || !user.isActive) return errorState("not_authenticated");
  if (user.role !== "graduate") return errorState("forbidden");
  if (!isUuid(programId)) return errorState("unknown");

  const supabase = await createServerSupabaseClient();
  const [programRes, checkinRes, gradRes] = await Promise.all([
    supabase
      .from("programs")
      .select("id, title, type, org_name, description, job_tags")
      .eq("id", programId)
      .maybeSingle(),
    supabase
      .from("checkins")
      .select("desired_jobs")
      .eq("graduate_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1),
    supabase
      .from("graduates")
      .select("student_no")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);
  const program = programRes.data as Record<string, unknown> | null;
  if (!program) return errorState("unknown");
  const latest = ((checkinRes.data ?? []) as Record<string, unknown>[])[0];
  const studentNo = (gradRes.data as { student_no?: unknown } | null)
    ?.student_no;

  const jobs = pickInterviewJobs(
    strArr(latest?.desired_jobs),
    strArr(program.job_tags),
  );

  const r = await runReserved(
    reservationRpc(supabase),
    "interview_questions",
    (deps) =>
      writeInterviewQuestions(
        {
          jobs,
          programTitle: String(program.title ?? ""),
          programType: PROGRAM_TYPE.label(String(program.type)) ?? "",
          orgName:
            typeof program.org_name === "string" ? program.org_name : null,
          description:
            typeof program.description === "string" ? program.description : "",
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
  if (!r.result.aiGenerated) {
    return {
      status: "error",
      message: t("graduate.ai.interview.failed"),
      showPractice: true,
    };
  }
  return {
    status: "ok",
    questions: r.result.questions,
    remaining: r.remaining,
  };
}
