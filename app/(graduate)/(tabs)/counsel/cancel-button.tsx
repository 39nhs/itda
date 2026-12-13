"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { FormMessage } from "@/components/support/form-message";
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
import { useT } from "@/lib/i18n-client";
import { isLateCancel } from "@/lib/support/counsel";
import { cancelCounselingAction } from "./actions";

/** 예약 취소 확인 대화상자. 시작 n시간 전이 지났으면 늦은 취소로 남는다고 먼저 알려 준다. */
export function CancelSessionButton({
  sessionId,
  scheduledAt,
  summary,
  freeCancelHours,
}: {
  sessionId: string;
  scheduledAt: string;
  /** "12월 15일 (화) 14:00 KST 진로 상담" */
  summary: { when: string; kind: string };
  freeCancelHours: number;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [late, setLate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onOpenChange(next: boolean) {
    if (next) {
      setLate(isLateCancel(scheduledAt, Date.now(), freeCancelHours));
      setError(null);
    }
    setOpen(next);
  }

  function confirm() {
    startTransition(async () => {
      const r = await cancelCounselingAction(sessionId);
      if (!r.ok) {
        setError(r.message);
        return;
      }
      setOpen(false);
      toast.success(
        r.data.late
          ? t("graduate.support.counsel.mySessions.lateCancelled")
          : t("graduate.support.counsel.mySessions.cancelled"),
      );
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-11">
          {t("graduate.support.counsel.mySessions.cancel")}
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            {t("graduate.support.counsel.mySessions.cancelTitle")}
          </DialogTitle>
          <DialogDescription>
            {t("graduate.support.counsel.mySessions.cancelBody", summary)}
          </DialogDescription>
        </DialogHeader>
        <p
          className={
            late
              ? "rounded-lg bg-muted p-3 text-sm font-medium"
              : "text-sm text-muted-foreground"
          }
        >
          {late
            ? t("graduate.support.counsel.mySessions.cancelLate", {
                hours: freeCancelHours,
              })
            : t("graduate.support.counsel.mySessions.cancelFree", {
                hours: freeCancelHours,
              })}
        </p>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" className="h-11">
              {t("graduate.support.counsel.mySessions.cancelKeep")}
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            className="h-11"
            onClick={confirm}
            disabled={pending}
          >
            {pending
              ? t("graduate.support.counsel.mySessions.cancelling")
              : t("graduate.support.counsel.mySessions.cancelConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
