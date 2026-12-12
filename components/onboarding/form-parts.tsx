"use client";

/**
 * 가입·로그인·체크인 화면이 함께 쓰는 입력 칸. 레이블·도움말·오류를 aria로 이어 화면 읽기 프로그램이 함께 읽는다.
 */
import { CircleAlert, CircleCheck, Info, LoaderCircle } from "lucide-react";
import { useId } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function describedBy(
  ...ids: (string | false | null | undefined)[]
): string | undefined {
  const v = ids.filter(Boolean).join(" ");
  return v || undefined;
}

type TextFieldProps = Omit<React.ComponentProps<"input">, "id" | "name"> & {
  name: string;
  label: string;
  hint?: string;
  error?: string | null;
};

export function TextField({
  name,
  label,
  hint,
  error,
  className,
  ...input
}: TextFieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : null;
  const errorId = error ? `${id}-error` : null;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(hintId, errorId)}
        className={cn("h-11 text-base md:text-base", className)}
        {...input}
      />
      {hint && (
        <p id={hintId ?? undefined} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      <FieldErrorText id={errorId} message={error} />
    </div>
  );
}

export function FieldErrorText({
  id,
  message,
}: {
  id: string | null;
  message?: string | null;
}) {
  if (!message || !id) return null;
  return (
    <p
      id={id}
      className="flex items-start gap-1.5 text-sm font-medium text-destructive"
    >
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {message}
    </p>
  );
}

type Tone = "error" | "info" | "success";

const toneClass: Record<Tone, string> = {
  error: "border-destructive/40 bg-destructive/5 text-destructive",
  info: "border-primary/30 bg-primary/5 text-foreground",
  success:
    "border-emerald-600/30 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100",
};

/** 폼 전체에 대한 안내·오류. 오류는 role="alert"로 바로 읽힌다 */
export function FormMessage({
  tone = "error",
  title,
  children,
  className,
  id,
}: {
  tone?: Tone;
  title?: string;
  children?: React.ReactNode;
  className?: string;
  id?: string;
}) {
  const Icon =
    tone === "error" ? CircleAlert : tone === "success" ? CircleCheck : Info;
  return (
    <div
      id={id}
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex gap-3 rounded-lg border p-4 text-sm leading-relaxed",
        toneClass[tone],
        className,
      )}
    >
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="flex flex-col gap-1">
        {title && <p className="font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function SubmitButton({
  pending,
  pendingText,
  children,
  className,
  disabled,
  ...props
}: React.ComponentProps<typeof Button> & {
  pending: boolean;
  pendingText: string;
}) {
  return (
    <Button
      type="submit"
      size="lg"
      className={cn("h-12 w-full text-base", className)}
      disabled={pending || disabled}
      aria-disabled={pending || disabled}
      {...props}
    >
      {pending ? (
        <>
          <LoaderCircle aria-hidden className="size-5 animate-spin" />
          {pendingText}
        </>
      ) : (
        children
      )}
    </Button>
  );
}

/** 단계 진행 막대 (진행 막대 역할과 현재 값을 화면 읽기 프로그램에 알린다) */
export function StepProgress({
  label,
  current,
  total,
  text,
}: {
  label: string;
  current: number;
  total: number;
  text: string;
}) {
  const pct = Math.round((current / total) * 100);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{label}</span>
        <span>{text}</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={current}
        aria-valuetext={text}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
