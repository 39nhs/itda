"use client";

import { useId, useRef, useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/lib/i18n";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  PROOF_ACCEPT,
  PROOF_BUCKET,
  PROOF_MAX_MB,
  proofContentType,
  proofPath,
  validateProofFile,
} from "@/lib/support/files";
import { reportEmploymentAction } from "./actions";

const TEXT_MAX = 100;

type Message = { tone: "success" | "error"; text: string } | null;

/**
 * 취업 소식 알리기: 회사·직무·입사일과 증빙 파일(선택).
 * 파일은 브라우저에서 형식·크기를 먼저 검사하고 비공개 버킷의 본인 폴더에 올린 뒤 경로만 서버로 보낸다.
 */
export function EmploymentForm({ userId }: { userId: string }) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [company, setCompany] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [startDate, setStartDate] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [stage, setStage] = useState<"idle" | "uploading" | "saving">("idle");
  const [pending, startTransition] = useTransition();

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setFile(null);
    setFileError(null);
    if (!f) return;
    const err = validateProofFile(f);
    if (err) {
      setFileError(
        t(`graduate.support.employment.fileErrors.${err}`, {
          mb: PROOF_MAX_MB,
        }),
      );
      e.target.value = "";
      return;
    }
    setFile(f);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!company.trim())
      return setMessage({
        tone: "error",
        text: t("graduate.support.employment.needCompany"),
      });
    if (!startDate)
      return setMessage({
        tone: "error",
        text: t("graduate.support.employment.needStartDate"),
      });
    if (fileError) return;
    setMessage(null);
    startTransition(async () => {
      let filePath: string | null = null;
      if (file) {
        setStage("uploading");
        try {
          const path = proofPath(userId, file.name, crypto.randomUUID());
          const { error } = await createBrowserSupabaseClient()
            .storage.from(PROOF_BUCKET)
            .upload(path, file, {
              contentType: proofContentType(file) ?? undefined,
              upsert: false,
            });
          if (error) throw error;
          filePath = path;
        } catch {
          setStage("idle");
          setMessage({
            tone: "error",
            text: t("graduate.support.employment.fileErrors.upload"),
          });
          return;
        }
      }
      setStage("saving");
      const r = await reportEmploymentAction({
        company: company.trim(),
        jobTitle: jobTitle.trim(),
        startDate,
        filePath,
      });
      setStage("idle");
      if (!r.ok) {
        setMessage({ tone: "error", text: r.message });
        return;
      }
      setMessage({
        tone: "success",
        text: t("graduate.support.employment.done"),
      });
      setCompany("");
      setJobTitle("");
      setStartDate("");
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
    });
  }

  const busy = pending || stage !== "idle";

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-company`} className="font-medium">
          {t("graduate.support.employment.company")}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({t("graduate.support.common.required")})
          </span>
        </label>
        <Input
          id={`${id}-company`}
          value={company}
          maxLength={TEXT_MAX}
          required
          aria-required
          autoComplete="organization"
          placeholder={t("graduate.support.employment.companyPlaceholder")}
          onChange={(e) => setCompany(e.target.value)}
          className="h-11"
        />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-job`} className="font-medium">
          {t("graduate.support.employment.jobTitle")}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({t("graduate.support.common.optional")})
          </span>
        </label>
        <Input
          id={`${id}-job`}
          value={jobTitle}
          maxLength={TEXT_MAX}
          autoComplete="organization-title"
          placeholder={t("graduate.support.employment.jobTitlePlaceholder")}
          onChange={(e) => setJobTitle(e.target.value)}
          className="h-11"
        />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-start`} className="font-medium">
          {t("graduate.support.employment.startDate")}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({t("graduate.support.common.required")})
          </span>
        </label>
        <Input
          id={`${id}-start`}
          type="date"
          value={startDate}
          required
          aria-required
          onChange={(e) => setStartDate(e.target.value)}
          className="h-11"
        />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-file`} className="font-medium">
          {t("graduate.support.employment.proof")}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            ({t("graduate.support.common.optional")})
          </span>
        </label>
        <Input
          ref={fileRef}
          id={`${id}-file`}
          type="file"
          accept={PROOF_ACCEPT}
          onChange={onFile}
          aria-describedby={`${id}-file-hint${fileError ? ` ${id}-file-error` : ""}`}
          aria-invalid={fileError ? true : undefined}
          className="h-11 py-2"
        />
        <p id={`${id}-file-hint`} className="text-sm text-muted-foreground">
          {t("graduate.support.employment.proofHint", { mb: PROOF_MAX_MB })}
        </p>
        {fileError ? (
          <p
            id={`${id}-file-error`}
            role="alert"
            className="text-sm text-destructive"
          >
            {fileError}
          </p>
        ) : null}
      </div>

      {message ? (
        <FormMessage tone={message.tone}>{message.text}</FormMessage>
      ) : null}

      <Button type="submit" size="lg" className="h-11 w-full" disabled={busy}>
        {stage === "uploading"
          ? t("graduate.support.employment.uploading")
          : busy
            ? t("graduate.support.employment.submitting")
            : t("graduate.support.employment.submit")}
      </Button>
    </form>
  );
}
