"use client";

import { useActionState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/lib/staff-core/action-state";
import { cn } from "@/lib/utils";

export type FormAction<T = unknown> = (
  prev: ActionState<T>,
  form: FormData,
) => Promise<ActionState<T>>;

/**
 * 서버 액션 폼 (상담사 화면 공용). 결과 문구를 폼 아래에 보여 주고(스크린리더가 읽음),
 * 보내는 동안 버튼을 막아 두 번 보내지 않게 한다. confirm을 주면 보내기 전에 한 번 묻는다.
 */
export function ActionForm<T = unknown>({
  action,
  children,
  submitLabel,
  submitAriaLabel,
  pendingLabel,
  confirmMessage,
  variant = "default",
  size = "default",
  className,
  resetOnSuccess = false,
  hideSubmit = false,
  onResult,
}: {
  action: FormAction<T>;
  children?: React.ReactNode;
  submitLabel: string;
  /** 버튼 글자만으로 대상이 드러나지 않을 때 (예: 목록의 "완료") */
  submitAriaLabel?: string;
  pendingLabel?: string;
  confirmMessage?: string;
  variant?: "default" | "outline" | "secondary" | "destructive" | "ghost";
  size?: "default" | "sm" | "xs" | "lg";
  className?: string;
  resetOnSuccess?: boolean;
  hideSubmit?: boolean;
  onResult?: (state: ActionState<T>) => void;
}) {
  const [state, formAction, pending] = useActionState<ActionState<T>, FormData>(
    action,
    { status: "idle" },
  );
  const formRef = useRef<HTMLFormElement>(null);
  const onResultRef = useRef(onResult);
  useEffect(() => {
    onResultRef.current = onResult;
  });
  useEffect(() => {
    if (state.status === "idle") return;
    if (state.status === "ok" && resetOnSuccess) formRef.current?.reset();
    onResultRef.current?.(state);
  }, [state, resetOnSuccess]);

  return (
    <form
      ref={formRef}
      action={formAction}
      onSubmit={(e) => {
        if (confirmMessage && !window.confirm(confirmMessage))
          e.preventDefault();
      }}
      className={cn("flex flex-col gap-2", className)}
      aria-busy={pending}
    >
      {children}
      {!hideSubmit && (
        <div>
          <Button
            type="submit"
            variant={variant}
            size={size}
            disabled={pending}
            aria-label={submitAriaLabel}
          >
            {pending && pendingLabel ? pendingLabel : submitLabel}
          </Button>
        </div>
      )}
      <ActionMessage state={state} />
    </form>
  );
}

export function ActionMessage({ state }: { state: ActionState<unknown> }) {
  if (state.status === "idle")
    return <span aria-live="polite" className="sr-only" />;
  return (
    <p
      role={state.status === "error" ? "alert" : "status"}
      className={cn(
        "text-sm",
        state.status === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {state.message}
    </p>
  );
}
