"use client";

/**
 * 이력서 버전 편집 (설계서: 기본 정보, 학력, 경력·활동, 자격증, 어학 점수, 직무별 버전, 최대 3개, PDF 내보내기).
 * - 새 이력서는 서버가 미리 만든 id로 저장한다 (두 번 눌러도 한 행 — save_resume 멱등).
 * - 다른 탭에서 먼저 고쳤으면 version_conflict로 막는다 (expected_version).
 * - PDF 내보내기: 브라우저 인쇄 → "PDF로 저장" (외부 패키지 없음). 인쇄에는 저장된 내용만 나온다.
 * - PDF 올리기: 이미 만든 이력서 파일이 있으면 proofs 버킷 <uid>/resumes/<id>.pdf에 올려 붙인다 (10MB, PDF만).
 */
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, useTransition } from "react";
import { Plus, Printer, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  deleteResumeAction,
  resumeFileUrlAction,
  saveResumeAction,
  setResumeFileAction,
} from "@/app/(graduate)/(tabs)/documents/actions";
import { FormMessage } from "@/components/support/form-message";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { JOB_CATEGORY } from "@/lib/codes";
import {
  RESUME_FILE_MAX_MB,
  RESUME_LIMITS,
  RESUME_LIST_FIELDS,
  RESUME_LIST_KEYS,
  type ResumeContent,
  type ResumeListKey,
} from "@/lib/documents";
import { t, type MessageKey } from "@/lib/i18n";
import { PROOF_BUCKET } from "@/lib/support/files";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

type ListItem = Record<string, string>;

const LIST_TITLE: Record<ResumeListKey, MessageKey> = {
  education: "graduate.documents.sections.education",
  experiences: "graduate.documents.sections.experiences",
  certificates: "graduate.documents.sections.certificates",
  languages: "graduate.documents.sections.languages",
};

const FIELD_LABEL: Record<string, MessageKey> = {
  school: "graduate.documents.resume.fields.school",
  major: "graduate.documents.resume.fields.major",
  degree: "graduate.documents.resume.fields.degree",
  period: "graduate.documents.resume.fields.period",
  status: "graduate.documents.resume.fields.status",
  org: "graduate.documents.resume.fields.org",
  role: "graduate.documents.resume.fields.role",
  description: "graduate.documents.resume.fields.description",
  name: "graduate.documents.resume.fields.certName",
  issuer: "graduate.documents.resume.fields.issuer",
  date: "graduate.documents.resume.fields.date",
  test: "graduate.documents.resume.fields.test",
  score: "graduate.documents.resume.fields.score",
};

function emptyItem(key: ResumeListKey): ListItem {
  return Object.fromEntries(RESUME_LIST_FIELDS[key].map((f) => [f, ""]));
}

export function ResumeEditor({
  id,
  userId,
  initial,
  exists,
}: {
  id: string;
  userId: string;
  initial: {
    title: string;
    jobTag: string;
    version: number;
    content: ResumeContent;
    filePath: string | null;
  };
  /** DB에 이미 있는 이력서인가 (새 이력서면 false) */
  exists: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const [title, setTitle] = useState(initial.title);
  const [jobTag, setJobTag] = useState(initial.jobTag);
  const [content, setContent] = useState<ResumeContent>(initial.content);
  const [version, setVersion] = useState<number | null>(
    exists ? initial.version : null,
  );
  const [saved, setSaved] = useState(
    JSON.stringify({
      title: initial.title,
      jobTag: initial.jobTag,
      content: initial.content,
    }),
  );
  const [message, setMessage] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify({ title, jobTag, content }) !== saved;
  const f = (name: string) => `${uid}-${name}`;

  const setBasic = (k: keyof ResumeContent["basic"], v: string) =>
    setContent((c) => ({ ...c, basic: { ...c.basic, [k]: v } }));

  const setItem = (
    key: ResumeListKey,
    index: number,
    field: string,
    v: string,
  ) =>
    setContent((c) => ({
      ...c,
      [key]: (c[key] as ListItem[]).map((it, i) =>
        i === index ? { ...it, [field]: v } : it,
      ),
    }));

  const addItem = (key: ResumeListKey) =>
    setContent((c) => ({
      ...c,
      [key]: [...(c[key] as ListItem[]), emptyItem(key)],
    }));

  const removeItem = (key: ResumeListKey, index: number) =>
    setContent((c) => ({
      ...c,
      [key]: (c[key] as ListItem[]).filter((_, i) => i !== index),
    }));

  const save = () =>
    start(async () => {
      setMessage(null);
      const r = await saveResumeAction({
        id,
        title,
        jobTag,
        content,
        expectedVersion: version,
      });
      if (!r.ok) {
        setMessage({ tone: "error", text: r.message });
        return;
      }
      setVersion(r.data?.version ?? null);
      setSaved(JSON.stringify({ title, jobTag, content }));
      setMessage({ tone: "success", text: r.message ?? "" });
      if (!exists) router.refresh();
    });

  const remove = () => {
    if (!window.confirm(t("graduate.documents.resume.deleteConfirm"))) return;
    start(async () => {
      const r = await deleteResumeAction(id);
      if (!r.ok) {
        setMessage({ tone: "error", text: r.message });
        return;
      }
      toast.success(r.message ?? "");
      router.push("/documents");
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        aria-label={t("graduate.documents.resume.formLabel")}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={f("title")}>
              {t("graduate.documents.resume.fields.title")}
            </Label>
            <Input
              id={f("title")}
              value={title}
              maxLength={RESUME_LIMITS.title}
              required
              placeholder={t("graduate.documents.resume.titlePlaceholder")}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={f("job")}>
              {t("graduate.documents.resume.fields.job")}
            </Label>
            <select
              id={f("job")}
              className={`${nativeSelectClass} h-9`}
              value={jobTag}
              onChange={(e) => setJobTag(e.target.value)}
            >
              <option value="">{t("graduate.documents.resume.jobNone")}</option>
              {JOB_CATEGORY.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <fieldset className="flex flex-col gap-3 rounded-xl border p-4">
          <legend className="px-1 text-sm font-semibold">
            {t("graduate.documents.sections.basic")}
          </legend>
          <p className="text-xs text-muted-foreground">
            {t("graduate.documents.resume.basicHint")}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["name", "email", "phone", "address"] as const).map((k) => (
              <div key={k} className="flex flex-col gap-1.5">
                <Label htmlFor={f(`basic-${k}`)}>
                  {t(`graduate.documents.resume.fields.${k}`)}
                </Label>
                <Input
                  id={f(`basic-${k}`)}
                  value={content.basic[k]}
                  maxLength={RESUME_LIMITS.short}
                  type={
                    k === "email" ? "email" : k === "phone" ? "tel" : "text"
                  }
                  autoComplete={
                    k === "name"
                      ? "name"
                      : k === "email"
                        ? "email"
                        : k === "phone"
                          ? "tel"
                          : "street-address"
                  }
                  onChange={(e) => setBasic(k, e.target.value)}
                />
              </div>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={f("summary")}>
            {t("graduate.documents.sections.summary")}
          </Label>
          <Textarea
            id={f("summary")}
            value={content.summary}
            maxLength={RESUME_LIMITS.summary}
            rows={4}
            placeholder={t("graduate.documents.resume.summaryPlaceholder")}
            onChange={(e) =>
              setContent((c) => ({ ...c, summary: e.target.value }))
            }
          />
          <span className="text-xs text-muted-foreground">
            {t("graduate.documents.common.chars", {
              count: content.summary.length,
              max: RESUME_LIMITS.summary,
            })}
          </span>
        </div>

        {RESUME_LIST_KEYS.map((key) => {
          const items = content[key] as ListItem[];
          return (
            <fieldset
              key={key}
              className="flex flex-col gap-3 rounded-xl border p-4"
            >
              <legend className="px-1 text-sm font-semibold">
                {t(LIST_TITLE[key])}
              </legend>
              {items.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("graduate.documents.resume.listEmpty")}
                </p>
              ) : null}
              {items.map((item, index) => (
                <div
                  key={index}
                  className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3"
                  role="group"
                  aria-label={`${t(LIST_TITLE[key])} ${index + 1}`}
                >
                  <div className="grid gap-2 sm:grid-cols-2">
                    {RESUME_LIST_FIELDS[key].map((field) => {
                      const fid = f(`${key}-${index}-${field}`);
                      const long = field === "description";
                      return (
                        <div
                          key={field}
                          className={`flex flex-col gap-1 ${long ? "sm:col-span-2" : ""}`}
                        >
                          <Label htmlFor={fid} className="text-xs">
                            {t(FIELD_LABEL[field])}
                          </Label>
                          {long ? (
                            <Textarea
                              id={fid}
                              rows={3}
                              value={item[field] ?? ""}
                              maxLength={RESUME_LIMITS.description}
                              onChange={(e) =>
                                setItem(key, index, field, e.target.value)
                              }
                            />
                          ) : (
                            <Input
                              id={fid}
                              value={item[field] ?? ""}
                              maxLength={RESUME_LIMITS.short}
                              onChange={(e) =>
                                setItem(key, index, field, e.target.value)
                              }
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="w-fit"
                    onClick={() => removeItem(key, index)}
                  >
                    <Trash2 aria-hidden />
                    {t("graduate.documents.resume.removeItem")}
                  </Button>
                </div>
              ))}
              {items.length < RESUME_LIMITS.items ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={() => addItem(key)}
                >
                  <Plus aria-hidden />
                  {t("graduate.documents.resume.addItem", {
                    section: t(LIST_TITLE[key]),
                  })}
                </Button>
              ) : null}
            </fieldset>
          );
        })}

        {message ? (
          <FormMessage tone={message.tone}>{message.text}</FormMessage>
        ) : null}
        <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] flex flex-wrap gap-2 rounded-xl border bg-background/95 p-3 backdrop-blur">
          <Button
            type="submit"
            disabled={pending || (!dirty && exists)}
            className="h-11"
          >
            {pending
              ? t("graduate.documents.common.saving")
              : t("graduate.documents.common.save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={!exists || dirty}
            onClick={() => window.print()}
          >
            <Printer aria-hidden />
            {t("graduate.documents.resume.print.button")}
          </Button>
          {dirty ? (
            <span className="self-center text-xs text-muted-foreground">
              {t("graduate.documents.common.unsaved")}
            </span>
          ) : null}
        </div>
      </form>

      {exists ? (
        <ResumeFile id={id} userId={userId} filePath={initial.filePath} />
      ) : null}

      {exists ? (
        <Button
          type="button"
          variant="destructive"
          className="w-fit"
          onClick={remove}
          disabled={pending}
        >
          <Trash2 aria-hidden />
          {t("graduate.documents.resume.delete")}
        </Button>
      ) : null}
    </div>
  );
}

function ResumeFile({
  id,
  userId,
  filePath,
}: {
  id: string;
  userId: string;
  filePath: string | null;
}) {
  const uid = useId();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(null);
  const maxBytes = useMemo(() => RESUME_FILE_MAX_MB * 1024 * 1024, []);

  const upload = (file: File) =>
    start(async () => {
      setMessage(null);
      const isPdf =
        /\.pdf$/i.test(file.name) &&
        (file.type === "" || file.type === "application/pdf");
      if (!isPdf) {
        setMessage({
          tone: "error",
          text: t("graduate.documents.resume.file.type"),
        });
        return;
      }
      if (file.size <= 0 || file.size > maxBytes) {
        setMessage({
          tone: "error",
          text: t("graduate.documents.resume.file.size", {
            mb: RESUME_FILE_MAX_MB,
          }),
        });
        return;
      }
      const path = `${userId}/resumes/${crypto.randomUUID()}.pdf`;
      try {
        const { error } = await createBrowserSupabaseClient()
          .storage.from(PROOF_BUCKET)
          .upload(path, file, {
            contentType: "application/pdf",
            upsert: false,
          });
        if (error) throw error;
      } catch {
        setMessage({
          tone: "error",
          text: t("graduate.documents.resume.file.uploadFailed"),
        });
        return;
      }
      const r = await setResumeFileAction(id, path);
      setMessage(
        r.ok
          ? { tone: "success", text: r.message ?? "" }
          : { tone: "error", text: r.message },
      );
    });

  const open = () =>
    start(async () => {
      const r = await resumeFileUrlAction(id);
      if (r.ok && r.data)
        window.open(r.data.url, "_blank", "noopener,noreferrer");
      else if (!r.ok) setMessage({ tone: "error", text: r.message });
    });

  const detach = () =>
    start(async () => {
      const r = await setResumeFileAction(id, null);
      setMessage(
        r.ok
          ? { tone: "success", text: r.message ?? "" }
          : { tone: "error", text: r.message },
      );
    });

  return (
    <section
      aria-labelledby={`${uid}-file`}
      className="flex flex-col gap-2 rounded-xl border p-4"
    >
      <h2 id={`${uid}-file`} className="font-semibold">
        {t("graduate.documents.resume.file.title")}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t("graduate.documents.resume.file.lead", { mb: RESUME_FILE_MAX_MB })}
      </p>
      {filePath ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={open}
            disabled={pending}
          >
            {t("graduate.documents.resume.file.open")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={detach}
            disabled={pending}
          >
            {t("graduate.documents.resume.file.remove")}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${uid}-input`}>
          {filePath
            ? t("graduate.documents.resume.file.replace")
            : t("graduate.documents.resume.file.choose")}
        </Label>
        <Input
          id={`${uid}-input`}
          type="file"
          accept="application/pdf,.pdf"
          disabled={pending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) upload(file);
            e.target.value = "";
          }}
        />
      </div>
      {pending ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t("graduate.documents.common.working")}
        </p>
      ) : null}
      {message ? (
        <FormMessage tone={message.tone}>{message.text}</FormMessage>
      ) : null}
    </section>
  );
}
