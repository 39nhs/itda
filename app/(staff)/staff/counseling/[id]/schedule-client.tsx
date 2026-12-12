"use client";

import { useId } from "react";
import { ActionForm } from "@/components/staff-core/action-form";
import { selectClass } from "@/components/staff-core/ui";
import { Input } from "@/components/ui/input";
import { COUNSELING_CHANNEL } from "@/lib/codes";
import { t, type MessageKey } from "@/lib/i18n";
import {
  approveAction,
  closeSlotAction,
  noShowAction,
  openSlotsAction,
  stopRuleAction,
} from "./actions";

export function NoShowButton({
  sessionId,
  label,
}: {
  sessionId: string;
  label?: string;
}) {
  return (
    <ActionForm
      action={noShowAction}
      submitLabel={t("staff.core.counseling.noShow.button")}
      submitAriaLabel={label}
      pendingLabel={t("staff.core.common.saving")}
      confirmMessage={t("staff.core.counseling.noShow.confirm")}
      variant="outline"
      size="sm"
    >
      <input type="hidden" name="sessionId" value={sessionId} />
    </ActionForm>
  );
}

export function ApprovalButtons({
  sessionId,
  name,
}: {
  sessionId: string;
  name: string;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <ActionForm
        action={approveAction}
        submitLabel={t("staff.core.counseling.approval.approve")}
        submitAriaLabel={`${name} ${t("staff.core.counseling.approval.approve")}`}
        size="sm"
      >
        <input type="hidden" name="sessionId" value={sessionId} />
        <input type="hidden" name="decision" value="approve" />
      </ActionForm>
      <ActionForm
        action={approveAction}
        submitLabel={t("staff.core.counseling.approval.reject")}
        submitAriaLabel={`${name} ${t("staff.core.counseling.approval.reject")}`}
        variant="destructive"
        size="sm"
      >
        <input type="hidden" name="sessionId" value={sessionId} />
        <input type="hidden" name="decision" value="reject" />
      </ActionForm>
    </div>
  );
}

export function StopRuleButton({
  ruleId,
  label,
}: {
  ruleId: string;
  label: string;
}) {
  return (
    <ActionForm
      action={stopRuleAction}
      submitLabel={t("staff.core.counseling.slots.stopRule")}
      submitAriaLabel={label}
      variant="outline"
      size="xs"
    >
      <input type="hidden" name="ruleId" value={ruleId} />
    </ActionForm>
  );
}

export function CloseSlotButton({
  slotId,
  booked,
  label,
}: {
  slotId: string;
  booked: boolean;
  label: string;
}) {
  return (
    <ActionForm
      action={closeSlotAction}
      submitLabel={t("staff.core.counseling.slots.close")}
      submitAriaLabel={label}
      confirmMessage={
        booked ? t("staff.core.counseling.slots.closeConfirm") : undefined
      }
      variant={booked ? "destructive" : "ghost"}
      size="xs"
    >
      <input type="hidden" name="slotId" value={slotId} />
    </ActionForm>
  );
}

const WEEKDAYS = ["1", "2", "3", "4", "5", "6", "7"] as const;

export function OpenSlotsForm() {
  const id = useId();
  return (
    <ActionForm
      action={openSlotsAction}
      submitLabel={t("staff.core.counseling.slots.open")}
      pendingLabel={t("staff.core.common.saving")}
    >
      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="mb-1">
          {t("staff.core.counseling.slots.weekdays")}
        </legend>
        <div className="flex flex-wrap gap-3">
          {WEEKDAYS.map((d) => (
            <label key={d} className="flex items-center gap-1">
              <input type="checkbox" name="weekdays" value={d} />
              {t(`staff.core.counseling.weekdays.${d}` as MessageKey)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <label htmlFor={`${id}-start`} className="flex flex-col gap-1 text-sm">
          {t("staff.core.counseling.slots.start")}
          <Input
            id={`${id}-start`}
            name="start"
            type="time"
            step={1800}
            defaultValue="14:00"
            required
            className="w-32"
          />
        </label>
        <label htmlFor={`${id}-end`} className="flex flex-col gap-1 text-sm">
          {t("staff.core.counseling.slots.end")}
          <Input
            id={`${id}-end`}
            name="end"
            type="time"
            step={1800}
            defaultValue="17:00"
            required
            className="w-32"
          />
        </label>
        <label
          htmlFor={`${id}-channel`}
          className="flex flex-col gap-1 text-sm"
        >
          {t("staff.core.counseling.slots.channel")}
          <select
            id={`${id}-channel`}
            name="channel"
            defaultValue=""
            className={selectClass}
          >
            <option value="">
              {t("staff.core.counseling.slots.anyChannel")}
            </option>
            {COUNSELING_CHANNEL.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={`${id}-until`} className="flex flex-col gap-1 text-sm">
          {t("staff.core.counseling.slots.until")}
          <Input id={`${id}-until`} name="until" type="date" className="w-44" />
        </label>
      </div>
    </ActionForm>
  );
}
