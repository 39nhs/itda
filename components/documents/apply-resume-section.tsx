import Link from "next/link";
import { ApplyResumeAttach } from "@/components/documents/apply-resume-attach";
import { getApplyResumeOptions } from "@/lib/data/documents";
import { t } from "@/lib/i18n";

/**
 * 신청 화면에 붙는 "이력서 첨부" (확장 X6, 설계서 "신청서 첨부: 프로그램 신청 시 저장된 버전 선택, 서류형 프로그램만 필수").
 * 담은 프로그램 중 신청 마감 전인 것만 보여 준다. 서류형(resume_required)은 붙여야 신청된다(DB 트리거 resume_required).
 * <Suspense> 안에서 쓴다 (cookies).
 */
export async function ApplyResumeSection({
  userId,
  preselectId,
}: {
  userId: string;
  preselectId: string | null;
}) {
  let data: Awaited<ReturnType<typeof getApplyResumeOptions>>;
  try {
    data = await getApplyResumeOptions(userId, preselectId);
  } catch {
    return null;
  }
  if (data.programs.length === 0) return null;
  const anyRequired = data.programs.some((p) => p.resume_required);
  return (
    <section
      aria-labelledby="apply-resume"
      className="flex flex-col gap-3 rounded-xl border p-4"
    >
      <h2 id="apply-resume" className="text-lg font-semibold">
        {t("graduate.documents.apply.title")}
      </h2>
      <p className="text-sm text-muted-foreground">
        {anyRequired
          ? t("graduate.documents.apply.leadRequired")
          : t("graduate.documents.apply.lead")}
      </p>
      {data.resumes.length === 0 ? (
        <p className="text-sm">
          {t("graduate.documents.apply.noResume")}{" "}
          <Link
            href="/documents"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("graduate.documents.apply.makeResume")}
          </Link>
        </p>
      ) : (
        <ApplyResumeAttach
          programs={data.programs}
          resumes={data.resumes}
          attachments={data.attachments}
        />
      )}
    </section>
  );
}
