"use client";

/**
 * 온보딩 4단계: 연락 선호. 채널(MVP는 메일·전화, 알림톡은 확장), 빈도(월 1회·격주·필요할 때만),
 * 연락 금지 시간. 기본값은 월 1회 메일, 연락 금지 시간은 알림 정책의 야간 발송 금지와 같은 22~08시(임의).
 */
import { useActionState, useId, useState } from "react";
import { Choice, ChoiceGroup } from "@/components/onboarding/choice";
import { FormMessage, SubmitButton } from "@/components/onboarding/form-parts";
import { CONTACT_CHANNEL_PREF, CONTACT_FREQUENCY } from "@/lib/codes";
import { useT } from "@/lib/i18n-client";
import {
  DEFAULT_QUIET_HOURS,
  QUIET_HOUR_OPTIONS,
  isQuietHour,
} from "@/lib/onboarding/signup-steps";
import { saveContactAction, type StepFormState } from "./actions";
import { StepHeader } from "./step-header";

const initial: StepFormState = { status: "idle" };

const selectClass =
  "h-11 w-full rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

function readQuiet(prefs: Record<string, unknown> | null): {
  on: boolean;
  start: string;
  end: string;
} {
  const q = prefs?.quiet_hours as
    { start?: unknown; end?: unknown } | null | undefined;
  if (prefs && "quiet_hours" in prefs && q === null)
    return { on: false, ...DEFAULT_QUIET_HOURS };
  const start =
    typeof q?.start === "string" && isQuietHour(q.start)
      ? q.start
      : DEFAULT_QUIET_HOURS.start;
  const end =
    typeof q?.end === "string" && isQuietHour(q.end)
      ? q.end
      : DEFAULT_QUIET_HOURS.end;
  return { on: true, start, end };
}

export function ContactStep({
  pendingApproval,
  prefs,
}: {
  pendingApproval: boolean;
  prefs: Record<string, unknown> | null;
}) {
  const t = useT();
  const [state, action, pending] = useActionState(saveContactAction, initial);
  const id = useId();
  const quietDefault = readQuiet(prefs);
  const [quietOn, setQuietOn] = useState(quietDefault.on);
  const rawChannel = prefs?.channel;
  const rawFrequency = prefs?.frequency;
  const channel = CONTACT_CHANNEL_PREF.isCode(rawChannel)
    ? rawChannel
    : "email";
  const frequency = CONTACT_FREQUENCY.isCode(rawFrequency)
    ? rawFrequency
    : "monthly";
  const errors = state.fieldErrors ?? {};

  return (
    <div className="flex flex-col gap-6">
      <StepHeader
        step="contact"
        heading={t("graduate.onboarding.signup.contact.heading")}
        lead={t("graduate.onboarding.signup.contact.lead")}
      />
      {pendingApproval && (
        <FormMessage
          tone="info"
          title={t("graduate.onboarding.signup.pending.title")}
        >
          {t("graduate.onboarding.signup.pending.body")}
        </FormMessage>
      )}
      {state.message && <FormMessage tone="error">{state.message}</FormMessage>}
      <form action={action} noValidate className="flex flex-col gap-8">
        <ChoiceGroup
          legend={t("graduate.onboarding.signup.contact.channel")}
          hint={t("graduate.onboarding.signup.contact.channelNote")}
          hintId={`${id}-channel-hint`}
          error={errors.channel}
          errorId={`${id}-channel-error`}
          columns={2}
        >
          {CONTACT_CHANNEL_PREF.options.map((o) => (
            <Choice
              key={o.value}
              id={`${id}-channel-${o.value}`}
              type="radio"
              name="channel"
              value={o.value}
              defaultChecked={o.value === channel}
              label={o.label}
            />
          ))}
        </ChoiceGroup>

        <ChoiceGroup
          legend={t("graduate.onboarding.signup.contact.frequency")}
          hint={t("graduate.onboarding.signup.contact.frequencyHint")}
          hintId={`${id}-frequency-hint`}
          error={errors.frequency}
          errorId={`${id}-frequency-error`}
        >
          {CONTACT_FREQUENCY.options.map((o) => (
            <Choice
              key={o.value}
              id={`${id}-frequency-${o.value}`}
              type="radio"
              name="frequency"
              value={o.value}
              defaultChecked={o.value === frequency}
              label={o.label}
            />
          ))}
        </ChoiceGroup>

        <fieldset
          className="flex flex-col gap-3"
          aria-describedby={`${id}-quiet-hint`}
        >
          <legend className="mb-1 text-base font-semibold">
            {t("graduate.onboarding.signup.contact.quietTitle")}
          </legend>
          <p
            id={`${id}-quiet-hint`}
            className="-mt-2 text-sm text-muted-foreground"
          >
            {t("graduate.onboarding.signup.contact.quietHint")}
          </p>
          <Choice
            id={`${id}-quiet`}
            type="checkbox"
            name="quiet"
            checked={quietOn}
            onChange={(e) => setQuietOn(e.target.checked)}
            label={t("graduate.onboarding.signup.contact.quietToggle")}
          />
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-2">
              <label htmlFor={`${id}-start`} className="text-sm font-medium">
                {t("graduate.onboarding.signup.contact.quietStart")}
              </label>
              <select
                id={`${id}-start`}
                name="quietStart"
                defaultValue={quietDefault.start}
                disabled={!quietOn}
                className={selectClass}
              >
                {QUIET_HOUR_OPTIONS.map((h) => (
                  <option key={h} value={h}>
                    {t("graduate.onboarding.signup.contact.hourOption", {
                      hour: Number(h.slice(0, 2)),
                    })}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor={`${id}-end`} className="text-sm font-medium">
                {t("graduate.onboarding.signup.contact.quietEnd")}
              </label>
              <select
                id={`${id}-end`}
                name="quietEnd"
                defaultValue={quietDefault.end}
                disabled={!quietOn}
                className={selectClass}
              >
                {QUIET_HOUR_OPTIONS.map((h) => (
                  <option key={h} value={h}>
                    {t("graduate.onboarding.signup.contact.hourOption", {
                      hour: Number(h.slice(0, 2)),
                    })}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {errors.quiet && (
            <p className="text-sm font-medium text-destructive" role="alert">
              {errors.quiet}
            </p>
          )}
        </fieldset>

        <SubmitButton
          pending={pending}
          pendingText={t("graduate.onboarding.common.saving")}
        >
          {t("graduate.onboarding.signup.contact.submit")}
        </SubmitButton>
      </form>
    </div>
  );
}
