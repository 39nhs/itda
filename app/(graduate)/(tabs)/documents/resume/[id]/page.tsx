import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CheckPanel } from "@/components/documents/check-panel";
import {
  ResumePrintStyle,
  ResumeSheet,
} from "@/components/documents/document-view";
import { ResumeEditor } from "@/components/documents/resume-editor";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { FormMessage } from "@/components/support/form-message";
import { requireRole } from "@/lib/auth";
import {
  getDocumentsOverview,
  getMyResume,
  type DocumentsOverview,
  type ResumeRow,
} from "@/lib/data/documents";
import { emptyResumeContent } from "@/lib/documents";
import { formatKstShort } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import { isUuid } from "@/lib/security/validation";

const title = t("graduate.documents.resume.pageTitle");

export const metadata: Metadata = { title };

/**
 * 이력서 버전 편집 (확장 X6). 새 이력서는 /documents에서 만든 id로 들어온다(아직 DB에 없음).
 * PDF 내보내기는 브라우저 인쇄로 한다: 인쇄할 때는 저장된 이력서 한 장(#resume-print)만 보인다.
 */
export default function ResumePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/documents"
        className="w-fit text-sm text-primary underline-offset-4 hover:underline print:hidden"
      >
        {t("graduate.documents.common.back")}
      </Link>
      <SupportPageHeader
        title={title}
        intro={t("graduate.documents.resume.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={4} />}>
        <ResumeContentArea params={params} />
      </Suspense>
    </div>
  );
}

async function ResumeContentArea({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await connection();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const user = await requireRole(["graduate"], `/documents/resume/${id}`);

  let resume: ResumeRow | null;
  let overview: DocumentsOverview;
  try {
    [resume, overview] = await Promise.all([
      getMyResume(user.id, id),
      getDocumentsOverview(),
    ]);
  } catch {
    return (
      <SupportLoadError messageKey="graduate.documents.common.loadError" />
    );
  }

  if (!resume && overview.resume_count >= overview.resume_max) {
    return (
      <FormMessage tone="info">
        {t("graduate.documents.errors.resume_limit", {
          limit: overview.resume_max,
        })}
      </FormMessage>
    );
  }

  const initial = resume
    ? {
        title: resume.title,
        jobTag: resume.job_tag ?? "",
        version: resume.version,
        content: resume.content,
        filePath: resume.file_path,
      }
    : {
        title: "",
        jobTag: "",
        version: 1,
        content: {
          ...emptyResumeContent(),
          basic: {
            name: user.name ?? "",
            email: user.email ?? "",
            phone: "",
            address: "",
          },
        },
        filePath: null,
      };

  return (
    <>
      {resume ? (
        <p className="text-xs text-muted-foreground">
          {t("graduate.documents.resume.updatedAt", {
            at: formatKstShort(resume.updated_at),
            version: resume.version,
          })}
        </p>
      ) : null}
      <ResumeEditor
        id={id}
        userId={user.id}
        initial={initial}
        exists={!!resume}
      />
      <CheckPanel
        kind="resume"
        id={id}
        disabled={!resume}
        disabledReason={t("graduate.documents.check.saveFirst")}
        limit={overview.ai_check_limit}
        used={overview.ai_check_used}
        aiEnabled={overview.ai_enabled}
      />
      {resume ? (
        <>
          <ResumePrintStyle />
          <ResumeSheet
            id="resume-print"
            className="hidden"
            title={resume.title}
            jobTag={resume.job_tag}
            content={resume.content}
          />
        </>
      ) : null}
    </>
  );
}
