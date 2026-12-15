"use client";

import { unstable_rethrow } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { useT } from "@/lib/i18n-client";
import { withdrawAction } from "./actions";

/**
 * 탈퇴 (되돌릴 수 없음): 확인 대화상자에서 체크해야 누를 수 있다.
 * 성공하면 서버 액션이 첫 화면(/?deleted=1)으로 보낸다. 실패하면 이유를 보이고 다시 누를 수 있다(멱등).
 * fileMonths: 올린 파일을 보관하는 개월 수
 */
export function WithdrawButton({ fileMonths }: { fileMonths: number }) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function withdraw() {
    setError(null);
    startTransition(async () => {
      try {
        const r = await withdrawAction(agreed);
        if (r && !r.ok) setError(r.message);
      } catch (e) {
        unstable_rethrow(e); // 성공했을 때의 redirect
        setError(t("graduate.support.settings.withdraw.errors.failed"));
      }
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        setAgreed(false);
        setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          size="lg"
          variant="outline"
          className="h-11 w-fit"
        >
          {t("graduate.support.settings.withdraw.button")}
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            {t("graduate.support.settings.withdraw.confirmTitle")}
          </DialogTitle>
          <DialogDescription>
            {t("graduate.support.settings.withdraw.confirmBody", {
              months: fileMonths,
            })}
          </DialogDescription>
        </DialogHeader>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <div className="flex min-h-11 items-center gap-3">
          <Checkbox
            id={id}
            checked={agreed}
            onCheckedChange={(v) => setAgreed(v === true)}
            disabled={pending}
          />
          <Label htmlFor={id} className="leading-relaxed">
            {t("graduate.support.settings.withdraw.confirmCheck")}
          </Label>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={pending}
            >
              {t("graduate.support.settings.withdraw.keep")}
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            className="h-11"
            onClick={withdraw}
            disabled={pending || !agreed}
          >
            {pending
              ? t("graduate.support.settings.withdraw.pending")
              : t("graduate.support.settings.withdraw.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
