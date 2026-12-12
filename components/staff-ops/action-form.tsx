"use client";

/**
 * 서버 액션 폼. 서버 액션은 ActionResult를 돌려준다.
 * - 성공하면 알림(toast)을 띄우고 onDone을 부른다(대화상자 닫기 등). 화면 갱신은 서버 액션의 refresh()가 한다.
 * - 실패하면 폼 안에 오류 문구(role="alert")를 보여 준다. 칸별 오류는 fieldErrors로 받는다.
 */
import { useActionState, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/staff-ops/errors";
import { cn } from "@/lib/utils";

export type ServerAction<T = unknown> = (
  formData: FormData,
) => Promise<ActionResult<T>>;

export function ActionForm<T>({
  action,
  children,
  onDone,
  className,
  resetOnSuccess = false,
  "aria-label": ariaLabel,
}: {
  action: ServerAction<T>;
  children:
    React.ReactNode | ((state: ActionResult<T> | null) => React.ReactNode);
  onDone?: (result: ActionResult<T> & { ok: true }) => void;
  className?: string;
  resetOnSuccess?: boolean;
  "aria-label"?: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction] = useActionState<ActionResult<T> | null, FormData>(
    async (_prev, formData) => action(formData),
    null,
  );
  const handled = useRef<ActionResult<T> | null>(null);

  useEffect(() => {
    if (!state || handled.current === state) return;
    handled.current = state;
    if (state.ok) {
      if (state.message) toast.success(state.message);
      if (resetOnSuccess) formRef.current?.reset();
      onDone?.(state as ActionResult<T> & { ok: true });
    }
  }, [state, onDone, resetOnSuccess]);

  return (
    <form
      ref={formRef}
      action={formAction}
      className={cn("flex flex-col gap-3", className)}
      aria-label={ariaLabel}
    >
      {typeof children === "function" ? children(state) : children}
      {state && !state.ok ? (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

/** 보내는 동안 막히는 제출 버튼 */
export function SubmitButton({
  children,
  pendingLabel,
  variant,
  size,
  className,
  disabled,
}: {
  children: React.ReactNode;
  pendingLabel?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  size?: React.ComponentProps<typeof Button>["size"];
  className?: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant={variant}
      size={size}
      className={className}
      disabled={pending || disabled}
      aria-disabled={pending || disabled}
    >
      {pending && pendingLabel ? pendingLabel : children}
    </Button>
  );
}

/** 칸 오류 문구 */
export function FieldErrorText({
  id,
  message,
}: {
  id: string;
  message?: string;
}) {
  if (!message) return null;
  return (
    <p id={id} className="text-xs text-destructive">
      {message}
    </p>
  );
}
