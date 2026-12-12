"use client";

import { useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { submitAppealAction } from "@/lib/actions/programs";
import { errorMessage } from "@/lib/programs/errors";
import {
  APPEAL_EVIDENCE_BUCKET,
  APPEAL_REASON_MAX,
  EVIDENCE_ACCEPT,
  EVIDENCE_MAX_MB,
  checkEvidenceFile,
  evidencePath,
} from "@/lib/programs/evidence";
import { t } from "@/lib/i18n";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

/**
 * 불참 제한 이의 신청 (submit_appeal). 증빙 파일은 먼저 Storage `<본인 uid>/appeals/...`에 올리고 경로를 넘긴다.
 * 같은 제한에는 한 번만 낼 수 있다 (서버가 appeal_exists로 막는다).
 */
export function AppealForm({
  penaltyId,
  userId,
}: {
  penaltyId: string;
  userId: string;
}) {
  const reasonId = useId();
  const fileId = useId();
  const errorId = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  /** 같은 파일을 두 번 올리지 않게, 올린 경로를 기억해 둔다 (보내기 실패 후 다시 누를 때) */
  const uploadedRef = useRef<{ file: File; path: string } | null>(null);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    setError(null);
    const text = reason.trim();
    if (!text) {
      setError(t("graduate.programs.errors.reasonRequired"));
      return;
    }
    const file = fileRef.current?.files?.[0] ?? null;
    if (file) {
      const check = checkEvidenceFile(file);
      if (!check.ok) {
        setError(
          check.reason === "too_large"
            ? t("graduate.programs.applications.fileTooLarge", {
                mb: EVIDENCE_MAX_MB,
              })
            : t("graduate.programs.applications.fileType"),
        );
        return;
      }
    }

    startTransition(async () => {
      let filePath: string | null = null;
      if (file) {
        if (uploadedRef.current?.file === file) {
          filePath = uploadedRef.current.path;
        } else {
          const check = checkEvidenceFile(file);
          const path = evidencePath(
            userId,
            penaltyId,
            check.ok ? check.ext : "bin",
            Date.now(),
          );
          try {
            const supabase = createBrowserSupabaseClient();
            const { error: uploadError } = await supabase.storage
              .from(APPEAL_EVIDENCE_BUCKET)
              .upload(path, file, {
                upsert: false,
                contentType: file.type || undefined,
              });
            if (uploadError) throw uploadError;
            uploadedRef.current = { file, path };
            filePath = path;
          } catch {
            setError(t("graduate.programs.applications.uploadFailed"));
            return;
          }
        }
      }
      try {
        const result = await submitAppealAction({
          penaltyId,
          reason: text,
          filePath,
        });
        if (result.ok) {
          toast.success(t("graduate.programs.applications.appealSent"));
          setReason("");
        } else {
          setError(errorMessage(result.error, { action: "appeal" }));
        }
      } catch {
        setError(errorMessage({ code: "network", detail: null }));
      }
    });
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
      <p className="text-sm text-muted-foreground">
        {t("graduate.programs.applications.appealLead")}
      </p>
      <div className="flex flex-col gap-1">
        <label htmlFor={reasonId} className="text-sm font-medium">
          {t("graduate.programs.applications.appealReason")}
        </label>
        <Textarea
          id={reasonId}
          value={reason}
          maxLength={APPEAL_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
          aria-describedby={`${reasonId}-hint ${errorId}`}
          aria-invalid={error != null && !reason.trim()}
          required
          className="min-h-24"
        />
        <p id={`${reasonId}-hint`} className="text-xs text-muted-foreground">
          {t("graduate.programs.applications.appealReasonHint", {
            max: APPEAL_REASON_MAX,
          })}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={fileId} className="text-sm font-medium">
          {t("graduate.programs.applications.appealFile")}
        </label>
        <input
          id={fileId}
          ref={fileRef}
          type="file"
          accept={EVIDENCE_ACCEPT}
          aria-describedby={`${fileId}-hint`}
          className="text-sm file:mr-3 file:h-11 file:rounded-lg file:border file:border-border file:bg-background file:px-3 file:text-sm file:font-medium"
        />
        <p id={`${fileId}-hint`} className="text-xs text-muted-foreground">
          {t("graduate.programs.applications.appealFileHint", {
            mb: EVIDENCE_MAX_MB,
          })}
        </p>
      </div>
      <p id={errorId} role="alert" className="text-sm text-destructive">
        {error ?? ""}
      </p>
      <Button type="submit" className="h-11" disabled={pending}>
        {pending
          ? t("graduate.programs.applications.appealSubmitting")
          : t("graduate.programs.applications.appealSubmit")}
      </Button>
    </form>
  );
}
