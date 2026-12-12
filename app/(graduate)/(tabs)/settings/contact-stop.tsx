"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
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
import { refuseContactAction, resumeContactAction } from "./actions";

/** 연락 중단(refuse_contact, 확인 대화상자)과 다시 받기 */
export function ContactStop({ stopped }: { stopped: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<{
    tone: "success" | "error";
    text: string;
    resumed?: boolean;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  function stop() {
    startTransition(async () => {
      const r = await refuseContactAction();
      setOpen(false);
      setMessage(
        r.ok
          ? {
              tone: "success",
              text: t("graduate.support.settings.contact.stopped"),
            }
          : { tone: "error", text: r.message },
      );
    });
  }

  function resume() {
    startTransition(async () => {
      const r = await resumeContactAction();
      setMessage(
        r.ok
          ? {
              tone: "success",
              text: t("graduate.support.settings.contact.resumed"),
              resumed: true,
            }
          : { tone: "error", text: r.message },
      );
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {message ? (
        <FormMessage tone={message.tone}>
          {message.text}
          {message.resumed ? (
            <>
              {" "}
              <Link
                href="/checkin"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                {t("graduate.support.settings.contact.resumeCheckin")}
              </Link>
            </>
          ) : null}
        </FormMessage>
      ) : null}
      {stopped ? (
        <>
          <FormMessage tone="info">
            {t("graduate.support.settings.contact.stoppedState")}
          </FormMessage>
          <Button
            type="button"
            size="lg"
            className="h-11 w-full"
            onClick={resume}
            disabled={pending}
          >
            {pending
              ? t("graduate.support.settings.contact.resuming")
              : t("graduate.support.settings.contact.resume")}
          </Button>
        </>
      ) : (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button
              type="button"
              size="lg"
              variant="destructive"
              className="h-11 w-full"
            >
              {t("graduate.support.settings.contact.stop")}
            </Button>
          </DialogTrigger>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>
                {t("graduate.support.settings.contact.confirmTitle")}
              </DialogTitle>
              <DialogDescription>
                {t("graduate.support.settings.contact.confirmBody")}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline" className="h-11">
                  {t("graduate.support.settings.contact.confirmKeep")}
                </Button>
              </DialogClose>
              <Button
                type="button"
                variant="destructive"
                className="h-11"
                onClick={stop}
                disabled={pending}
              >
                {pending
                  ? t("graduate.support.settings.contact.stopping")
                  : t("graduate.support.settings.contact.confirmStop")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
