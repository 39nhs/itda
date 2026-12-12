"use client";

/**
 * 확인 대화상자 + 서버 액션. 되돌릴 수 없는 동작(발표, 폐강, 불참 기록, 비활성화 등) 앞에 쓴다.
 * hidden 값은 폼에 그대로 실려 간다. reasonLabel을 주면 사유 칸(필수)을 보여 준다.
 */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/lib/i18n";
import { ActionForm, SubmitButton, type ServerAction } from "./action-form";

export function ConfirmDialog<T>({
  trigger,
  triggerVariant = "outline",
  triggerSize = "sm",
  triggerDisabled,
  title,
  description,
  children,
  confirmLabel,
  confirmVariant = "default",
  action,
  hidden,
  reasonLabel,
  reasonName = "reason",
  reasonRequired = true,
  confirmDisabled,
}: {
  trigger: React.ReactNode;
  triggerVariant?: React.ComponentProps<typeof Button>["variant"];
  triggerSize?: React.ComponentProps<typeof Button>["size"];
  triggerDisabled?: boolean;
  title: string;
  description?: string;
  children?: React.ReactNode;
  confirmLabel: string;
  confirmVariant?: React.ComponentProps<typeof Button>["variant"];
  action: ServerAction<T>;
  hidden?: Record<string, string>;
  reasonLabel?: string;
  reasonName?: string;
  reasonRequired?: boolean;
  confirmDisabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setKey((k) => k + 1);
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={triggerVariant}
          size={triggerSize}
          disabled={triggerDisabled}
        >
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? (
            <DialogDescription>{description}</DialogDescription>
          ) : null}
        </DialogHeader>
        <ActionForm key={key} action={action} onDone={() => setOpen(false)}>
          {Object.entries(hidden ?? {}).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          {children}
          {reasonLabel ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`confirm-reason-${key}`}>{reasonLabel}</Label>
              <Textarea
                id={`confirm-reason-${key}`}
                name={reasonName}
                required={reasonRequired}
                maxLength={500}
                placeholder={t("staff.ops.common.reasonPlaceholder")}
              />
            </div>
          ) : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t("staff.ops.common.cancel")}
              </Button>
            </DialogClose>
            <SubmitButton
              variant={confirmVariant}
              pendingLabel={t("staff.ops.common.saving")}
              disabled={confirmDisabled}
            >
              {confirmLabel}
            </SubmitButton>
          </DialogFooter>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

/** 폼을 담는 대화상자 (등록·수정) */
export function FormDialog({
  trigger,
  triggerVariant = "outline",
  triggerSize = "sm",
  title,
  description,
  wide = false,
  children,
}: {
  trigger: React.ReactNode;
  triggerVariant?: React.ComponentProps<typeof Button>["variant"];
  triggerSize?: React.ComponentProps<typeof Button>["size"];
  title: string;
  description?: string;
  wide?: boolean;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant={triggerVariant} size={triggerSize}>
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent
        className={
          wide ? "max-h-[90dvh] overflow-y-auto sm:max-w-3xl" : "sm:max-w-md"
        }
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? (
            <DialogDescription>{description}</DialogDescription>
          ) : null}
        </DialogHeader>
        {open ? children(() => setOpen(false)) : null}
      </DialogContent>
    </Dialog>
  );
}
