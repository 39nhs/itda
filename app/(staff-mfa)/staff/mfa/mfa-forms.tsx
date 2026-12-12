"use client";

import { useActionState, useState, useTransition } from "react";
import {
  FormMessage,
  SubmitButton,
  TextField,
} from "@/components/onboarding/form-parts";
import { Button } from "@/components/ui/button";
import { MFA_COPY } from "@/lib/security/preprod-copy";
import {
  startTotpEnrollment,
  verifyTotp,
  type EnrollState,
  type VerifyState,
} from "./actions";

const idle: VerifyState = { status: "idle" };

/** 6자리 코드 입력. factorId가 있으면 등록 확인, 없으면 등록한 OTP로 확인 */
export function TotpCodeForm({
  next,
  factorId,
}: {
  next: string;
  factorId?: string;
}) {
  const [state, action, pending] = useActionState(verifyTotp, idle);
  const error = state.status === "error" ? MFA_COPY.errors[state.code] : null;
  return (
    <form action={action} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="next" value={next} />
      {factorId && <input type="hidden" name="factorId" value={factorId} />}
      <TextField
        name="code"
        label={MFA_COPY.codeLabel}
        hint={MFA_COPY.codeHint}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={7}
        required
        autoFocus
        error={error}
      />
      <SubmitButton pending={pending} pendingText={MFA_COPY.submitting}>
        {MFA_COPY.submit}
      </SubmitButton>
    </form>
  );
}

/** OTP 앱 등록: 시작 → QR·설정 키 → 첫 코드 확인 */
export function TotpEnroll({ next }: { next: string }) {
  const [enroll, setEnroll] = useState<EnrollState>({ status: "idle" });
  const [pending, startTransition] = useTransition();

  if (enroll.status === "ready") {
    return (
      <div className="flex flex-col gap-5">
        <p>{MFA_COPY.enrollScan}</p>
        {/* Supabase가 만든 SVG data URL이라 next/image 최적화 대상이 아니다 (CSP img-src data: 허용) */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={enroll.qrCode}
          alt={MFA_COPY.qrAlt}
          width={200}
          height={200}
          className="size-50 self-center rounded-md border bg-white p-2"
        />
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">{MFA_COPY.secretLabel}</p>
          <code className="rounded-md bg-muted px-3 py-2 font-mono text-sm break-all select-all">
            {enroll.secret}
          </code>
        </div>
        <TotpCodeForm next={next} factorId={enroll.factorId} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <p>{MFA_COPY.enrollIntro}</p>
      {enroll.status === "error" && (
        <FormMessage tone="error">{MFA_COPY.errors[enroll.code]}</FormMessage>
      )}
      <Button
        type="button"
        size="lg"
        className="h-12 w-full text-base"
        disabled={pending}
        aria-disabled={pending}
        onClick={() =>
          startTransition(async () => setEnroll(await startTotpEnrollment()))
        }
      >
        {pending ? MFA_COPY.enrollStarting : MFA_COPY.enrollStart}
      </Button>
    </div>
  );
}
