"use client";

/**
 * 큰 누름 영역의 선택지 (라디오·체크박스). 네이티브 input을 써서 키보드(화살표·스페이스)와
 * 화면 읽기 프로그램이 그대로 동작한다. 모바일에서 손가락으로 누르기 쉽게 한 줄 전체를 레이블로 감싼다.
 */
import { cn } from "@/lib/utils";

type ChoiceProps = Omit<React.ComponentProps<"input">, "type"> & {
  type: "radio" | "checkbox";
  label: React.ReactNode;
  description?: React.ReactNode;
};

export function Choice({
  type,
  label,
  description,
  className,
  id,
  ...input
}: ChoiceProps) {
  const descId = description && id ? `${id}-desc` : undefined;
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border bg-background px-4 py-3 transition-colors",
        "hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-primary/5",
        "has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60",
        className,
      )}
    >
      <input
        id={id}
        type={type}
        aria-describedby={descId}
        className="mt-0.5 size-5 shrink-0 accent-primary outline-none"
        {...input}
      />
      <span className="flex flex-col gap-1">
        <span className="text-base leading-snug font-medium">{label}</span>
        {description && (
          <span
            id={descId}
            className="text-sm leading-relaxed text-muted-foreground"
          >
            {description}
          </span>
        )}
      </span>
    </label>
  );
}

/** 선택지 묶음: fieldset + legend로 질문을 읽어 준다 */
export function ChoiceGroup({
  legend,
  hint,
  error,
  errorId,
  hintId,
  children,
  className,
  legendClassName,
  columns = 1,
}: {
  legend: React.ReactNode;
  hint?: React.ReactNode;
  error?: string | null;
  errorId?: string;
  hintId?: string;
  children: React.ReactNode;
  className?: string;
  legendClassName?: string;
  columns?: 1 | 2;
}) {
  return (
    <fieldset
      className={cn("flex min-w-0 flex-col gap-3", className)}
      aria-describedby={
        [hint && hintId, error && errorId].filter(Boolean).join(" ") ||
        undefined
      }
      aria-invalid={error ? true : undefined}
    >
      <legend className={cn("mb-1 text-base font-semibold", legendClassName)}>
        {legend}
      </legend>
      {hint && (
        <p id={hintId} className="-mt-2 text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      <div
        className={cn(
          "grid gap-2",
          columns === 2 && "grid-cols-1 min-[400px]:grid-cols-2",
        )}
      >
        {children}
      </div>
      {error && (
        <p
          id={errorId}
          className="text-sm font-medium text-destructive"
          role="alert"
        >
          {error}
        </p>
      )}
    </fieldset>
  );
}
