"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import {
  ConfirmDialog,
  FormDialog,
} from "@/components/staff-ops/confirm-dialog";
import {
  KstTime,
  OpsNotice,
  OpsSection,
  TableWrap,
  checkboxClass,
  nativeSelectClass,
} from "@/components/staff-ops/ui";
import { DEGREE, USER_ROLE } from "@/lib/codes";
import type {
  DepartmentRow,
  PendingRegistration,
  ReassignmentRow,
  StaffUser,
} from "@/lib/data/staff-ops";
import { t } from "@/lib/i18n";
import type { JobName } from "@/lib/jobs/registry";
import { ROSTER_MAX_BYTES } from "@/lib/staff-ops/roster";
import {
  formatHolidays,
  formatSettingValue,
  settingKind,
} from "@/lib/staff-ops/settings";
import { rerunJob } from "./actions";
import {
  approveRegistrationAction,
  deactivateUserAction,
  importRosterAction,
  inviteCounselorAction,
  loadInviteTargetsAction,
  reassignGraduatesAction,
  requestInvitesAction,
  setCounselorDeptsAction,
  setFeatureFlagAction,
  updateSettingAction,
  upsertDepartmentAction,
  type InviteTarget,
  type RosterImportResult,
} from "./ops-actions";

// ─────────────── 예약 작업 다시 실행 ───────────────

export function RerunJobButton({ jobName }: { jobName: JobName }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const run = () =>
    startTransition(async () => {
      const result = await rerunJob(jobName);
      setOpen(false);
      if (result.ok) {
        if (result.outcome.status === "skipped") {
          toast.message(
            t("staff.ops.system.jobs.rerunSkipped", {
              reason: result.outcome.skipped ?? "",
            }),
          );
        } else {
          toast.success(
            t("staff.ops.system.jobs.rerunDone", {
              processed: result.outcome.processed,
            }),
          );
        }
      } else {
        const base = t(`staff.ops.system.jobs.rerunErrors.${result.error}`);
        const detail = result.outcome?.error ?? result.message;
        toast.error(
          detail
            ? t("staff.ops.system.jobs.rerunFailed", { message: detail })
            : base,
        );
      }
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`${jobName} ${t("staff.ops.system.jobs.rerun")}`}
        >
          {t("staff.ops.system.jobs.rerun")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("staff.ops.system.jobs.rerunConfirmTitle", { job: jobName })}
          </DialogTitle>
          <DialogDescription>
            {t("staff.ops.system.jobs.rerunConfirmBody")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {t("staff.ops.common.cancel")}
            </Button>
          </DialogClose>
          <Button
            type="button"
            onClick={run}
            disabled={pending}
            aria-disabled={pending}
          >
            {pending
              ? t("staff.ops.common.saving")
              : t("staff.ops.system.jobs.rerun")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─────────────── 기능 스위치 ───────────────

export function FlagToggle({
  name,
  label,
  enabled,
}: {
  name: string;
  label: string;
  enabled: boolean;
}) {
  const action = enabled
    ? t("staff.ops.system.flags.turnOff")
    : t("staff.ops.system.flags.turnOn");
  return (
    <ActionForm
      action={setFeatureFlagAction}
      className="flex-row items-center gap-3"
    >
      <input type="hidden" name="name" value={name} />
      <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
      <Badge variant={enabled ? "default" : "outline"}>
        {enabled
          ? t("staff.ops.system.flags.on")
          : t("staff.ops.system.flags.off")}
      </Badge>
      <SubmitButton size="sm" variant="outline">
        <span aria-hidden>{action}</span>
        <span className="sr-only">
          {t("staff.ops.system.flags.toggleLabel", { name: label, action })}
        </span>
      </SubmitButton>
    </ActionForm>
  );
}

// ─────────────── 명단 업로드 ───────────────

export function RosterUploadForm() {
  const [result, setResult] = useState<RosterImportResult | null>(null);
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      <ActionForm
        action={importRosterAction}
        onDone={(r) => setResult(r.data ?? null)}
        className="flex-row flex-wrap items-end"
        resetOnSuccess
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-file`}>
            {t("staff.ops.system.roster.file")}
          </Label>
          <Input
            id={`${id}-file`}
            name="file"
            type="file"
            accept=".csv,text/csv"
            required
            className="w-72"
            // 서버 한도를 넘으면 서버 액션까지 가지 못해 안내가 나오지 않으므로 보내기 전에 막는다
            onChange={(e) => {
              const size = e.currentTarget.files?.[0]?.size ?? 0;
              e.currentTarget.setCustomValidity(
                size > ROSTER_MAX_BYTES
                  ? t("staff.ops.system.roster.parseErrors.too_large")
                  : "",
              );
            }}
          />
        </div>
        <SubmitButton pendingLabel={t("staff.ops.system.roster.uploading")}>
          {t("staff.ops.system.roster.upload")}
        </SubmitButton>
      </ActionForm>
      <p className="text-xs text-muted-foreground">
        {t("staff.students.roster.kindHint")}
      </p>
      {result && result.errors.length > 0 ? (
        <div
          className="flex flex-col gap-2"
          role="region"
          aria-labelledby={`${id}-errors`}
        >
          <h3
            id={`${id}-errors`}
            className="text-sm font-semibold text-destructive"
          >
            {t("staff.ops.system.roster.errorRows")} ({result.errors.length})
          </h3>
          <ul className="max-h-64 overflow-y-auto rounded-lg border p-3 text-sm">
            {result.errors.map((e) => (
              <li key={`${e.line}-${e.studentNo}`}>
                {t("staff.ops.system.roster.errorRow", {
                  line: e.line,
                  studentNo: e.studentNo,
                  message: e.message,
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ─────────────── 초대 대상·발송 예약 ───────────────

export function InviteTargetsPanel() {
  const [targets, setTargets] = useState<InviteTarget[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = () =>
    startTransition(async () => {
      const res = await loadInviteTargetsAction();
      if (res.ok) {
        const rows = res.data ?? [];
        setTargets(rows);
        setSelected(new Set(rows.map((r) => r.student_no)));
        setError(null);
      } else {
        setError(res.message);
      }
    });

  const toggle = (no: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(no)) next.delete(no);
      else next.add(no);
      return next;
    });

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button
          type="button"
          variant="outline"
          onClick={load}
          disabled={pending}
        >
          {pending
            ? t("staff.ops.system.roster.loadingTargets")
            : t("staff.ops.system.roster.loadTargets")}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {targets && targets.length === 0 ? (
        <OpsNotice>{t("staff.ops.system.roster.targetsEmpty")}</OpsNotice>
      ) : null}
      {targets && targets.length > 0 ? (
        <ActionForm
          action={requestInvitesAction}
          onDone={() => setTargets(null)}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">
              {t("staff.ops.system.roster.targetsCount", {
                count: targets.length,
              })}
            </p>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className={checkboxClass}
                checked={selected.size === targets.length}
                onChange={(e) =>
                  setSelected(
                    e.target.checked
                      ? new Set(targets.map((r) => r.student_no))
                      : new Set(),
                  )
                }
              />
              {t("staff.ops.system.roster.selectAll")}
            </label>
          </div>
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" className="w-10">
                    <span className="sr-only">
                      {t("staff.ops.system.roster.selectAll")}
                    </span>
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.studentNo")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.name")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.dept")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.invites")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.roster.col.lastInvited")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {targets.map((r) => (
                  <TableRow key={r.student_no}>
                    <TableCell>
                      <input
                        type="checkbox"
                        name="student_nos"
                        value={r.student_no}
                        checked={selected.has(r.student_no)}
                        onChange={() => toggle(r.student_no)}
                        className={checkboxClass}
                        aria-label={`${r.name} (${r.student_no})`}
                      />
                    </TableCell>
                    <TableHead
                      scope="row"
                      className="font-mono text-xs font-normal"
                    >
                      {r.student_no}
                    </TableHead>
                    <TableCell>{r.name}</TableCell>
                    <TableCell>{r.dept}</TableCell>
                    <TableCell>
                      {t("staff.ops.system.roster.round", { round: r.round })}
                    </TableCell>
                    <TableCell className="text-xs">
                      <KstTime value={r.last_invited_at} short />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
          <div>
            <SubmitButton
              disabled={selected.size === 0}
              pendingLabel={t("staff.ops.common.saving")}
            >
              {t("staff.ops.system.roster.schedule", { count: selected.size })}
            </SubmitButton>
          </div>
        </ActionForm>
      ) : null}
    </div>
  );
}

// ─────────────── 가입 승인 ───────────────

export function RegistrationRow({
  registration: r,
}: {
  registration: PendingRegistration;
}) {
  const id = useId();
  const name = r.name ?? r.email ?? r.student_no;
  return (
    <li className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          {name}{" "}
          <span className="font-mono text-xs text-muted-foreground">
            {r.student_no}
          </span>
        </p>
        <span className="text-xs text-muted-foreground">
          {r.email ?? t("staff.ops.common.dash")} ·{" "}
          <KstTime value={r.created_at} short />
        </span>
      </div>
      <ActionForm
        action={approveRegistrationAction}
        className="flex-row flex-wrap items-end"
      >
        <input type="hidden" name="graduate_id" value={r.user_id} />
        <input type="hidden" name="decision" value="approved" />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-dept`}>
            {t("staff.ops.system.registrations.dept")}
          </Label>
          <Input
            id={`${id}-dept`}
            name="dept"
            defaultValue={r.dept ?? ""}
            className="w-48"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-degree`}>
            {t("staff.ops.system.registrations.degree")}
          </Label>
          <select
            id={`${id}-degree`}
            name="degree"
            defaultValue={r.degree ?? ""}
            className={nativeSelectClass}
          >
            <option value="">
              {t("staff.ops.programs.fields.notSelected")}
            </option>
            {DEGREE.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-grad`}>
            {t("staff.ops.system.registrations.gradDate")}
          </Label>
          <Input
            id={`${id}-grad`}
            name="grad_date"
            type="date"
            defaultValue={r.grad_date ?? ""}
            className="w-40"
          />
        </div>
        <SubmitButton pendingLabel={t("staff.ops.common.saving")}>
          {t("staff.ops.system.registrations.approve")}
        </SubmitButton>
      </ActionForm>
      <div>
        <ConfirmDialog
          trigger={t("staff.ops.system.registrations.reject")}
          triggerVariant="destructive"
          title={t("staff.ops.system.registrations.rejectTitle", { name })}
          description={t("staff.ops.system.registrations.rejectBody")}
          confirmLabel={t("staff.ops.system.registrations.reject")}
          confirmVariant="destructive"
          action={approveRegistrationAction}
          hidden={{ graduate_id: r.user_id, decision: "rejected" }}
        />
      </div>
    </li>
  );
}

// ─────────────── 상담사·학과 ───────────────

function DeptsForm({
  user,
  depts,
  onDone,
}: {
  user: StaffUser;
  depts: string[];
  onDone: () => void;
}) {
  const id = useId();
  return (
    <ActionForm action={setCounselorDeptsAction} onDone={onDone}>
      <input type="hidden" name="user_id" value={user.id} />
      {!user.is_active ? (
        <input type="hidden" name="reactivate" value="true" />
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-depts`}>
          {t("staff.ops.system.counselors.depts")}
        </Label>
        <Textarea
          id={`${id}-depts`}
          name="depts"
          defaultValue={depts.join(", ")}
        />
      </div>
      <div className="flex justify-end">
        <SubmitButton pendingLabel={t("staff.ops.common.saving")}>
          {t("staff.ops.common.save")}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}

export function CounselorsPanel({
  staff,
  departments,
}: {
  staff: StaffUser[];
  departments: DepartmentRow[];
}) {
  const id = useId();
  const deptsBy = new Map<string, string[]>();
  for (const d of departments) {
    if (d.default_counselor_id)
      deptsBy.set(d.default_counselor_id, [
        ...(deptsBy.get(d.default_counselor_id) ?? []),
        d.dept,
      ]);
  }
  const activeCounselors = staff.filter(
    (s) => s.role === "counselor" && s.is_active,
  );

  return (
    <>
      <OpsSection
        id="counselor-invite"
        title={t("staff.ops.system.counselors.inviteTitle")}
        description={t("staff.ops.system.counselors.description")}
      >
        <ActionForm
          action={inviteCounselorAction}
          resetOnSuccess
          className="max-w-2xl"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-email`}>
                {t("staff.ops.system.counselors.email")}
              </Label>
              <Input
                id={`${id}-email`}
                name="email"
                type="email"
                required
                autoComplete="off"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-name`}>
                {t("staff.ops.system.counselors.name")}
              </Label>
              <Input id={`${id}-name`} name="name" autoComplete="off" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-depts`}>
              {t("staff.ops.system.counselors.depts")}
            </Label>
            <Input id={`${id}-depts`} name="depts" />
          </div>
          <div>
            <SubmitButton pendingLabel={t("staff.ops.common.saving")}>
              {t("staff.ops.system.counselors.invite")}
            </SubmitButton>
          </div>
        </ActionForm>
      </OpsSection>

      <OpsSection
        id="staff-list"
        title={t("staff.ops.system.counselors.listTitle")}
      >
        {staff.length === 0 ? (
          <OpsNotice>{t("staff.ops.system.counselors.empty")}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("staff.ops.system.counselors.col.name")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.counselors.col.email")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.counselors.col.role")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.counselors.col.depts")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.counselors.col.state")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.counselors.col.actions")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {staff.map((s) => {
                  const name = s.name ?? s.email ?? s.id;
                  const depts = deptsBy.get(s.id) ?? [];
                  return (
                    <TableRow key={s.id}>
                      <TableHead scope="row" className="font-medium">
                        {name}
                      </TableHead>
                      <TableCell className="text-xs">
                        {s.email ?? t("staff.ops.common.dash")}
                      </TableCell>
                      <TableCell>{USER_ROLE.label(s.role) ?? s.role}</TableCell>
                      <TableCell className="text-xs">
                        {depts.length > 0
                          ? depts.join(", ")
                          : t("staff.ops.common.dash")}
                      </TableCell>
                      <TableCell>
                        <Badge variant={s.is_active ? "secondary" : "outline"}>
                          {s.is_active
                            ? t("staff.ops.system.counselors.active")
                            : t("staff.ops.system.counselors.inactive")}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {s.role === "counselor" ? (
                          <div className="flex flex-wrap gap-1.5">
                            <FormDialog
                              trigger={
                                s.is_active
                                  ? t("staff.ops.system.counselors.editDepts")
                                  : t("staff.ops.system.counselors.reactivate")
                              }
                              title={t(
                                "staff.ops.system.counselors.editDeptsTitle",
                                { name },
                              )}
                            >
                              {(close) => (
                                <DeptsForm
                                  user={s}
                                  depts={depts}
                                  onDone={close}
                                />
                              )}
                            </FormDialog>
                            {s.is_active ? (
                              <ConfirmDialog
                                trigger={t(
                                  "staff.ops.system.counselors.deactivate",
                                )}
                                triggerVariant="destructive"
                                title={t(
                                  "staff.ops.system.counselors.deactivateTitle",
                                  { name },
                                )}
                                description={t(
                                  "staff.ops.system.counselors.deactivateBody",
                                )}
                                confirmLabel={t(
                                  "staff.ops.system.counselors.deactivate",
                                )}
                                confirmVariant="destructive"
                                action={deactivateUserAction}
                                hidden={{ user_id: s.id }}
                              />
                            ) : null}
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>

      <OpsSection
        id="departments"
        title={t("staff.ops.system.counselors.departmentsTitle")}
      >
        <ActionForm
          action={upsertDepartmentAction}
          resetOnSuccess
          className="flex-row flex-wrap items-end"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-dept-name`}>
              {t("staff.ops.system.counselors.deptName")}
            </Label>
            <Input
              id={`${id}-dept-name`}
              name="dept"
              required
              maxLength={100}
              className="w-56"
              list={`${id}-dept-list`}
            />
            <datalist id={`${id}-dept-list`}>
              {departments.map((d) => (
                <option key={d.dept} value={d.dept} />
              ))}
            </datalist>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-dept-counselor`}>
              {t("staff.ops.system.counselors.dcol.counselor")}
            </Label>
            <select
              id={`${id}-dept-counselor`}
              name="counselor_id"
              className={nativeSelectClass}
              defaultValue=""
            >
              <option value="">
                {t("staff.ops.system.counselors.noCounselor")}
              </option>
              {activeCounselors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name ?? c.email ?? c.id}
                </option>
              ))}
            </select>
          </div>
          <SubmitButton pendingLabel={t("staff.ops.common.saving")}>
            {t("staff.ops.system.counselors.addDept")}
          </SubmitButton>
        </ActionForm>
        {departments.length === 0 ? (
          <OpsNotice>
            {t("staff.ops.system.counselors.departmentsEmpty")}
          </OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("staff.ops.system.counselors.dcol.dept")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("staff.ops.system.counselors.dcol.counselor")}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t("staff.ops.system.counselors.dcol.graduates")}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t("staff.ops.system.counselors.dcol.unassigned")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {departments.map((d) => (
                  <TableRow key={d.dept}>
                    <TableHead scope="row" className="font-medium">
                      {d.dept}
                    </TableHead>
                    <TableCell>
                      {d.counselor_name ??
                        t("staff.ops.system.counselors.noCounselor")}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {d.graduates}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {d.unassigned}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>
    </>
  );
}

export function ReassignPanel({
  queue,
  counselors,
}: {
  queue: ReassignmentRow[];
  counselors: { id: string; name: string }[];
}) {
  const id = useId();
  return (
    <ActionForm action={reassignGraduatesAction}>
      <TableWrap>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="w-10">
                <span className="sr-only">
                  {t("staff.ops.system.counselors.reassign")}
                </span>
              </TableHead>
              <TableHead scope="col">
                {t("staff.ops.system.counselors.rcol.name")}
              </TableHead>
              <TableHead scope="col">
                {t("staff.ops.system.counselors.rcol.dept")}
              </TableHead>
              <TableHead scope="col">
                {t("staff.ops.system.counselors.rcol.from")}
              </TableHead>
              <TableHead scope="col">
                {t("staff.ops.system.counselors.rcol.reason")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {queue.map((r) => (
              <TableRow key={r.graduate_id}>
                <TableCell>
                  <input
                    type="checkbox"
                    name="pick"
                    value={`${r.graduate_id}|${r.counselor_id ?? ""}`}
                    className={checkboxClass}
                    aria-label={t(
                      "staff.ops.system.counselors.selectGraduate",
                      {
                        name: r.name ?? r.graduate_id,
                      },
                    )}
                  />
                </TableCell>
                <TableHead scope="row" className="font-medium">
                  {r.name ?? t("staff.ops.common.dash")}
                </TableHead>
                <TableCell>{r.dept ?? t("staff.ops.common.dash")}</TableCell>
                <TableCell>
                  {r.counselor_name ?? t("staff.ops.common.dash")}
                </TableCell>
                <TableCell>
                  {t(`staff.ops.system.counselors.reasons.${r.reason}`)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableWrap>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-to`}>
            {t("staff.ops.system.counselors.reassignTo")}
          </Label>
          <select
            id={`${id}-to`}
            name="to_id"
            required
            className={nativeSelectClass}
            defaultValue=""
          >
            <option value="" disabled>
              {t("staff.ops.programs.fields.notSelected")}
            </option>
            {counselors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <SubmitButton pendingLabel={t("staff.ops.common.saving")}>
          {t("staff.ops.system.counselors.reassign")}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}

// ─────────────── 규칙 설정값 ───────────────

export function SettingForm({
  settingKey,
  value,
}: {
  settingKey: string;
  value: unknown;
}) {
  const id = useId();
  const kind = settingKind(value, settingKey);
  return (
    <ActionForm action={updateSettingAction} className="gap-2">
      <input type="hidden" name="key" value={settingKey} />
      {kind === "number_object" ? (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(value as Record<string, number>).map(([k, v]) => (
            <div key={k} className="flex flex-col gap-1">
              <Label htmlFor={`${id}-${k}`} className="font-mono text-xs">
                {k}
              </Label>
              <Input
                id={`${id}-${k}`}
                name={`v.${k}`}
                defaultValue={String(v)}
                inputMode="decimal"
                required
              />
            </div>
          ))}
        </div>
      ) : kind === "json" || kind === "holidays" ? (
        <div className="flex flex-col gap-1">
          <Label
            htmlFor={`${id}-value`}
            className="text-xs text-muted-foreground"
          >
            {t(`staff.ops.system.settings.kindHint.${kind}`)}
          </Label>
          <Textarea
            id={`${id}-value`}
            name="value"
            defaultValue={
              kind === "holidays"
                ? formatHolidays(value)
                : JSON.stringify(value, null, 2)
            }
            className="font-mono text-xs"
          />
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <Label
            htmlFor={`${id}-value`}
            className={
              kind === "number_array"
                ? "text-xs text-muted-foreground"
                : "sr-only"
            }
          >
            {kind === "number_array"
              ? t("staff.ops.system.settings.kindHint.number_array")
              : settingKey}
          </Label>
          <Input
            id={`${id}-value`}
            name="value"
            defaultValue={formatSettingValue(value)}
            inputMode={kind === "number" ? "decimal" : undefined}
            className="max-w-xs"
            required
          />
        </div>
      )}
      <div>
        <SubmitButton size="sm" pendingLabel={t("staff.ops.common.saving")}>
          {t("staff.ops.common.save")}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
