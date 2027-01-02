"use client";

import { useActionState, useId, useState } from "react";
import { ActionForm, ActionMessage } from "@/components/staff-core/action-form";
import { KstTime, selectClass } from "@/components/staff-core/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  CONTACT_CHANNEL,
  CONTACT_RESULT,
  COUNSELING_CHANNEL,
  COUNSELING_KIND,
} from "@/lib/codes";
import { formatKstShort } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import type { ActionState } from "@/lib/staff-core/action-state";
import {
  createCounselingRecordAction,
  logContactAction,
  recordCrisisContactAction,
  rejectEmploymentAction,
  revealContactAction,
  revealSensitiveAction,
  verifyEmploymentAction,
  type SensitiveNotes,
} from "./actions";

/** 연락처: 가운데를 가려 보여 주고, "보기"를 누르면 전체 값과 감사 로그 */
export function ContactReveal({
  graduateId,
  maskedPhone,
  maskedEmail,
}: {
  graduateId: string;
  maskedPhone: string | null;
  maskedEmail: string | null;
}) {
  const [state, action, pending] = useActionState<
    ActionState<{ phone: string | null; email: string | null }>,
    FormData
  >(revealContactAction, { status: "idle" });
  const revealed = state.status === "ok" ? state.data : undefined;
  const [hidden, setHidden] = useState(false);
  const show = revealed && !hidden;

  return (
    <div className="flex flex-col gap-2">
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">
          {t("staff.core.graduate.profile.phone")}
        </dt>
        <dd className="font-mono">
          {(show ? revealed.phone : maskedPhone) ??
            t("staff.core.graduate.profile.noPhone")}
        </dd>
        <dt className="text-muted-foreground">
          {t("staff.core.graduate.profile.email")}
        </dt>
        <dd className="font-mono break-all">
          {(show ? revealed.email : maskedEmail) ?? "-"}
        </dd>
      </dl>
      {show ? (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setHidden(true)}
          >
            {t("staff.core.common.hide")}
          </Button>
        </div>
      ) : (
        <form action={action} onSubmit={() => setHidden(false)}>
          <input type="hidden" name="graduateId" value={graduateId} />
          <Button type="submit" variant="outline" size="sm" disabled={pending}>
            {t("staff.core.common.show")}
          </Button>
        </form>
      )}
      <p className="text-xs text-muted-foreground">
        {t("staff.core.graduate.profile.revealHint")}
      </p>
      {state.status === "error" && <ActionMessage state={state} />}
    </div>
  );
}

/** 마음 상태·메모: 누를 때만 읽고 감사 로그를 남긴다 */
export function SensitivePanel({ graduateId }: { graduateId: string }) {
  const [state, action, pending] = useActionState<
    ActionState<SensitiveNotes>,
    FormData
  >(revealSensitiveAction, { status: "idle" });
  if (state.status === "ok") {
    const rows = state.data?.rows ?? [];
    return (
      <div className="flex flex-col gap-2">
        <p className="text-xs text-muted-foreground" role="status">
          {state.message}
        </p>
        {state.data?.moodShared === false && (
          <p className="text-sm text-muted-foreground">
            {t("staff.core.graduate.sensitive.moodNotShared")}
          </p>
        )}
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("staff.core.graduate.sensitive.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((r) => (
              <li key={r.id} className="rounded-lg bg-muted p-2 text-sm">
                <div className="flex flex-wrap gap-2">
                  <KstTime
                    value={r.createdAt}
                    format={formatKstShort}
                    className="text-xs text-muted-foreground"
                  />
                  {r.mood !== null && (
                    <span className="font-medium">
                      {t("staff.core.graduate.sensitive.mood", {
                        mood: r.mood,
                      })}
                    </span>
                  )}
                </div>
                {r.memo && (
                  <p className="mt-1 whitespace-pre-wrap">
                    <span className="sr-only">
                      {t("staff.core.graduate.sensitive.memo")}:{" "}
                    </span>
                    {r.memo}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="graduateId" value={graduateId} />
      <p className="text-xs text-muted-foreground">
        {t("staff.core.graduate.sensitive.hint")}
      </p>
      <div>
        <Button type="submit" variant="outline" size="sm" disabled={pending}>
          {t("staff.core.graduate.sensitive.show")}
        </Button>
      </div>
      <ActionMessage state={state} />
    </form>
  );
}

function ChannelResultFields({
  defaultChannel = "phone",
}: {
  defaultChannel?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-sm" htmlFor={`${id}-channel`}>
        {t("staff.core.graduate.contact.channel")}
        <select
          id={`${id}-channel`}
          name="channel"
          defaultValue={defaultChannel}
          className={selectClass}
        >
          {CONTACT_CHANNEL.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="mb-1">
          {t("staff.core.graduate.contact.result")}
        </legend>
        <div className="flex flex-wrap gap-3">
          {CONTACT_RESULT.options.map((o, i) => (
            <label key={o.value} className="flex items-center gap-1">
              <input
                type="radio"
                name="result"
                value={o.value}
                defaultChecked={i === 0}
                required
              />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

export function QuickContactForm({ graduateId }: { graduateId: string }) {
  return (
    <ActionForm
      action={logContactAction}
      submitLabel={t("staff.core.graduate.contact.submit")}
      pendingLabel={t("staff.core.common.saving")}
    >
      <input type="hidden" name="graduateId" value={graduateId} />
      <ChannelResultFields />
    </ActionForm>
  );
}

export function CrisisContactForm({ signalId }: { signalId: string }) {
  return (
    <ActionForm
      action={recordCrisisContactAction}
      submitLabel={t("staff.core.graduate.crisis.record")}
      pendingLabel={t("staff.core.common.saving")}
    >
      <input type="hidden" name="signalId" value={signalId} />
      <ChannelResultFields />
      <p className="text-xs text-muted-foreground">
        {t("staff.core.graduate.crisis.keepOpenHint")}
      </p>
    </ActionForm>
  );
}

export function EmploymentActions({ employmentId }: { employmentId: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      <ActionForm
        action={verifyEmploymentAction}
        submitLabel={t("staff.core.graduate.employment.verify")}
        pendingLabel={t("staff.core.common.saving")}
        size="sm"
      >
        <input type="hidden" name="employmentId" value={employmentId} />
      </ActionForm>
      <ActionForm
        action={rejectEmploymentAction}
        submitLabel={t("staff.core.graduate.employment.reject")}
        pendingLabel={t("staff.core.common.saving")}
        variant="destructive"
        size="sm"
      >
        <input type="hidden" name="employmentId" value={employmentId} />
        <label htmlFor={`${id}-reason`} className="text-sm">
          {t("staff.core.graduate.employment.rejectReason")}
        </label>
        <Input id={`${id}-reason`} name="reason" required maxLength={200} />
      </ActionForm>
    </div>
  );
}

export function NewCounselingForm({ graduateId }: { graduateId: string }) {
  const id = useId();
  return (
    <ActionForm
      action={createCounselingRecordAction}
      submitLabel={t("staff.core.graduate.counseling.new")}
      pendingLabel={t("staff.core.common.saving")}
      variant="secondary"
    >
      <input type="hidden" name="graduateId" value={graduateId} />
      <p className="text-xs text-muted-foreground">
        {t("staff.core.graduate.counseling.newHint")}
      </p>
      <div className="flex flex-wrap gap-3">
        <label
          htmlFor={`${id}-channel`}
          className="flex flex-col gap-1 text-sm"
        >
          {t("staff.core.graduate.counseling.channel")}
          <select
            id={`${id}-channel`}
            name="channel"
            defaultValue="phone"
            className={selectClass}
          >
            <option value="">
              {t("staff.core.graduate.counseling.unspecified")}
            </option>
            {COUNSELING_CHANNEL.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={`${id}-kind`} className="flex flex-col gap-1 text-sm">
          {t("staff.core.graduate.counseling.kind")}
          <select
            id={`${id}-kind`}
            name="kind"
            defaultValue=""
            className={selectClass}
          >
            <option value="">
              {t("staff.core.graduate.counseling.unspecified")}
            </option>
            {COUNSELING_KIND.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </ActionForm>
  );
}
