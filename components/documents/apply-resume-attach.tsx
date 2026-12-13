"use client";

/** 프로그램마다 붙일 이력서 버전 고르기 (attach_resume, 같은 값이면 그대로 — 멱등) */
import { useId, useState, useTransition } from "react";
import { attachResumeAction } from "@/app/(graduate)/(tabs)/documents/actions";
import { FormMessage } from "@/components/support/form-message";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { formatKstShort } from "@/lib/datetime";
import { t } from "@/lib/i18n";

export function ApplyResumeAttach({
  programs,
  resumes,
  attachments,
}: {
  programs: {
    id: string;
    title: string;
    apply_closes_at: string;
    resume_required: boolean;
  }[];
  resumes: { id: string; title: string }[];
  attachments: Record<string, string | null>;
}) {
  return (
    <ul className="flex flex-col gap-3">
      {programs.map((p) => (
        <li key={p.id}>
          <AttachRow
            program={p}
            resumes={resumes}
            current={attachments[p.id] ?? ""}
          />
        </li>
      ))}
    </ul>
  );
}

function AttachRow({
  program,
  resumes,
  current,
}: {
  program: {
    id: string;
    title: string;
    apply_closes_at: string;
    resume_required: boolean;
  };
  resumes: { id: string; title: string }[];
  current: string;
}) {
  const uid = useId();
  const [value, setValue] = useState(current);
  const [msg, setMsg] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(null);
  const [pending, start] = useTransition();
  const missing = program.resume_required && value === "";
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`${uid}-r`} className="font-medium">
          {program.title}
        </Label>
        {program.resume_required ? (
          <Badge variant={missing ? "destructive" : "secondary"}>
            {t("graduate.documents.apply.required")}
          </Badge>
        ) : (
          <Badge variant="outline">
            {t("graduate.documents.apply.optional")}
          </Badge>
        )}
      </div>
      <span className="text-xs text-muted-foreground">
        {t("graduate.documents.apply.closes", {
          at: formatKstShort(program.apply_closes_at),
        })}
      </span>
      <select
        id={`${uid}-r`}
        className={`${nativeSelectClass} h-10`}
        value={value}
        disabled={pending}
        aria-invalid={missing}
        onChange={(e) => {
          const next = e.target.value;
          const prev = value;
          setValue(next);
          start(async () => {
            const r = await attachResumeAction(program.id, next || null);
            if (!r.ok) setValue(prev);
            setMsg(
              r.ok
                ? { tone: "success", text: r.message ?? "" }
                : { tone: "error", text: r.message },
            );
          });
        }}
      >
        <option value="">{t("graduate.documents.apply.none")}</option>
        {resumes.map((r) => (
          <option key={r.id} value={r.id}>
            {r.title}
          </option>
        ))}
      </select>
      {msg ? <FormMessage tone={msg.tone}>{msg.text}</FormMessage> : null}
    </div>
  );
}
