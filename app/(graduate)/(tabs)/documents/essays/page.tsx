import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { Suspense } from "react";
import { EssayEditor } from "@/components/documents/essay-editor";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { requireRole } from "@/lib/auth";
import { getDocumentsOverview, listMyEssays } from "@/lib/data/documents";
import { formatKstShort } from "@/lib/datetime";
import { questionTypeLabel } from "@/lib/documents/labels";
import { t } from "@/lib/i18n";

const title = t("graduate.documents.essays.pageTitle");

export const metadata: Metadata = { title };

/** 자기소개서 보관 (확장 X6): 회사·문항 유형별 문항과 답변, 문항당 최대 2,000자, AI 1차 점검 */
export default function EssaysPage() {
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/documents"
        className="w-fit text-sm text-primary underline-offset-4 hover:underline"
      >
        {t("graduate.documents.common.back")}
      </Link>
      <SupportPageHeader
        title={title}
        intro={t("graduate.documents.essays.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={3} />}>
        <EssaysContent />
      </Suspense>
    </div>
  );
}

async function EssaysContent() {
  await connection();
  const user = await requireRole(["graduate"], "/documents/essays");
  let essays: Awaited<ReturnType<typeof listMyEssays>>;
  let overview: Awaited<ReturnType<typeof getDocumentsOverview>>;
  try {
    [essays, overview] = await Promise.all([
      listMyEssays(user.id),
      getDocumentsOverview(),
    ]);
  } catch {
    return (
      <SupportLoadError messageKey="graduate.documents.common.loadError" />
    );
  }
  const ai = {
    limit: overview.ai_check_limit,
    used: overview.ai_check_used,
    enabled: overview.ai_enabled,
  };
  const newId = randomUUID();

  return (
    <>
      <SupportSection
        id="essay-new"
        title={t("graduate.documents.essays.newTitle")}
      >
        <EssayEditor
          key={newId}
          exists={false}
          maxChars={overview.essay_answer_max}
          ai={ai}
          essay={{
            id: newId,
            company: "",
            questionType: "motivation",
            question: "",
            answer: "",
          }}
        />
      </SupportSection>
      <SupportSection
        id="essay-list"
        title={t("graduate.documents.essays.listTitle", {
          count: essays.length,
        })}
      >
        {essays.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("graduate.documents.essays.none")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {essays.map((e) => (
              <li key={e.id}>
                <details className="rounded-xl border p-4">
                  <summary className="flex min-h-11 cursor-pointer flex-col justify-center gap-0.5">
                    <span className="font-medium">{e.question}</span>
                    <span className="text-xs text-muted-foreground">
                      {[
                        e.company || t("graduate.documents.essays.common"),
                        questionTypeLabel(e.question_type),
                        t("graduate.documents.common.charsShort", {
                          count: e.answer.length.toLocaleString("ko-KR"),
                        }),
                        formatKstShort(e.updated_at),
                      ].join(" · ")}
                    </span>
                  </summary>
                  <div className="mt-3">
                    <EssayEditor
                      exists
                      maxChars={overview.essay_answer_max}
                      ai={ai}
                      essay={{
                        id: e.id,
                        company: e.company ?? "",
                        questionType: e.question_type,
                        question: e.question,
                        answer: e.answer,
                      }}
                    />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </SupportSection>
    </>
  );
}
