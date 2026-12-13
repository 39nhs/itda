"use client";

/** 선발 결과 이의 신청 대화상자 (졸업생). 서버 액션 submitResultAppealAction → submit_result_appeal */
import { useId, useState } from "react";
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
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import { submitResultAppealAction } from "@/lib/exceptions/actions";
import { useT } from "@/lib/i18n-client";

const P = "graduate.exceptions.resultAppeal";

export function ResultAppealDialog({
  applicationId,
  programTitle,
}: {
  applicationId: string;
  programTitle: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-11">
          {t(`${P}.open`)}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t(`${P}.dialogTitle`, { program: programTitle })}
          </DialogTitle>
          <DialogDescription>{t(`${P}.dialogDescription`)}</DialogDescription>
        </DialogHeader>
        <ActionForm
          action={submitResultAppealAction}
          onDone={() => setOpen(false)}
        >
          <input type="hidden" name="application_id" value={applicationId} />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={reasonId}>{t(`${P}.reasonLabel`)}</Label>
            <Textarea
              id={reasonId}
              name="reason"
              required
              maxLength={1000}
              placeholder={t(`${P}.reasonPlaceholder`)}
            />
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" className="h-11">
                {t(`${P}.close`)}
              </Button>
            </DialogClose>
            <SubmitButton className="h-11" pendingLabel={t(`${P}.sending`)}>
              {t(`${P}.submit`)}
            </SubmitButton>
          </DialogFooter>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
