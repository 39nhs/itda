"use client";

/** 기업 파트너 관리(관리자) 폼: 협약 기업, 담당자 초대·잠금 풀기, 공고 게시·수정 요청 */
import Link from "next/link";
import { useId } from "react";
import {
  ActionForm,
  FieldErrorText,
  SubmitButton,
} from "@/components/staff-ops/action-form";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/lib/i18n";
import type { PartnerRow } from "@/lib/partners";
import {
  approvePostingAction,
  invitePartnerUserAction,
  requestChangesAction,
  savePartnerAction,
  unlockPartnerUserAction,
} from "./actions";

const S = "staff.partners" as const;

export function PartnerForm({
  partner,
  newId,
}: {
  partner: PartnerRow | null;
  newId: string;
}) {
  const uid = useId();
  const id = partner?.id ?? newId;
  const f = (n: string) => `${uid}-${n}`;
  return (
    <ActionForm
      key={id}
      action={savePartnerAction}
      resetOnSuccess={!partner}
      className="max-w-2xl"
      aria-label={
        partner
          ? t(`${S}.partners.editTitle`, { name: partner.name })
          : t(`${S}.partners.createTitle`)
      }
    >
      {(state) => {
        const err = (k: string) =>
          state && !state.ok ? state.fieldErrors?.[k] : undefined;
        return (
          <>
            <input type="hidden" name="id" value={id} />
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={f("name")}>{t(`${S}.partners.name`)}</Label>
              <Input
                id={f("name")}
                name="name"
                required
                maxLength={100}
                defaultValue={partner?.name ?? ""}
                aria-invalid={!!err("name")}
              />
              <FieldErrorText id={f("name-err")} message={err("name")} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("s")}>
                  {t(`${S}.partners.agreementStartsOn`)}
                </Label>
                <Input
                  id={f("s")}
                  name="agreement_starts_on"
                  type="date"
                  required
                  defaultValue={partner?.agreement_starts_on ?? ""}
                  aria-invalid={!!err("agreement")}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={f("e")}>
                  {t(`${S}.partners.agreementEndsOn`)}
                </Label>
                <Input
                  id={f("e")}
                  name="agreement_ends_on"
                  type="date"
                  required
                  defaultValue={partner?.agreement_ends_on ?? ""}
                  aria-invalid={!!err("agreement")}
                />
                <FieldErrorText id={f("a-err")} message={err("agreement")} />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={f("note")}>{t(`${S}.partners.note`)}</Label>
              <Textarea
                id={f("note")}
                name="note"
                maxLength={500}
                defaultValue={partner?.note ?? ""}
                aria-invalid={!!err("note")}
              />
              <FieldErrorText id={f("note-err")} message={err("note")} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <SubmitButton pendingLabel={t(`${S}.partners.saving`)}>
                {t(`${S}.partners.save`)}
              </SubmitButton>
              {partner ? (
                <Link
                  href="/staff/partners?tab=partners"
                  className="text-sm text-muted-foreground underline-offset-4 hover:underline"
                >
                  {t("partner.common.cancel")}
                </Link>
              ) : null}
            </div>
          </>
        );
      }}
    </ActionForm>
  );
}

export function InviteForm({
  partners,
}: {
  partners: { id: string; name: string }[];
}) {
  const uid = useId();
  const f = (n: string) => `${uid}-${n}`;
  return (
    <ActionForm
      action={invitePartnerUserAction}
      resetOnSuccess
      className="max-w-2xl"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={f("email")}>{t(`${S}.users.email`)}</Label>
          <Input
            id={f("email")}
            name="email"
            type="email"
            required
            maxLength={254}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={f("name")}>{t(`${S}.users.name`)}</Label>
          <Input id={f("name")} name="name" maxLength={100} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={f("partner")}>{t(`${S}.users.partner`)}</Label>
          <select
            id={f("partner")}
            name="partner_id"
            required
            className={nativeSelectClass}
          >
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <SubmitButton pendingLabel={t(`${S}.users.inviting`)}>
          {t(`${S}.users.invite`)}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}

export function UnlockButton({
  userId,
  label,
}: {
  userId: string;
  label: string;
}) {
  return (
    <ActionForm action={unlockPartnerUserAction} className="flex-row">
      <input type="hidden" name="user_id" value={userId} />
      <SubmitButton size="sm" variant="outline">
        <span aria-hidden>{t(`${S}.users.unlock`)}</span>
        <span className="sr-only">
          {t(`${S}.users.unlock`)} {label}
        </span>
      </SubmitButton>
    </ActionForm>
  );
}

export function ReviewForms({ postingId }: { postingId: string }) {
  const uid = useId();
  const f = (n: string) => `${uid}-${n}`;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <ActionForm
        action={approvePostingAction}
        className="rounded-md border p-3"
      >
        <h4 className="text-sm font-semibold">
          {t(`${S}.review.approveTitle`)}
        </h4>
        <p className="text-xs text-muted-foreground">
          {t(`${S}.review.approveDescription`)}
        </p>
        <input type="hidden" name="posting_id" value={postingId} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={f("opens")}>{t(`${S}.review.applyOpensAt`)}</Label>
          <Input
            id={f("opens")}
            name="apply_opens_at"
            type="datetime-local"
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={f("wish")}>{t(`${S}.review.wishOpensAt`)}</Label>
          <Input id={f("wish")} name="wish_opens_at" type="datetime-local" />
        </div>
        <div>
          <SubmitButton pendingLabel={t(`${S}.review.approving`)}>
            {t(`${S}.review.approve`)}
          </SubmitButton>
        </div>
      </ActionForm>
      <ActionForm
        action={requestChangesAction}
        className="rounded-md border p-3"
      >
        <h4 className="text-sm font-semibold">
          {t(`${S}.review.changesTitle`)}
        </h4>
        <input type="hidden" name="posting_id" value={postingId} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={f("reason")}>{t(`${S}.review.reason`)}</Label>
          <Textarea id={f("reason")} name="reason" required maxLength={500} />
        </div>
        <div>
          <SubmitButton
            variant="outline"
            pendingLabel={t(`${S}.review.requesting`)}
          >
            {t(`${S}.review.requestChanges`)}
          </SubmitButton>
        </div>
      </ActionForm>
    </div>
  );
}
