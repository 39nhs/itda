"use client";

/**
 * 운영 고도화(X14) 탭의 입력 폼들. 저장은 ./actions.ts의 서버 액션이 하고, 화면 갱신은 refresh()가 한다.
 */
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import {
  ConfirmDialog,
  FormDialog,
} from "@/components/staff-ops/confirm-dialog";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { toKstIsoString } from "@/lib/datetime";
import { formatPeriods, type AnnualCalendar } from "@/lib/ext-ops/calendar";
import type { MaintenanceScope } from "@/lib/ext-ops/site-gate";
import { t } from "@/lib/i18n";
import {
  deleteNoticeAction,
  requeueMailAction,
  resetTemplateAction,
  saveCalendarAction,
  saveChangelogAction,
  saveNoticeAction,
  saveTemplateAction,
  setMaintenanceAction,
  setQueueAction,
  startViewAsAction,
} from "./actions";

/** UTC ISO → datetime-local 칸 값(한국 시간) */
function kstInput(iso: string | null | undefined): string {
  return iso ? toKstIsoString(iso).slice(0, 16) : "";
}

// ─────────────── 점검 모드 ───────────────

export function MaintenanceForm({
  scope,
  message,
  endsAt,
}: {
  scope: MaintenanceScope;
  message: string;
  endsAt: string | null;
}) {
  return (
    <ActionForm action={setMaintenanceAction} className="max-w-xl">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">
          {t("staff.extops.maintenance.scopeLabel")}
        </legend>
        {(["off", "apply", "all"] as const).map((s) => (
          <label key={s} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="scope"
              value={s}
              defaultChecked={scope === s}
              className="size-4 accent-primary"
            />
            {t(`staff.extops.maintenance.scope.${s}`)}
          </label>
        ))}
        <p className="text-xs text-muted-foreground">
          {t("staff.extops.maintenance.confirmAll")}
        </p>
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="mt-message">
          {t("staff.extops.maintenance.message")}
        </Label>
        <Textarea
          id="mt-message"
          name="message"
          defaultValue={message}
          maxLength={500}
          placeholder={t("staff.extops.maintenance.messageHint")}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="mt-ends">{t("staff.extops.maintenance.endsAt")}</Label>
        <Input
          id="mt-ends"
          name="ends_at"
          type="datetime-local"
          defaultValue={kstInput(endsAt)}
          className="w-60"
        />
      </div>
      <SubmitButton
        className="w-fit"
        pendingLabel={t("staff.extops.common.saving")}
      >
        {t("staff.extops.maintenance.save")}
      </SubmitButton>
    </ActionForm>
  );
}

export function QueueToggle({ enabled }: { enabled: boolean }) {
  return (
    <ActionForm action={setQueueAction} className="flex-row items-center">
      <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
      <SubmitButton
        variant={enabled ? "outline" : "default"}
        pendingLabel={t("staff.extops.common.saving")}
      >
        {enabled
          ? t("staff.extops.queue.turnOff")
          : t("staff.extops.queue.turnOn")}
      </SubmitButton>
    </ActionForm>
  );
}

// ─────────────── 메일 발송 큐 ───────────────

export function RequeueButton({ id }: { id: string }) {
  return (
    <ConfirmDialog
      trigger={t("staff.extops.mail.requeue")}
      title={t("staff.extops.mail.requeueTitle")}
      description={t("staff.extops.mail.requeueBody")}
      confirmLabel={t("staff.extops.mail.requeue")}
      action={requeueMailAction}
      hidden={{ id }}
    />
  );
}

// ─────────────── 공지 배너 ───────────────

export type NoticeFormValue = {
  id: string;
  body: string;
  audience: "graduate" | "staff" | "all";
  tone: "info" | "warning";
  starts_at: string;
  ends_at: string;
};

function NoticeForm({
  notice,
  onDone,
}: {
  notice: NoticeFormValue | null;
  onDone: () => void;
}) {
  // 새 공지는 화면에서 id를 만든다: 두 번 눌러도 한 건 (멱등)
  const [id] = useState(() => notice?.id ?? crypto.randomUUID());
  return (
    <ActionForm action={saveNoticeAction} onDone={onDone}>
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`nb-body-${id}`}>
          {t("staff.extops.notices.body")}
        </Label>
        <Textarea
          id={`nb-body-${id}`}
          name="body"
          required
          maxLength={300}
          defaultValue={notice?.body ?? ""}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`nb-aud-${id}`}>
            {t("staff.extops.notices.audience")}
          </Label>
          <select
            id={`nb-aud-${id}`}
            name="audience"
            defaultValue={notice?.audience ?? "graduate"}
            className={nativeSelectClass}
          >
            {(["graduate", "staff", "all"] as const).map((a) => (
              <option key={a} value={a}>
                {t(`staff.extops.notices.audienceOptions.${a}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`nb-tone-${id}`}>
            {t("staff.extops.notices.tone")}
          </Label>
          <select
            id={`nb-tone-${id}`}
            name="tone"
            defaultValue={notice?.tone ?? "info"}
            className={nativeSelectClass}
          >
            {(["info", "warning"] as const).map((a) => (
              <option key={a} value={a}>
                {t(`staff.extops.notices.toneOptions.${a}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`nb-start-${id}`}>
            {t("staff.extops.notices.startsAt")}
          </Label>
          <Input
            id={`nb-start-${id}`}
            name="starts_at"
            type="datetime-local"
            required
            defaultValue={kstInput(notice?.starts_at)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`nb-end-${id}`}>
            {t("staff.extops.notices.endsAt")}
          </Label>
          <Input
            id={`nb-end-${id}`}
            name="ends_at"
            type="datetime-local"
            required
            defaultValue={kstInput(notice?.ends_at)}
          />
        </div>
      </div>
      <SubmitButton
        className="w-fit"
        pendingLabel={t("staff.extops.common.saving")}
      >
        {t("staff.extops.notices.save")}
      </SubmitButton>
    </ActionForm>
  );
}

export function NoticeDialog({ notice }: { notice: NoticeFormValue | null }) {
  return (
    <FormDialog
      trigger={
        notice ? t("staff.extops.notices.edit") : t("staff.extops.notices.add")
      }
      triggerVariant={notice ? "outline" : "default"}
      triggerSize={notice ? "sm" : "default"}
      title={
        notice ? t("staff.extops.notices.edit") : t("staff.extops.notices.add")
      }
      wide
    >
      {(close) => <NoticeForm notice={notice} onDone={close} />}
    </FormDialog>
  );
}

export function DeleteNoticeButton({ id }: { id: string }) {
  return (
    <ConfirmDialog
      trigger={t("staff.extops.common.delete")}
      title={t("staff.extops.notices.deleteTitle")}
      description={t("staff.extops.notices.deleteBody")}
      confirmLabel={t("staff.extops.common.delete")}
      confirmVariant="destructive"
      action={deleteNoticeAction}
      hidden={{ id }}
    />
  );
}

// ─────────────── 알림 문구 ───────────────

export function TemplateDialog({
  type,
  subject,
  body,
  codeSubject,
  customized,
}: {
  type: string;
  subject: string;
  body: string;
  codeSubject: string;
  customized: boolean;
}) {
  return (
    <FormDialog
      trigger={t("staff.extops.templates.edit")}
      title={t("staff.extops.templates.editTitle", { type })}
      description={t("staff.extops.templates.varsHint")}
      wide
    >
      {(close) => (
        <div className="flex flex-col gap-4">
          <ActionForm action={saveTemplateAction} onDone={close}>
            <input type="hidden" name="type" value={type} />
            <p className="text-xs text-muted-foreground">
              {t("staff.extops.templates.codeSubject", {
                subject: codeSubject,
              })}
            </p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`tpl-subject-${type}`}>
                {t("staff.extops.templates.subject")}
              </Label>
              <Input
                id={`tpl-subject-${type}`}
                name="subject"
                required
                maxLength={200}
                defaultValue={subject}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`tpl-body-${type}`}>
                {t("staff.extops.templates.body")}
              </Label>
              <Textarea
                id={`tpl-body-${type}`}
                name="body"
                required
                rows={8}
                maxLength={4000}
                defaultValue={body}
              />
            </div>
            <SubmitButton
              className="w-fit"
              pendingLabel={t("staff.extops.common.saving")}
            >
              {t("staff.extops.templates.save")}
            </SubmitButton>
          </ActionForm>
          {customized ? (
            <ActionForm action={resetTemplateAction} onDone={close}>
              <input type="hidden" name="type" value={type} />
              <SubmitButton variant="outline" className="w-fit">
                {t("staff.extops.templates.reset")}
              </SubmitButton>
            </ActionForm>
          ) : null}
        </div>
      )}
    </FormDialog>
  );
}

// ─────────────── 연간 운영 캘린더 ───────────────

export function CalendarForm({ calendar }: { calendar: AnnualCalendar }) {
  return (
    <ActionForm action={saveCalendarAction}>
      <ul className="flex flex-col gap-3">
        {calendar.items.map((item) => (
          <li
            key={item.key}
            className="grid gap-3 rounded-lg border p-4 lg:grid-cols-[1fr_1fr]"
          >
            <div className="flex flex-col gap-1 text-sm">
              <h3 className="font-semibold">
                {t(`staff.extops.calendar.items.${item.key}.when`)}
              </h3>
              <p>
                <span className="text-muted-foreground">
                  {t("staff.extops.calendar.system")}:{" "}
                </span>
                {t(`staff.extops.calendar.items.${item.key}.system`)}
              </p>
              <p>
                <span className="text-muted-foreground">
                  {t("staff.extops.calendar.admin")}:{" "}
                </span>
                {t(`staff.extops.calendar.items.${item.key}.admin`)}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              {item.key === "monthly" ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="cal-day-monthly">
                    {t("staff.extops.calendar.day")}
                  </Label>
                  <Input
                    id="cal-day-monthly"
                    name="day_monthly"
                    type="number"
                    min={1}
                    max={28}
                    defaultValue={item.day_of_month ?? 1}
                    className="w-24"
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={`cal-${item.key}`}>
                    {t("staff.extops.calendar.periods")}
                  </Label>
                  <Input
                    id={`cal-${item.key}`}
                    name={`periods_${item.key}`}
                    defaultValue={formatPeriods(item.periods)}
                    aria-describedby="cal-periods-hint"
                  />
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`cal-note-${item.key}`}>
                  {t("staff.extops.calendar.note")}
                </Label>
                <Input
                  id={`cal-note-${item.key}`}
                  name={`note_${item.key}`}
                  maxLength={200}
                  defaultValue={item.note}
                />
              </div>
            </div>
          </li>
        ))}
      </ul>
      <p id="cal-periods-hint" className="text-xs text-muted-foreground">
        {t("staff.extops.calendar.periodsHint")}
      </p>
      <SubmitButton
        className="w-fit"
        pendingLabel={t("staff.extops.common.saving")}
      >
        {t("staff.extops.calendar.save")}
      </SubmitButton>
    </ActionForm>
  );
}

// ─────────────── 변경 내역 ───────────────

export function ChangelogForm({ today }: { today: string }) {
  return (
    <ActionForm
      action={saveChangelogAction}
      resetOnSuccess
      className="max-w-xl"
    >
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cl-version">
            {t("staff.extops.changelog.version")}
          </Label>
          <Input
            id="cl-version"
            name="version"
            required
            maxLength={40}
            className="w-40"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cl-date">
            {t("staff.extops.changelog.releasedOn")}
          </Label>
          <Input
            id="cl-date"
            name="released_on"
            type="date"
            required
            defaultValue={today}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="cl-title">
          {t("staff.extops.changelog.entryTitle")}
        </Label>
        <Input id="cl-title" name="title" required maxLength={120} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="cl-body">{t("staff.extops.changelog.body")}</Label>
        <Textarea id="cl-body" name="body" maxLength={4000} rows={4} />
      </div>
      <SubmitButton
        className="w-fit"
        pendingLabel={t("staff.extops.common.saving")}
      >
        {t("staff.extops.changelog.save")}
      </SubmitButton>
    </ActionForm>
  );
}

// ─────────────── 졸업생 화면 보기 ───────────────

export function ViewAsForm() {
  return (
    <ActionForm action={startViewAsAction} className="max-w-xl">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="va-no">{t("staff.extops.viewAs.studentNo")}</Label>
        <Input
          id="va-no"
          name="student_no"
          required
          maxLength={40}
          className="w-48"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="va-reason">{t("staff.extops.viewAs.reason")}</Label>
        <Input
          id="va-reason"
          name="reason"
          required
          minLength={2}
          maxLength={200}
          placeholder={t("staff.extops.viewAs.reasonHint")}
        />
      </div>
      <SubmitButton
        className="w-fit"
        pendingLabel={t("staff.extops.common.saving")}
      >
        {t("staff.extops.viewAs.start")}
      </SubmitButton>
    </ActionForm>
  );
}
