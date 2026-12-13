"use client";

import { useId, useMemo, useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { ChoiceChip } from "@/components/support/choice-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatKstShort, formatKstTime } from "@/lib/datetime";
import { useT } from "@/lib/i18n-client";
import {
  COUNSELING_CHANNELS,
  COUNSELING_KINDS,
  firstAvailableDay,
  type CounselingChannel,
  type CounselingKind,
  type SlotDay,
} from "@/lib/support/counsel";
import { bookCounselingAction } from "./actions";

const QUESTION_MAX = 200;

const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** 영어 화면(확장 X13)의 요일. 날짜 키("2026-12-14", KST 날짜)로 계산한다. */
function weekdayEn(dateKey: string): string {
  return WEEKDAYS_EN[new Date(`${dateKey}T12:00:00Z`).getUTCDay()] ?? "";
}

type Message = { tone: "success" | "error"; text: string } | null;

/** 상담 예약: 유형 → 날짜 → 시간 → 방식 → 사전 질문 */
export function CounselBookingForm({
  days,
  approvalRequired,
  manyCounselors,
}: {
  days: SlotDay[];
  approvalRequired: boolean;
  manyCounselors: boolean;
}) {
  const t = useT();
  const ids = useId();
  const [kind, setKind] = useState<CounselingKind | null>(null);
  const [dateKey, setDateKey] = useState<string | null>(() =>
    firstAvailableDay(days),
  );
  const [slotId, setSlotId] = useState<string | null>(null);
  const [channel, setChannel] = useState<CounselingChannel | null>(null);
  const [question, setQuestion] = useState("");
  const [message, setMessage] = useState<Message>(null);
  const [pending, startTransition] = useTransition();

  const day = days.find((d) => d.key === dateKey) ?? null;
  const slot = useMemo(
    () => day?.slots.find((s) => s.slot_id === slotId) ?? null,
    [day, slotId],
  );
  // 슬롯에 방식이 정해져 있으면 그 방식만 쓸 수 있다
  const effectiveChannel = slot?.channel ?? channel;
  const hasAnySlot = days.some((d) => d.slots.length > 0);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!kind)
      return setMessage({
        tone: "error",
        text: t("graduate.support.counsel.needKind"),
      });
    if (!slot)
      return setMessage({
        tone: "error",
        text: t("graduate.support.counsel.needSlot"),
      });
    if (!effectiveChannel)
      return setMessage({
        tone: "error",
        text: t("graduate.support.counsel.needChannel"),
      });
    setMessage(null);
    startTransition(async () => {
      const r = await bookCounselingAction({
        slotId: slot.slot_id,
        channel: effectiveChannel,
        kind,
        question: question.trim() || null,
      });
      if (!r.ok) {
        if (r.code === "slot_taken" || r.code === "booking_closed")
          setSlotId(null);
        setMessage({ tone: "error", text: r.message });
        return;
      }
      const when = r.data.scheduled_at
        ? formatKstShort(r.data.scheduled_at, t.locale)
        : "";
      setMessage({
        tone: "success",
        text:
          r.data.status === "pending_approval"
            ? t("graduate.support.counsel.pendingApproval")
            : r.data.status === "contact_today"
              ? t("graduate.support.counsel.contactToday.sent")
              : t("graduate.support.counsel.booked", { when }),
      });
      setSlotId(null);
      setQuestion("");
    });
  }

  if (!hasAnySlot) {
    return (
      <>
        {message ? (
          <FormMessage tone={message.tone}>{message.text}</FormMessage>
        ) : null}
        <FormMessage tone="info">
          {t("graduate.support.counsel.noSlots")}
        </FormMessage>
      </>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      {approvalRequired ? (
        <FormMessage tone="info">
          {t("graduate.support.counsel.approvalNotice")}
        </FormMessage>
      ) : null}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">
          {t("graduate.support.counsel.kindLegend")}
        </legend>
        <div className="grid grid-cols-2 gap-2">
          {COUNSELING_KINDS.map((k) => (
            <ChoiceChip
              key={k}
              name={`${ids}-kind`}
              value={k}
              checked={kind === k}
              onChange={() => setKind(k)}
            >
              {t(`graduate.support.counsel.kinds.${k}`)}
            </ChoiceChip>
          ))}
        </div>
        {kind === "wellbeing" ? (
          <p className="text-sm text-muted-foreground">
            {t("graduate.support.counsel.kindHints.wellbeing")}
          </p>
        ) : null}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">
          {t("graduate.support.counsel.dateLegend")}
        </legend>
        <div className="-mx-4 overflow-x-auto px-4 pb-1">
          <div className="flex w-max gap-2">
            {days.map((d) => (
              <ChoiceChip
                key={d.key}
                name={`${ids}-date`}
                value={d.key}
                checked={dateKey === d.key}
                disabled={d.slots.length === 0}
                onChange={() => {
                  setDateKey(d.key);
                  setSlotId(null);
                }}
                className="w-20 shrink-0"
              >
                <span>
                  {t("graduate.support.counsel.dateOption", {
                    month: d.month,
                    day: d.day,
                    weekday: t.locale === "en" ? weekdayEn(d.key) : d.weekday,
                  })}
                </span>
                <span className="text-xs font-normal text-muted-foreground">
                  {d.slots.length > 0
                    ? t("graduate.support.counsel.dateSlots", {
                        count: d.slots.length,
                      })
                    : t("graduate.support.counsel.dateNoSlots")}
                </span>
              </ChoiceChip>
            ))}
          </div>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">
          {t("graduate.support.counsel.timeLegend")}
        </legend>
        {day && day.slots.length > 0 ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {day.slots.map((s) => {
              const time = formatKstTime(s.starts_at, t.locale);
              return (
                <ChoiceChip
                  key={s.slot_id}
                  name={`${ids}-slot`}
                  value={s.slot_id}
                  checked={slotId === s.slot_id}
                  onChange={() => setSlotId(s.slot_id)}
                >
                  {manyCounselors && s.counselor_name
                    ? t("graduate.support.counsel.timeWithCounselor", {
                        time,
                        counselor: s.counselor_name,
                      })
                    : time}
                </ChoiceChip>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("graduate.support.counsel.pickDateFirst")}
          </p>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">
          {t("graduate.support.counsel.channelLegend")}
        </legend>
        {slot?.channel ? (
          <p className="text-sm">
            {t("graduate.support.counsel.channelFixed", {
              channel: t(`graduate.support.counsel.channels.${slot.channel}`),
            })}
          </p>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {COUNSELING_CHANNELS.map((c) => (
              <ChoiceChip
                key={c}
                name={`${ids}-channel`}
                value={c}
                checked={channel === c}
                onChange={() => setChannel(c)}
              >
                {t(`graduate.support.counsel.channels.${c}`)}
              </ChoiceChip>
            ))}
          </div>
        )}
        {effectiveChannel ? (
          <p className="text-sm text-muted-foreground">
            {t(`graduate.support.counsel.channelHints.${effectiveChannel}`)}
          </p>
        ) : null}
      </fieldset>

      <div className="flex flex-col gap-2">
        <label htmlFor={`${ids}-question`} className="font-medium">
          {t("graduate.support.counsel.questionLabel")}
        </label>
        <Input
          id={`${ids}-question`}
          value={question}
          maxLength={QUESTION_MAX}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t("graduate.support.counsel.questionPlaceholder")}
          aria-describedby={`${ids}-question-hint`}
          className="h-11"
        />
        <p
          id={`${ids}-question-hint`}
          className="text-sm text-muted-foreground"
        >
          {t("graduate.support.counsel.questionHint")}
        </p>
      </div>

      {message ? (
        <FormMessage tone={message.tone}>{message.text}</FormMessage>
      ) : null}

      <Button
        type="submit"
        size="lg"
        className="h-11 w-full"
        disabled={pending}
      >
        {pending
          ? t("graduate.support.counsel.submitting")
          : t("graduate.support.counsel.submit")}
      </Button>
    </form>
  );
}
